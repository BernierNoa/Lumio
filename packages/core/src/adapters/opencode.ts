import type { Effort, Engine, PermissionMode } from '@lumio/protocol';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  CAPABILITIES_BY_PROVIDER,
  type AdapterMcpScope,
  type AdapterMedia,
  type AdapterSendOptions,
  type AdapterSession,
  type AdapterSink,
  type AdapterStartOptions,
  type AgentAdapter,
} from '../adapter';
import { redactSecrets } from '../mcp/redact';
import type { SdkMcpServer } from '../mcp/launch';
import { killProcessTree, lowerPriority } from '../process-utils';
import { OpenCodeEventMapper, opencodeSessionIdOf } from './opencode-mapper';

export interface OpenCodeAdapterOptions {
  /** `opencode` (modèles/comptes d'OpenCode) ou `deepseek` (même binaire, clé API DeepSeek). */
  engine?: 'opencode' | 'deepseek';
  /** Chemin du binaire, résolu à chaque démarrage (installation gérée par Lumio, sinon `opencode` du PATH). */
  binary?: () => string;
  /** Variables ajoutées à l'environnement du processus (ex. `DEEPSEEK_API_KEY`), évaluées à chaque tour. */
  extraEnv?: () => Record<string, string>;
  env?: NodeJS.ProcessEnv;
}

export const DEEPSEEK_DEFAULT_MODEL = 'deepseek/deepseek-v4-pro';

/** Préfixe de modèle imposé par moteur : `deepseek` n'accepte que des modèles `deepseek/…`. */
export function qualifyModel(engine: 'opencode' | 'deepseek', model: string | null): string | null {
  if (!model) return engine === 'deepseek' ? DEEPSEEK_DEFAULT_MODEL : null;
  if (engine === 'deepseek' && !model.includes('/')) return `deepseek/${model}`;
  return model;
}

/**
 * Configuration d'OpenCode (variable `OPENCODE_CONFIG_CONTENT`) : serveurs MCP (distants et locaux) et,
 * en mode restreint (Chat / agents sans projet), blocage des outils shell et d'édition sans passer par
 * l'agent `plan` (qui empêche `--auto` et place le modèle en mode planification).
 */
export function openCodeMcpConfig(
  servers: Record<string, SdkMcpServer>,
  restrictTools = false,
): string {
  const mcp: Record<string, unknown> = {};
  for (const [name, srv] of Object.entries(servers)) {
    if (srv.type === 'stdio') {
      mcp[name] = {
        type: 'local',
        command: [srv.command, ...srv.args],
        ...(Object.keys(srv.env).length ? { environment: srv.env } : {}),
      };
    } else {
      mcp[name] = {
        type: 'remote',
        url: srv.url,
        ...(Object.keys(srv.headers).length ? { headers: srv.headers } : {}),
      };
    }
  }
  const config: Record<string, unknown> = {};
  if (Object.keys(mcp).length || !restrictTools) config['mcp'] = mcp;
  if (restrictTools) {
    // En mode headless, une règle `ask` (ex. `external_directory`, `doom_loop`, `question`) provoque un refus
    // qui interrompt brutalement le tour sans réponse ; `deny` renvoie le refus au modèle pour qu'il réponde.
    config['permission'] = {
      bash: 'deny',
      edit: 'deny',
      write: 'deny',
      external_directory: 'deny',
      doom_loop: 'deny',
      question: 'deny',
    };
  }
  return JSON.stringify(config);
}

/**
 * Adaptateur OpenCode (`opencode run --format json`), un processus par tour, reprise par `--session`.
 * Permissions : `--agent plan` uniquement en mode Plan explicite, `--auto` en mode Auto (y compris pour les
 * agents). En mode restreint (Chat / agents sans projet), `bash`, `edit` et `write` sont refusés via
 * `OPENCODE_CONFIG_CONTENT` pour laisser les outils MCP s'exécuter en mode Auto sans commande dangereuse.
 * Aucun jeton OAuth n'est lu : les comptes sont gérés par `opencode auth login` ou la clé du trousseau.
 */
export class OpenCodeAdapter implements AgentAdapter {
  readonly engine: Engine;
  readonly capabilities;

  constructor(private readonly options: OpenCodeAdapterOptions = {}) {
    this.engine = options.engine ?? 'opencode';
    this.capabilities =
      CAPABILITIES_BY_PROVIDER[this.engine === 'deepseek' ? 'deepseek' : 'opencode'];
  }

  start(start: AdapterStartOptions, sink: AdapterSink): AdapterSession {
    return new OpenCodeSession(this.options, this.engine as 'opencode' | 'deepseek', start, sink);
  }
}

class OpenCodeSession implements AdapterSession {
  private readonly mapper: OpenCodeEventMapper;
  private sessionId: string | null;
  private mode: PermissionMode;
  private model: string | null;
  private effort: Effort | null;
  private fast: boolean;
  private activeChild: ChildProcess | null = null;
  private interrupted = false;
  private closed = false;
  private pendingContext: string | null;

  constructor(
    private readonly opts: OpenCodeAdapterOptions,
    private readonly engine: 'opencode' | 'deepseek',
    private readonly start: AdapterStartOptions,
    private readonly sink: AdapterSink,
  ) {
    this.sessionId = start.resume ?? null;
    this.mode = start.permissionMode;
    this.model = qualifyModel(engine, start.model ?? null);
    this.effort = start.effort ?? null;
    this.fast = Boolean(start.fast);
    this.pendingContext = start.systemPromptAppend?.trim() || null;
    this.mapper = new OpenCodeEventMapper(start.secretValues ?? [], this.model ?? undefined);
    const servers = Object.keys(start.mcpServers ?? {});
    if (servers.length) {
      this.sink.emit({
        type: 'mcp.status',
        servers: servers.map((name) => ({ name, status: 'pending' as const })),
      });
    }
  }

  private buildEnv(mcpScope: AdapterMcpScope = 'all'): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      ...(this.opts.env ?? process.env),
      ...(this.opts.extraEnv?.() ?? {}),
    };
    // Clés d'autres fournisseurs : jamais transmises par hasard ; DeepSeek et OpenCode n'arrivent que via `extraEnv`.
    if (this.engine === 'opencode') delete env['DEEPSEEK_API_KEY'];
    if (this.engine === 'deepseek') delete env['OPENCODE_API_KEY'];
    const allServers = this.start.mcpServers ?? {};
    const servers =
      mcpScope === 'none'
        ? {}
        : mcpScope === 'lumy_only'
          ? allServers['lumio_lumy']
            ? { lumio_lumy: allServers['lumio_lumy'] }
            : {}
          : allServers;
    if (Object.keys(servers).length || this.start.restrictTools) {
      env['OPENCODE_CONFIG_CONTENT'] = openCodeMcpConfig(
        servers,
        Boolean(this.start.restrictTools),
      );
    }
    return env;
  }

  private buildArgs(
    prompt: string,
    files: readonly string[],
    fastVariant: Effort | null = null,
  ): string[] {
    const args = ['run', '--format', 'json', '--thinking', '--pure'];
    if (this.model) args.push('-m', this.model);
    const variant = this.effort ?? fastVariant ?? null;
    if (variant) args.push('--variant', variant);
    if (this.mode === 'plan') args.push('--agent', 'plan');
    else if (this.mode === 'auto') args.push('--auto');
    if (this.sessionId) args.push('--session', this.sessionId);
    for (const f of files) args.push('--file', f);
    // `--` : le message n'est jamais pris pour une option (il peut commencer par un tiret).
    args.push('--', prompt);
    return args;
  }

  send(text: string, media?: readonly AdapterMedia[], opts?: AdapterSendOptions): void {
    if (this.closed || this.activeChild) return;
    this.interrupted = false;
    this.mapper.resetTurn();
    const binary = this.opts.binary?.() ?? process.env['LUMIO_OPENCODE_BIN'] ?? 'opencode';
    const files: string[] = [];
    const pdfBlocks: string[] = [];
    let tempDir: string | null = null;
    const cleanupTemp = () => {
      if (!tempDir) return;
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    };
    for (const m of media ?? []) {
      if (m.kind === 'image') {
        if (m.filePath) files.push(m.filePath);
        else {
          tempDir ??= mkdtempSync(join(tmpdir(), 'lumio-opencode-img-'));
          const ext = m.mediaType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png';
          const fp = join(tempDir, `${m.id}.${ext}`);
          writeFileSync(fp, m.data, { mode: 0o600 });
          files.push(fp);
        }
      } else {
        const safeName = m.name.replace(/["<>&]/g, (c) => `&#${c.charCodeAt(0)};`);
        const body = m.extractedText?.trim()
          ? m.extractedText.replace(/<\/document>/gi, '<\\/document>')
          : '[Aucun texte extractible dans ce PDF — document probablement scanné.]';
        pdfBlocks.push(`<document name="${safeName}">\n${body}\n</document>`);
      }
    }
    const baseText = text.trim() ? text : 'Analyse les pièces jointes ci-dessus.';
    const parts = [
      // Contexte (agent, projet du chat, mémoire…) : OpenCode n'a pas de prompt système ajoutable, on le préfixe une fois.
      this.pendingContext && !this.sessionId ? this.pendingContext : '',
      pdfBlocks.join('\n\n'),
      baseText,
    ].filter(Boolean);
    this.pendingContext = null;
    const child = spawn(
      binary,
      this.buildArgs(parts.join('\n\n'), files, opts?.fastVariant ?? null),
      {
        cwd: this.start.cwd,
        env: this.buildEnv(opts?.mcpScope ?? 'all'),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    lowerPriority(child.pid, 10);
    this.activeChild = child;

    let stderrBuf = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBuf.length < 16_000) stderrBuf += chunk.toString('utf8');
    });
    if (child.stdout) {
      const rl = createInterface({ input: child.stdout });
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          return;
        }
        const sid = opencodeSessionIdOf(parsed);
        if (sid && !this.sessionId) {
          this.sessionId = sid;
          this.sink.setEngineSessionId(sid);
        }
        for (const draft of this.mapper.map(parsed)) this.sink.emit(draft);
      });
    }
    child.on('error', (err) => {
      cleanupTemp();
      if (this.activeChild === child) this.activeChild = null;
      if (!this.closed) this.sink.crash(err);
    });
    child.on('exit', (code) => {
      cleanupTemp();
      if (this.activeChild === child) this.activeChild = null;
      if (this.closed || this.mapper.finished) return;
      if (this.interrupted) {
        for (const d of this.mapper.finish('interrupted')) this.sink.emit(d);
      } else if (code !== 0) {
        const msg = redactSecrets(
          stderrBuf.trim() || `OpenCode terminé avec le code ${String(code)}`,
          this.start.secretValues ?? [],
        );
        this.sink.emit({ type: 'error', code: 'opencode_exit', message: msg });
        for (const d of this.mapper.finish('error')) this.sink.emit(d);
      } else {
        for (const d of this.mapper.finish('completed')) this.sink.emit(d);
      }
    });
  }

  async interrupt(): Promise<void> {
    if (!this.activeChild) return;
    this.interrupted = true;
    this.mapper.markInterrupted();
    this.activeChild.kill('SIGINT');
    await Promise.resolve();
  }

  async setMode(mode: PermissionMode): Promise<void> {
    this.mode = mode;
    await Promise.resolve();
  }

  async setModel(model: string | null): Promise<void> {
    this.model = qualifyModel(this.engine, model);
    this.mapper.setModel(this.model ?? undefined);
    await Promise.resolve();
  }

  async setEffort(effort: Effort | null): Promise<void> {
    this.effort = effort;
    await Promise.resolve();
  }

  async setFast(fast: boolean): Promise<void> {
    this.fast = fast;
    await Promise.resolve();
  }

  respondPermission(): void {
    // Permissions statiques uniquement (`capabilities.dynamicPermissions === false`).
  }

  async close(): Promise<void> {
    this.closed = true;
    killProcessTree(this.activeChild, 'SIGTERM', 3_000);
    this.activeChild = null;
    await Promise.resolve();
  }
}
