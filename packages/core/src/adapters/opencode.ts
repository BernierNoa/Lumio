import type { AgentEventDraft, Effort, Engine, PermissionMode } from '@lumio/protocol';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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
import { classifyError } from '../errors';
import { redactSecrets } from '../mcp/redact';
import type { SdkMcpServer } from '../mcp/launch';
import { killProcessTree, lowerPriority } from '../process-utils';
import { OpenCodeEventMapper, opencodeSessionIdOf } from './opencode-mapper';
import type { OpenCodeServer, OpenCodeServerEvent, OpenCodeServerPool } from './opencode-server';

export interface OpenCodeAdapterOptions {
  /** `opencode` (modèles/comptes d'OpenCode) ou `deepseek` (même binaire, clé API DeepSeek). */
  engine?: 'opencode' | 'deepseek';
  /** Chemin du binaire, résolu à chaque démarrage (installation gérée par Lumio, sinon `opencode` du PATH). */
  binary?: () => string;
  /** Variables ajoutées à l'environnement du processus (ex. `DEEPSEEK_API_KEY`), évaluées à chaque tour. */
  extraEnv?: () => Record<string, string>;
  env?: NodeJS.ProcessEnv;
  /** Serveurs OpenCode gardés chauds entre les tours ; absent : un processus `opencode run` par tour. */
  pool?: OpenCodeServerPool;
}

/** Titre fixe : sans titre, OpenCode lance un appel de modèle supplémentaire pour en inventer un (Lumio a les siens). */
const SESSION_TITLE = 'Lumio';

/** Au-delà, une attente avant nouvel essai (quota Go épuisé…) est signalée au lieu de laisser le tour figé. */
const MAX_RETRY_WAIT_MS = 60_000;

/** Délai laissé à OpenCode pour finir une annulation avant le message suivant. */
const ABORT_SETTLE_MS = 400;

/** Un message accepté qui ne démarre pas dans ce délai est considéré comme perdu. */
const START_TIMEOUT_MS = 45_000;

/** Comme `opencode run` : personne ne peut répondre à ces demandes. */
const HEADLESS_RULES = ['question', 'plan_enter', 'plan_exit'].map((permission) => ({
  permission,
  pattern: '*',
  action: 'deny',
}));

/**
 * Règles de skills OpenCode depuis le filtre de Lumio (« lumio:nom » et « nom » désignent le même dossier importé).
 * Chaque skill visible ajoute sa description à TOUTES les requêtes.
 */
export function openCodeSkillRules(skills: readonly string[]): Record<string, string> {
  const rules: Record<string, string> = { '*': 'deny' };
  for (const id of skills) rules[id.replace(/^lumio:/, '')] = 'allow';
  return rules;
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
  skills?: readonly string[],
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
  if (skills) config['permission'] = { skill: openCodeSkillRules(skills) };
  if (restrictTools) {
    // En mode headless, une règle `ask` (ex. `external_directory`, `doom_loop`, `question`) provoque un refus
    // qui interrompt brutalement le tour sans réponse ; `deny` renvoie le refus au modèle pour qu'il réponde.
    config['permission'] = {
      ...(config['permission'] as object | undefined),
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
 * Adaptateur OpenCode. Avec un `pool`, chaque tour passe par un `opencode serve` gardé chaud (réponse au fil de l'eau,
 * pas de redémarrage) ; sinon, ou s'il ne démarre pas, un processus `opencode run --format json` par tour.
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

interface PreparedTurn {
  prompt: string;
  files: Array<{ path: string; mime: string; name: string }>;
  variant: Effort | null;
  env: NodeJS.ProcessEnv;
  binary: string;
  cleanup: () => void;
}

interface ServerTurn {
  server: OpenCodeServer | null;
  /** Clôt un tour interrompu ; `reusable` : le serveur a bien fini d'annuler. */
  stop: (reusable: boolean) => void;
}

class OpenCodeSession implements AdapterSession {
  private readonly mapper: OpenCodeEventMapper;
  private sessionId: string | null;
  private mode: PermissionMode;
  private model: string | null;
  private effort: Effort | null;
  private fast: boolean;
  private activeChild: ChildProcess | null = null;
  private serverTurn: ServerTurn | null = null;
  /** Message arrivé pendant que le processus du tour précédent finit de se fermer. */
  private queued: Parameters<AdapterSession['send']> | null = null;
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
    // Hors session de code, aucun skill : la liste de ~/.claude/skills peut peser des dizaines de milliers de jetons.
    if (this.start.noSkills) env['OPENCODE_DISABLE_EXTERNAL_SKILLS'] = '1';
    if (Object.keys(servers).length || this.start.restrictTools || this.start.skills) {
      env['OPENCODE_CONFIG_CONTENT'] = openCodeMcpConfig(
        servers,
        Boolean(this.start.restrictTools),
        this.start.skills,
      );
    }
    return env;
  }

  private buildArgs(
    prompt: string,
    files: readonly string[],
    variant: Effort | null = null,
  ): string[] {
    const args = ['run', '--format', 'json', '--thinking', '--pure'];
    if (this.model) args.push('-m', this.model);
    if (variant) args.push('--variant', variant);
    if (this.mode === 'plan') args.push('--agent', 'plan');
    else if (this.mode === 'auto') args.push('--auto');
    if (this.sessionId) args.push('--session', this.sessionId);
    else args.push('--title', SESSION_TITLE);
    for (const f of files) args.push('--file', f);
    // `--` : le message n'est jamais pris pour une option (il peut commencer par un tiret).
    args.push('--', prompt);
    return args;
  }

  send(text: string, media?: readonly AdapterMedia[], opts?: AdapterSendOptions): void {
    if (this.closed) return;
    if (this.activeChild || this.serverTurn) {
      // Tour déjà clos côté interface, processus pas encore sorti : on envoie dès qu'il l'est.
      if (this.mapper.finished) this.queued = [text, media, opts];
      return;
    }
    this.interrupted = false;
    this.mapper.resetTurn();
    const binary = this.opts.binary?.() ?? process.env['LUMIO_OPENCODE_BIN'] ?? 'opencode';
    const files: PreparedTurn['files'] = [];
    const pdfBlocks: string[] = [];
    let tempDir: string | null = null;
    const cleanupTemp = () => {
      if (!tempDir) return;
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    };
    for (const m of media ?? []) {
      if (m.kind === 'image') {
        if (m.filePath) files.push({ path: m.filePath, mime: m.mediaType, name: m.name });
        else {
          tempDir ??= mkdtempSync(join(tmpdir(), 'lumio-opencode-img-'));
          const ext = m.mediaType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png';
          const fp = join(tempDir, `${m.id}.${ext}`);
          writeFileSync(fp, m.data, { mode: 0o600 });
          files.push({ path: fp, mime: m.mediaType, name: m.name });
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
    const turn: PreparedTurn = {
      prompt: parts.join('\n\n'),
      files,
      variant: this.effort ?? opts?.fastVariant ?? null,
      env: this.buildEnv(opts?.mcpScope ?? 'all'),
      binary,
      cleanup: cleanupTemp,
    };
    if (this.opts.pool) void this.runOnServer(this.opts.pool, turn);
    else this.runProcess(turn);
  }

  private sendQueued(): void {
    const next = this.queued;
    this.queued = null;
    if (next && !this.closed) this.send(...next);
  }

  /** Un tour = un processus `opencode run`. */
  private runProcess(turn: PreparedTurn): void {
    const child = spawn(
      turn.binary,
      this.buildArgs(
        turn.prompt,
        turn.files.map((f) => f.path),
        turn.variant,
      ),
      {
        cwd: this.start.cwd,
        env: turn.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      },
    );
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
      turn.cleanup();
      if (this.activeChild === child) this.activeChild = null;
      if (!this.closed) this.sink.crash(err);
    });
    child.on('exit', (code) => {
      turn.cleanup();
      if (this.activeChild === child) this.activeChild = null;
      if (this.closed) return;
      if (this.mapper.finished) return this.sendQueued();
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

  /** Un tour sur un `opencode serve` chaud. Repli sur `opencode run` tant que le message n'a pas été transmis. */
  private async runOnServer(pool: OpenCodeServerPool, turn: PreparedTurn): Promise<void> {
    const { cwd } = this.start;
    let offExit: (() => void) | undefined;
    let healthy = true;
    /** Fin de tour retenue jusqu'à ce que le serveur soit vraiment au repos. */
    const held: AgentEventDraft[] = [];
    let ended = false;
    const current: ServerTurn = { server: null, stop: () => undefined };
    this.serverTurn = current;

    const end = (reason: 'completed' | 'interrupted' | 'error', message?: string) => {
      if (ended) return;
      ended = true;
      offExit?.();
      turn.cleanup();
      if (current.server) {
        if (healthy && !this.closed) pool.release(current.server);
        else current.server.dispose();
      }
      if (this.serverTurn === current) this.serverTurn = null;
      if (this.closed) return;
      if (message && !this.mapper.finished) {
        const clean = redactSecrets(message, this.start.secretValues ?? []);
        const code = classifyError(clean, this.engine) ?? 'opencode_error';
        this.sink.emit({ type: 'error', code, message: clean });
      }
      for (const d of [...held, ...this.mapper.finish(reason)]) this.sink.emit(d);
      this.sendQueued();
    };
    current.stop = (reusable) => {
      if (!reusable) healthy = false;
      end('interrupted');
    };
    const lost = () => {
      healthy = false;
      end(
        this.interrupted ? 'interrupted' : 'error',
        this.interrupted ? undefined : 'OpenCode s’est arrêté pendant la réponse.',
      );
    };

    let sid = this.sessionId;
    let started = false;
    const partTypes = new Map<string, string>();
    const feed = (raw: Record<string, unknown>) => {
      for (const d of this.mapper.map(raw)) {
        if (d.type === 'turn.completed') held.push(d);
        else this.sink.emit(d);
      }
    };
    const onEvent = ({ type, properties: p }: OpenCodeServerEvent) => {
      const server = current.server;
      if (ended || !server) return;
      // Le serveur ne sert que ce tour : les demandes des sous-agents (autre identifiant de session) sont aussi les nôtres.
      if (type === 'permission.asked' && typeof p['id'] === 'string') {
        const reply = this.mode === 'auto' ? 'once' : 'reject';
        server.post(`/permission/${p['id']}/reply`, cwd, { reply }).catch(() => undefined);
        return;
      }
      if (type === 'question.asked' && typeof p['id'] === 'string') {
        server.post(`/question/${p['id']}/reject`, cwd).catch(() => undefined);
        return;
      }
      if (p['sessionID'] !== sid) return;
      const status = p['status'] as { type?: string; message?: string; next?: number } | undefined;
      if (type === 'session.status' && status?.type !== 'idle') started = true;
      // Queue d'événements d'un tour précédent de la même session.
      if (!started) return;

      if (type === 'session.status' && status?.type === 'retry') {
        if ((status.next ?? 0) - Date.now() <= MAX_RETRY_WAIT_MS) return;
        server.post(`/session/${sid}/abort`, cwd).catch(() => undefined);
        // Le serveur finit d'annuler : on ne le réutilise pas.
        healthy = false;
        return end('error', status.message || 'Limite d’usage atteinte (usage limit).');
      }
      if (type === 'session.idle' || (type === 'session.status' && status?.type === 'idle')) {
        // Interruption : `abortTurn` conclut, une fois l'annulation réellement terminée.
        if (!this.interrupted) end('completed');
        return;
      }
      if (type === 'session.error') {
        if (!this.interrupted && !this.mapper.finished) feed({ type: 'error', error: p['error'] });
        return;
      }
      if (type === 'message.part.delta') {
        const id = String(p['partID']);
        if (p['field'] === 'text' && partTypes.get(id) === 'text')
          feed({ type: 'text_delta', part: { id, text: p['delta'] } });
        return;
      }
      if (type !== 'message.part.updated') return;
      const part = p['part'] as Record<string, unknown> | undefined;
      if (!part) return;
      partTypes.set(String(part['id']), String(part['type']));
      const partDone = Boolean((part['time'] as { end?: unknown } | undefined)?.end);
      const state = (part['state'] as { status?: string } | undefined)?.status;
      if (part['type'] === 'step-start') feed({ type: 'step_start', part });
      else if (part['type'] === 'step-finish') feed({ type: 'step_finish', part });
      else if (part['type'] === 'text' && partDone) feed({ type: 'text', part });
      else if (part['type'] === 'reasoning' && partDone) feed({ type: 'reasoning', part });
      else if (part['type'] === 'tool' && state && state !== 'pending')
        feed({ type: 'tool_use', part });
    };

    let server: OpenCodeServer;
    try {
      server = await pool.acquire(turn.binary, turn.env, cwd);
      // Tour clos (interruption, fermeture) pendant le démarrage du serveur.
      if (ended) return pool.release(server);
      current.server = server;
      if (this.closed || this.interrupted) return end('interrupted');
      offExit = server.onExit(lost);
      server.listen(onEvent);
      if (!sid) {
        const created = (await server.post('/session', cwd, {
          title: SESSION_TITLE,
          permission: HEADLESS_RULES,
        })) as { id?: unknown } | null;
        if (typeof created?.id !== 'string') throw new Error('Session OpenCode non créée');
        sid = created.id;
      }
    } catch {
      if (ended) return;
      if (this.closed || this.interrupted) return end('interrupted');
      // Rien n'a été envoyé au modèle : même tour par `opencode run`.
      ended = true;
      offExit?.();
      current.server?.dispose();
      this.serverTurn = null;
      this.runProcess(turn);
      return;
    }
    if (ended) return;
    if (this.closed || this.interrupted) return end('interrupted');
    if (!this.sessionId) {
      this.sessionId = sid;
      this.sink.setEngineSessionId(sid);
    }

    const slash = this.model?.indexOf('/') ?? -1;
    try {
      await server.post(`/session/${sid}/prompt_async`, cwd, {
        ...(this.model && slash > 0
          ? {
              model: {
                providerID: this.model.slice(0, slash),
                modelID: this.model.slice(slash + 1),
              },
            }
          : {}),
        ...(this.mode === 'plan' ? { agent: 'plan' } : {}),
        ...(turn.variant ? { variant: turn.variant } : {}),
        parts: [
          ...turn.files.map((f) => ({
            type: 'file',
            mime: f.mime,
            filename: f.name,
            url: pathToFileURL(f.path).href,
          })),
          { type: 'text', text: turn.prompt },
        ],
      });
      const watchdog = setTimeout(() => {
        if (started || ended) return;
        healthy = false;
        end('error', 'OpenCode n’a pas démarré la réponse. Renvoie ton message.');
      }, START_TIMEOUT_MS);
      watchdog.unref();
      // Interruption demandée pendant l'envoi : elle a pu précéder le début du tour côté serveur.
      if (this.interrupted) await this.abortTurn(current);
    } catch (e) {
      healthy = false;
      end('error', e instanceof Error ? e.message : String(e));
    }
  }

  private async abortTurn(turn: ServerTurn): Promise<void> {
    // Serveur encore en démarrage : rien à annuler de son côté.
    if (!turn.server || !this.sessionId) return turn.stop(false);
    try {
      await turn.server.post(`/session/${this.sessionId}/abort`, this.start.cwd, {}, 3_000);
    } catch {
      return turn.stop(false);
    }
    // OpenCode se dit au repos juste avant d'avoir fini d'annuler : un message envoyé dans cet intervalle serait perdu.
    await new Promise((resolve) => setTimeout(resolve, ABORT_SETTLE_MS));
    turn.stop(true);
  }

  async interrupt(): Promise<void> {
    if (this.serverTurn) {
      this.interrupted = true;
      this.mapper.markInterrupted();
      await this.abortTurn(this.serverTurn);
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
    // Un tour en cours : arrêter le serveur garantit que ses outils s'arrêtent aussi.
    this.serverTurn?.stop(false);
    killProcessTree(this.activeChild, 'SIGTERM', 3_000);
    this.activeChild = null;
    await Promise.resolve();
  }
}
