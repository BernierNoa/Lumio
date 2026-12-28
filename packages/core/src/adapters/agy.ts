import type { Engine, PermissionMode } from '@lumio/protocol';
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import {
  AGY_CAPABILITIES,
  type AdapterMedia,
  type AdapterSession,
  type AdapterSink,
  type AdapterStartOptions,
  type AgentAdapter,
} from '../adapter';
import { prepareAgyMcp, type AgyMcpPrepared } from '../mcp/provider-config';
import { redactSecrets } from '../mcp/redact';
import { killProcessTree, lowerPriority } from '../process-utils';
import { AgyEventMapper, agyConversationIdOf } from './agy-mapper';

/** Relances automatiques après un outil en erreur, par message de l'utilisateur. */
export const AGY_MAX_AUTO_CONTINUE = 2;
/** Reprises automatiques quand le processus agy s'arrête (ou se fige) en plein tour, par message. */
export const AGY_MAX_RESUMES = 2;
/** Silence total du processus pendant un tour au-delà duquel il est considéré comme figé. */
export const AGY_STALL_MS = 8 * 60_000;

/** Empreinte normalisée d'une erreur d'outil : évite de brûler une relance sur le même échec répété. */
export function agyErrorSignature(tool: string, reason: string): string {
  return `${tool.trim().toLowerCase()}::${reason.trim().toLowerCase().slice(0, 120)}`;
}

export interface AgyAdapterOptions {
  /** Binaire Antigravity CLI (défaut : `agy`). */
  binary?: string;
  /** Retire GEMINI_API_KEY / GOOGLE_API_KEY : seule la connexion du CLI officiel est utilisée. Défaut : true. */
  stripApiKey?: boolean;
  env?: NodeJS.ProcessEnv;
}

/**
 * Adaptateur Antigravity CLI (`agy -p= --output-format stream-json --input-format stream-json`).
 * Entrée en streaming NDJSON, modèles dynamiques via `agy models`, permissions statiques en mode headless.
 * Aucun jeton OAuth lu ; seul le binaire officiel non modifié est invoqué sur action de l'utilisateur.
 */
export class AgyAdapter implements AgentAdapter {
  readonly engine: Engine = 'agy';
  readonly capabilities = AGY_CAPABILITIES;

  constructor(private readonly options: AgyAdapterOptions = {}) {}

  start(start: AdapterStartOptions, sink: AdapterSink): AdapterSession {
    return new AgySession(this.options, start, sink);
  }
}

class AgySession implements AdapterSession {
  private readonly mapper: AgyEventMapper;
  private mcpPrepared: AgyMcpPrepared | null = null;
  /** Le mode a changé : le processus est relancé (même conversation) au prochain message. */
  private modeDirty = false;
  private restarting = false;
  private child: ChildProcess | null = null;
  private convId: string | null;
  private mode: PermissionMode;
  private closed = false;
  private interrupted = false;
  /** Outils en erreur pendant le tour (agy headless termine le tour sur un refus au lieu de le rendre au modèle). */
  private turnErrors: Array<{ tool: string; output: string }> = [];
  private textSinceError = false;
  private denial = '';
  private autoRetries = 0;
  /** Empreintes d'erreurs déjà relancées pour le message en cours (évite de payer 2 fois le même échec). */
  private seenErrors = new Set<string>();
  /** Un message utilisateur est en cours de traitement (aucun `turn.completed` émis depuis). */
  private turnActive = false;
  private resumes = 0;
  private lastActivity = Date.now();
  private watchdog: NodeJS.Timeout | null = null;
  /** Dernier pas du tour : un outil sans texte du modèle après lui = tour interrompu à mi-chemin. */
  private toolSinceText = false;
  private silentContinues = 0;

  constructor(
    private readonly opts: AgyAdapterOptions,
    private readonly start: AdapterStartOptions,
    private readonly sink: AdapterSink,
  ) {
    this.mapper = new AgyEventMapper(start.secretValues ?? []);
    this.convId = start.resume ?? null;
    this.mode = start.permissionMode;
    const servers = start.mcpServers ?? {};
    this.prepareSettings();
    if (Object.keys(servers).length) {
      this.sink.emit({
        type: 'mcp.status',
        servers: Object.keys(servers).map((name) => ({ name, status: 'pending' as const })),
      });
    }
    this.spawnProcess();
  }

  /**
   * Règles statiques d'agy (headless : impossible de demander outil par outil) :
   * - Chat et agents (restrictTools) : pas de terminal ; une règle `deny` rend le refus au modèle, qui continue
   *   (un refus « faute de pouvoir demander » arrêterait au contraire le tour) ;
   * - Code en mode Auto : commandes shell autorisées ; dans les autres modes, elles sont refusées.
   */
  private prepareSettings(): void {
    this.mcpPrepared?.cleanup();
    const servers = this.start.mcpServers ?? {};
    const deny = this.start.restrictTools ? ['command(*)'] : [];
    const allow = !this.start.restrictTools && this.mode === 'auto' ? ['command(*)'] : [];
    this.mcpPrepared =
      Object.keys(servers).length || deny.length || allow.length
        ? prepareAgyMcp(servers, deny, allow)
        : null;
  }

  private agyMode(): 'plan' | 'accept-edits' | 'auto' {
    // Chat (pas de mode « sans outil ») : `auto` laisse l'agent travailler sans rien de dangereux ni écriture non validée.
    if (this.mode === 'plan') return 'plan';
    return this.start.restrictTools ? 'auto' : 'accept-edits';
  }

  private buildEnv(): NodeJS.ProcessEnv {
    const env = { ...(this.opts.env ?? process.env) };
    if (this.opts.stripApiKey !== false) {
      delete env['GEMINI_API_KEY'];
      delete env['GOOGLE_API_KEY'];
    }
    return env;
  }

  private spawnProcess(): void {
    const binary = this.opts.binary ?? process.env['LUMIO_AGY_BIN'] ?? 'agy';
    const args = [
      '-p=',
      '--output-format',
      'stream-json',
      '--input-format',
      'stream-json',
      '--mode',
      this.agyMode(),
    ];
    if (this.start.model) args.push('--model', this.start.model);
    if (this.convId) args.push('--conversation', this.convId);
    if (this.mcpPrepared)
      args.push('--settings', this.mcpPrepared.settingsPath, '--add-dir', this.mcpPrepared.dir);
    if (this.start.mediaDir) args.push('--add-dir', this.start.mediaDir);

    const child = spawn(binary, args, {
      cwd: this.start.cwd,
      env: this.buildEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    lowerPriority(child.pid, 10);
    this.child = child;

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
          // ex. « jetski: no output produced — a tool required the "command" permission… »
          if (trimmed.startsWith('jetski:')) this.denial = trimmed.slice(0, 500);
          return;
        }
        this.lastActivity = Date.now();
        const cid = agyConversationIdOf(parsed);
        if (cid && !this.convId) {
          this.convId = cid;
          this.sink.setEngineSessionId(cid);
        }
        this.trackTurn(parsed);
        let drafts = this.mapper.map(parsed);
        const completes = drafts.some((d) => d.type === 'turn.completed');
        if (completes && this.shouldContinue()) {
          drafts = drafts.filter((d) => d.type !== 'turn.completed');
          this.continueAfterError();
        } else if (completes && this.stoppedMidWay(drafts)) {
          drafts = drafts.filter((d) => d.type !== 'turn.completed');
          this.silentContinues += 1;
          this.sendUser(
            '[Lumio] Ta réponse s’est arrêtée juste après un outil, sans conclusion. Poursuis la tâche là où tu t’es arrêté, puis conclus.',
          );
        } else if (completes) {
          this.resetTurn();
          this.autoRetries = 0;
          this.seenErrors.clear();
          this.endTurn();
        }
        for (const draft of drafts) {
          this.sink.emit(draft);
        }
      });
    }

    child.on('error', (err) => {
      if (this.child === child) this.child = null;
      if (!this.closed) this.sink.crash(err);
    });

    child.on('exit', (code) => {
      if (this.child === child) this.child = null;
      if (this.closed) return;
      if (this.restarting) {
        this.restarting = false;
        return;
      }
      if (this.interrupted) {
        this.interrupted = false;
        this.sink.emit({ type: 'turn.completed', reason: 'interrupted', durationMs: 0 });
        if (this.convId) this.spawnProcess();
      } else if ((code === 0 || code === null) && this.turnActive) {
        // Sortie « propre » (ou tuée) sans résultat : le tour n'est pas fini, on reprend la conversation.
        this.resumeAfterExit(code);
      } else if (code !== 0 && code !== null) {
        this.endTurn();
        const msg = redactSecrets(
          stderrBuf.trim() || `Antigravity CLI terminé avec le code ${code}`,
          this.start.secretValues ?? [],
        );
        this.sink.crash(new Error(msg));
      }
    });
  }

  private trackTurn(raw: unknown): void {
    const m = raw as { event?: unknown; step_update?: Record<string, unknown> };
    const su = m.step_update;
    if (m.event !== 'step_update' || !su) return;
    if (su['step_type'] === 'tool') this.toolSinceText = true;
    else if (
      su['step_type'] === 'agent_response' &&
      typeof su['text_delta'] === 'string' &&
      su['text_delta'].trim()
    )
      this.toolSinceText = false;
    if (su['step_type'] === 'tool' && su['state'] === 'ERROR') {
      const info = su['tool_info'] as Record<string, unknown> | undefined;
      const output = typeof info?.['output'] === 'string' ? info['output'] : '';
      this.turnErrors.push({ tool: String(su['tool_name'] ?? 'outil'), output });
      this.textSinceError = false;
    } else if (
      su['step_type'] === 'agent_response' &&
      typeof su['text_delta'] === 'string' &&
      su['text_delta'].trim()
    ) {
      this.textSinceError = true;
    }
  }

  private resetTurn(): void {
    this.turnErrors = [];
    this.textSinceError = false;
    this.denial = '';
  }

  private lastFailureReason(): { tool: string; reason: string } | null {
    const last = this.turnErrors[this.turnErrors.length - 1];
    if (!last) return null;
    const reason = redactSecrets(
      this.denial || (last.output && last.output !== 'error' ? last.output : 'erreur sans détail'),
      this.start.secretValues ?? [],
    ).slice(0, 400);
    return { tool: last.tool, reason };
  }

  /**
   * Le tour s'est arrêté sur un outil en erreur sans que le modèle ait pu réagir : on le relance (2 fois max),
   * mais jamais deux fois sur la même erreur identique (économie de tokens).
   */
  private shouldContinue(): boolean {
    if (
      this.interrupted ||
      this.closed ||
      this.turnErrors.length === 0 ||
      this.textSinceError ||
      this.autoRetries >= AGY_MAX_AUTO_CONTINUE
    ) {
      return false;
    }
    const fail = this.lastFailureReason();
    if (!fail) return false;
    return !this.seenErrors.has(agyErrorSignature(fail.tool, fail.reason));
  }

  private continueAfterError(): void {
    const fail = this.lastFailureReason();
    if (!fail) return;
    this.autoRetries += 1;
    this.seenErrors.add(agyErrorSignature(fail.tool, fail.reason));
    const noShell = this.start.restrictTools
      ? ' Aucun terminal ni fichier ici : utilise uniquement les outils MCP disponibles.'
      : '';
    this.resetTurn();
    const text =
      `[Lumio] L’outil « ${fail.tool} » a échoué : ${fail.reason}\n` +
      `Contourne cette erreur avec une autre approche sans réessayer l’outil refusé.${noShell}`;
    const payload = JSON.stringify({ event: 'user', message: { role: 'user', content: text } });
    this.child?.stdin?.write(`${payload}\n`);
  }

  private sendUser(content: string): void {
    this.lastActivity = Date.now();
    const payload = JSON.stringify({ event: 'user', message: { role: 'user', content } });
    this.child?.stdin?.write(`${payload}\n`);
  }

  /** Tour terminé « normalement » mais sur un outil, sans texte final du modèle : relance (1 fois par message). */
  private stoppedMidWay(drafts: readonly { type: string; reason?: string }[]): boolean {
    const done = drafts.find((d) => d.type === 'turn.completed');
    return (
      done?.reason === 'completed' &&
      this.toolSinceText &&
      this.silentContinues < 1 &&
      !this.interrupted &&
      !this.closed &&
      this.child !== null
    );
  }

  private startWatchdog(): void {
    if (this.watchdog) return;
    this.watchdog = setInterval(() => {
      const child = this.child;
      if (!this.turnActive || !child || this.restarting || this.interrupted) return;
      if (Date.now() - this.lastActivity < AGY_STALL_MS) return;
      // Processus figé : on le tue ; la sortie déclenche la reprise (ou l'erreur explicite).
      this.lastActivity = Date.now();
      killProcessTree(child, 'SIGTERM', 5_000);
    }, 30_000);
    this.watchdog.unref();
  }

  private endTurn(): void {
    this.turnActive = false;
    this.toolSinceText = false;
    if (this.watchdog) {
      clearInterval(this.watchdog);
      this.watchdog = null;
    }
  }

  private resumeAfterExit(code: number | null): void {
    if (this.convId && this.resumes < AGY_MAX_RESUMES) {
      this.resumes += 1;
      this.spawnProcess();
      this.sendUser(
        '[Lumio] Le processus Antigravity s’est interrompu en cours de tâche. Reprends exactement là où tu t’étais arrêté et termine la tâche.',
      );
      return;
    }
    this.endTurn();
    this.sink.emit({
      type: 'error',
      code: 'agy_error',
      message: `Antigravity s’est arrêté en cours de réponse (${code === null ? 'processus interrompu' : `code ${code}`}) et n’a pas pu reprendre. Envoie un nouveau message pour continuer.`,
    });
    this.sink.emit({ type: 'turn.completed', reason: 'error', durationMs: 0 });
  }

  send(text: string, media?: readonly AdapterMedia[]): void {
    if (this.closed) return;
    if (this.modeDirty) {
      // Nouveau mode : nouvelles règles, même conversation (`--conversation`).
      this.modeDirty = false;
      this.prepareSettings();
      if (this.child) {
        this.restarting = true;
        this.child.stdin?.end();
        killProcessTree(this.child, 'SIGTERM', 3_000);
        this.child = null;
      }
    }
    if (!this.child || this.child.killed || !this.child.stdin?.writable) {
      this.spawnProcess();
    }
    this.resetTurn();
    this.autoRetries = 0;
    this.seenErrors.clear();
    this.resumes = 0;
    this.silentContinues = 0;
    this.toolSinceText = false;
    this.turnActive = true;
    this.lastActivity = Date.now();
    this.startWatchdog();
    const prefixParts: string[] = [];
    for (const m of media ?? []) {
      if (m.kind === 'image') {
        if (m.filePath) {
          prefixParts.push(
            `[Image jointe « ${m.name} » : ${m.filePath} — lis ce fichier avec read_file pour voir l'image]`,
          );
        } else {
          prefixParts.push(`[Image jointe « ${m.name} » (${m.mediaType})]`);
        }
      } else {
        const safeName = m.name.replace(/["<>&]/g, (c) => `&#${c.charCodeAt(0)};`);
        if (m.extractedText?.trim()) {
          const body = m.extractedText.replace(/<\/document>/gi, '<\\/document>');
          prefixParts.push(`<document name="${safeName}">\n${body}\n</document>`);
        } else if (m.filePath) {
          prefixParts.push(
            `[PDF joint « ${m.name} » : ${m.filePath} — lis ce fichier avec read_file pour consulter le document]`,
          );
        } else {
          prefixParts.push(`[PDF joint « ${m.name} » : aucun texte extractible]`);
        }
      }
    }
    const baseText = text.trim() ? text : 'Analyse les pièces jointes ci-dessus.';
    const content = prefixParts.length ? `${prefixParts.join('\n\n')}\n\n${baseText}` : baseText;
    const payload = JSON.stringify({ event: 'user', message: { role: 'user', content } });
    this.child?.stdin?.write(`${payload}\n`);
  }

  async interrupt(): Promise<void> {
    if (!this.child) return;
    this.endTurn();
    this.interrupted = true;
    this.mapper.markInterrupted();
    this.child.kill('SIGINT');
    await Promise.resolve();
  }

  async setMode(mode: PermissionMode): Promise<void> {
    if (mode !== this.mode) this.modeDirty = true;
    this.mode = mode;
    await Promise.resolve();
  }

  async setModel(): Promise<void> {
    await Promise.resolve();
  }

  respondPermission(): void {
    // Non supporté : permissions statiques uniquement (`capabilities.dynamicPermissions === false`).
  }

  async close(): Promise<void> {
    this.closed = true;
    this.endTurn();
    if (this.child) {
      try {
        this.child.stdin?.end();
      } catch {
        /* ignore */
      }
      killProcessTree(this.child, 'SIGTERM', 3_000);
      this.child = null;
    }
    this.mcpPrepared?.cleanup();
    await Promise.resolve();
  }
}
