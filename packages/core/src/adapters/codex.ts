import type { Effort, Engine, PermissionMode } from '@lumio/protocol';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  CODEX_CAPABILITIES,
  type AdapterMcpScope,
  type AdapterMedia,
  type AdapterSendOptions,
  type AdapterSession,
  type AdapterSink,
  type AdapterStartOptions,
  type AgentAdapter,
} from '../adapter';
import { prepareCodexMcp, type CodexMcpPrepared } from '../mcp/provider-config';
import { redactSecrets } from '../mcp/redact';
import { killProcessTree, lowerPriority } from '../process-utils';
import { CodexEventMapper, codexThreadIdOf } from './codex-mapper';

export interface CodexAdapterOptions {
  /** Binaire Codex (défaut : `codex`). */
  binary?: string;
  /** Retire OPENAI_API_KEY de l'environnement : seul `codex login` (abonnement ChatGPT) est utilisé. Défaut : true. */
  stripApiKey?: boolean;
  env?: NodeJS.ProcessEnv;
}

/**
 * Adaptateur OpenAI Codex CLI (`codex exec --json` + `codex exec resume --json`).
 * Permissions statiques (`-s read-only` / `workspace-write`), un processus par tour.
 * Aucun jeton OAuth lu ; seul le CLI officiel est exécuté.
 */
export class CodexAdapter implements AgentAdapter {
  readonly engine: Engine = 'codex';
  readonly capabilities = CODEX_CAPABILITIES;

  constructor(private readonly options: CodexAdapterOptions = {}) {}

  start(start: AdapterStartOptions, sink: AdapterSink): AdapterSession {
    return new CodexSession(this.options, start, sink);
  }
}

class CodexSession implements AdapterSession {
  private readonly mapper: CodexEventMapper;
  private readonly mcpPrepared: CodexMcpPrepared | null;
  private readonly mcpLumyPrepared: CodexMcpPrepared | null;
  private threadId: string | null;
  private mode: PermissionMode;
  private model: string | null;
  private effort: Effort | null;
  private fast: boolean;
  private activeChild: ChildProcess | null = null;
  /** `turn.completed` émis pour le tour courant ; le processus Codex peut encore mettre un instant à sortir. */
  private turnDone = false;
  private queued: Parameters<AdapterSession['send']> | null = null;
  private interrupted = false;
  private closed = false;

  constructor(
    private readonly opts: CodexAdapterOptions,
    private readonly start: AdapterStartOptions,
    private readonly sink: AdapterSink,
  ) {
    this.mapper = new CodexEventMapper(start.secretValues ?? []);
    this.threadId = start.resume ?? null;
    this.mode = start.permissionMode;
    this.model = start.model ?? null;
    this.effort = start.effort ?? null;
    this.fast = Boolean(start.fast);
    const servers = start.mcpServers ?? {};
    this.mcpPrepared = Object.keys(servers).length ? prepareCodexMcp(servers) : null;
    this.mcpLumyPrepared = servers['lumio_lumy']
      ? prepareCodexMcp({ lumio_lumy: servers['lumio_lumy'] })
      : null;
    if (Object.keys(servers).length) {
      this.sink.emit({
        type: 'mcp.status',
        servers: Object.keys(servers).map((name) => ({ name, status: 'pending' as const })),
      });
    }
  }

  private buildEnv(mcpScope: AdapterMcpScope = 'all'): NodeJS.ProcessEnv {
    const mcp =
      mcpScope === 'none'
        ? null
        : mcpScope === 'lumy_only'
          ? this.mcpLumyPrepared
          : this.mcpPrepared;
    const env = { ...(this.opts.env ?? process.env), ...(mcp?.extraEnv ?? {}) };
    if (this.opts.stripApiKey !== false) {
      delete env['OPENAI_API_KEY'];
    }
    return env;
  }

  private sandboxMode(): 'read-only' | 'workspace-write' {
    if (this.start.restrictTools || this.mode === 'plan') return 'read-only';
    return 'workspace-write';
  }

  private buildArgs(
    prompt: string,
    imagePaths: readonly string[] = [],
    mcpScope: AdapterMcpScope = 'all',
  ): string[] {
    const base = ['--json', '--skip-git-repo-check', '--ignore-user-config'];
    if (this.model) base.push('-m', this.model);
    const eff = this.effort ?? (this.fast ? 'low' : null);
    if (eff) base.push('-c', `model_reasoning_effort="${eff === 'max' ? 'xhigh' : eff}"`);
    const mcp =
      mcpScope === 'none'
        ? null
        : mcpScope === 'lumy_only'
          ? this.mcpLumyPrepared
          : this.mcpPrepared;
    if (mcp?.configArgs.length) base.push(...mcp.configArgs);
    for (const img of imagePaths) base.push('-i', img);

    if (this.threadId) {
      return ['exec', 'resume', ...base, this.threadId, prompt];
    }
    const sandbox = this.sandboxMode();
    const args = ['exec', ...base, '-s', sandbox];
    if (!this.start.restrictTools && this.mode === 'default') {
      args.push('--approve-for-me');
    }
    args.push(prompt);
    return args;
  }

  send(text: string, media?: readonly AdapterMedia[], opts?: AdapterSendOptions): void {
    if (this.closed) return;
    if (this.activeChild) {
      // Tour déjà clos côté interface, processus pas encore sorti : on envoie dès qu'il l'est.
      if (this.turnDone) this.queued = [text, media, opts];
      return;
    }
    this.turnDone = false;
    this.interrupted = false;
    this.mapper.resetTurn();
    const binary = this.opts.binary ?? process.env['LUMIO_CODEX_BIN'] ?? 'codex';
    const imagePaths: string[] = [];
    const pdfBlocks: string[] = [];
    let tempDir: string | null = null;
    const cleanupTemp = () => {
      if (!tempDir) return;
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    };
    for (const m of media ?? []) {
      if (m.kind === 'image') {
        if (m.filePath) {
          imagePaths.push(m.filePath);
        } else {
          tempDir ??= mkdtempSync(join(tmpdir(), 'lumio-codex-img-'));
          const ext = m.mediaType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png';
          const fp = join(tempDir, `${m.id}.${ext}`);
          writeFileSync(fp, m.data, { mode: 0o600 });
          imagePaths.push(fp);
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
    const finalPrompt = pdfBlocks.length ? `${pdfBlocks.join('\n\n')}\n\n${baseText}` : baseText;
    const mcpScope = opts?.mcpScope ?? 'all';
    const args = this.buildArgs(finalPrompt, imagePaths, mcpScope);
    const child = spawn(binary, args, {
      cwd: this.start.cwd,
      env: this.buildEnv(mcpScope),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    lowerPriority(child.pid, 10);
    this.activeChild = child;

    let turnCompleted = false;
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
        const tid = codexThreadIdOf(parsed);
        if (tid && !this.threadId) {
          this.threadId = tid;
          this.sink.setEngineSessionId(tid);
        }
        for (const draft of this.mapper.map(parsed)) {
          if (draft.type === 'turn.completed') {
            // Ligne lue après la sortie du processus : la fin du tour a déjà été annoncée.
            if (turnCompleted) continue;
            turnCompleted = true;
            this.turnDone = true;
          }
          this.sink.emit(draft);
        }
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
      if (this.closed) return;
      if (!turnCompleted) {
        turnCompleted = true;
        this.turnDone = true;
        if (this.interrupted) {
          this.sink.emit({ type: 'turn.completed', reason: 'interrupted', durationMs: 0 });
        } else if (code !== 0) {
          const msg = redactSecrets(
            stderrBuf.trim() || `Codex CLI terminé avec le code ${String(code)}`,
            this.start.secretValues ?? [],
          );
          this.sink.emit({ type: 'error', code: 'codex_exit', message: msg });
          this.sink.emit({ type: 'turn.completed', reason: 'error', durationMs: 0 });
        } else {
          this.sink.emit({ type: 'turn.completed', reason: 'completed', durationMs: 0 });
        }
      }
      this.sendQueued();
    });
  }

  private sendQueued(): void {
    const next = this.queued;
    this.queued = null;
    if (next && !this.closed) this.send(...next);
  }

  async interrupt(): Promise<void> {
    if (this.queued) {
      // Message pas encore transmis : il n'y a aucun processus à arrêter pour lui.
      this.queued = null;
      this.sink.emit({ type: 'turn.completed', reason: 'interrupted', durationMs: 0 });
      return;
    }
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
    this.model = model;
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
    // Non supporté : permissions statiques uniquement (`capabilities.dynamicPermissions === false`).
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.activeChild) {
      killProcessTree(this.activeChild, 'SIGTERM', 3_000);
      this.activeChild = null;
    }
    this.mcpPrepared?.cleanup();
    this.mcpLumyPrepared?.cleanup();
    await Promise.resolve();
  }
}
