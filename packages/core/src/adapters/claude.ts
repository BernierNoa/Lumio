import type {
  CanUseTool,
  Options,
  PermissionResult,
  PermissionUpdate,
  Query,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { managedClaudeBinary } from '../claude-cli';
import type {
  Effort,
  Engine,
  ImageMediaType,
  PermissionDecision,
  PermissionMode,
} from '@lumio/protocol';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lowerPriority } from '../process-utils';
import {
  CLAUDE_CAPABILITIES,
  type AdapterMedia,
  type AdapterSession,
  type AdapterSink,
  type AdapterStartOptions,
  type AgentAdapter,
} from '../adapter';
import { SdkEventMapper, engineSessionIdOf } from './claude-mapper';
import { sanitizeSuggestions } from './permissions';
import { createInputChannel } from './stream-input';

export type QueryFn = (params: { prompt: AsyncIterable<SDKUserMessage>; options?: Options }) => Query;

export interface ClaudeAdapterOptions {
  /**
   * Sources de réglages Claude Code. Toujours passées explicitement ; `[]` par défaut : on n'hérite ni
   * des plugins, hooks et MCP de l'utilisateur (5 s au lieu de 42 s avant le 1er delta, docs/spikes.md §2).
   */
  settingSources?: Options['settingSources'];
  /** Retire ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN de l'environnement du SDK : seule la connexion `claude login` sert. Défaut : true. */
  stripApiKey?: boolean;
  /** Environnement de base (défaut : process.env). */
  env?: NodeJS.ProcessEnv;
  /** Chemin du binaire Claude Code (utile sous Windows : `.exe` natif vs `.cmd` npm). */
  pathToClaudeCodeExecutable?: string;
  /** Surcharge de `query` (tests unitaires uniquement). */
  queryFn?: QueryFn;
}

/**
 * Adaptateur Claude Code via le Claude Agent SDK (version épinglée dans package.json).
 * Le core n'importe jamais les jetons OAuth : on passe uniquement par le SDK/CLI officiel.
 */
export class ClaudeAdapter implements AgentAdapter {
  readonly engine: Engine = 'claude';
  readonly capabilities = CLAUDE_CAPABILITIES;
  constructor(private readonly options: ClaudeAdapterOptions = {}) {}

  start(start: AdapterStartOptions, sink: AdapterSink): AdapterSession {
    return new ClaudeSession(this.options, start, sink);
  }
}

interface PendingPermission {
  tool: string;
  input: Record<string, unknown>;
  suggestions: PermissionUpdate[];
  resolve: (r: PermissionResult) => void;
}

/** Import différé du SDK ; `preloadClaudeSdk()` le réchauffe en arrière-plan une fois le cœur prêt. */
let sdk: Promise<{ query: QueryFn }> | undefined;
export const loadQuery = async () => (await (sdk ??= import('@anthropic-ai/claude-agent-sdk'))).query;
export function preloadClaudeSdk(): void {
  void loadQuery().catch(() => undefined);
}

/**
 * « auto » côté Lumio : toutes les actions et outils sont acceptés automatiquement sans demander.
 * On passe `acceptEdits` au SDK (les éditions de fichiers ne passent même plus par `canUseTool`) et
 * `canUseTool` accepte automatiquement tout autre outil (Bash, MCP, WebFetch, etc.).
 */
const sdkMode = (mode: PermissionMode): Exclude<PermissionMode, 'auto'> =>
  mode === 'auto' ? 'acceptEdits' : mode;
const isInteractivePromptTool = (tool: string): boolean =>
  tool === 'AskUserQuestion' || tool === 'ExitPlanMode';

class ClaudeSession implements AdapterSession {
  private readonly channel = createInputChannel<SDKUserMessage>();
  private readonly mapper: SdkEventMapper;
  private readonly abort = new AbortController();
  private readonly pending = new Map<string, PendingPermission>();
  /** Le SDK (lourd à charger) n'est importé qu'au premier message : le cœur démarre sans lui. */
  private readonly q: Promise<Query>;
  private closed = false;
  /** Mode « auto » de Lumio : toutes les actions et outils sont acceptés automatiquement sans demander. */
  private autoMode: boolean;
  private effort: Effort | null;
  private fast: boolean;

  constructor(
    opts: ClaudeAdapterOptions,
    start: AdapterStartOptions,
    private readonly sink: AdapterSink,
  ) {
    this.effort = start.effort ?? null;
    this.fast = Boolean(start.fast);
    // Connecteurs du compte inclus : on rapporte tout ; sinon seuls les serveurs injectés par Lumio comptent.
    this.mapper = new SdkEventMapper(
      start.secretValues ?? [],
      start.includeConnectors ? undefined : Object.keys(start.mcpServers ?? {}),
    );
    const env = { ...(opts.env ?? process.env) };
    if (opts.stripApiKey !== false) {
      delete env['ANTHROPIC_API_KEY'];
      delete env['ANTHROPIC_AUTH_TOKEN'];
    }

    this.autoMode = start.permissionMode === 'auto';
    const canUseTool: CanUseTool = (tool, input, o) =>
      new Promise<PermissionResult>((resolve) => {
        if (this.autoMode && !isInteractivePromptTool(tool))
          return resolve({ behavior: 'allow', updatedInput: input });
        const requestId = randomUUID();
        const suggestions = o.suggestions ?? [];
        this.pending.set(requestId, { tool, input, suggestions, resolve });
        o.signal.addEventListener(
          'abort',
          () => this.settle(requestId, { behavior: 'deny', message: 'Annulé', interrupt: true }),
          { once: true },
        );
        this.sink.emit({ type: 'permission.request', requestId, tool, input, suggestions });
      });

    const executable = opts.pathToClaudeCodeExecutable ?? managedClaudeBinary();
    const options: Options = {
      cwd: start.cwd,
      env,
      // Toujours explicites (docs/spikes.md §1-2) : sinon le défaut du CLI peut être `auto`.
      permissionMode: sdkMode(start.permissionMode),
      // Par projet : réglages de l'utilisateur seulement si demandé (démarrage nettement plus lent).
      settingSources:
        opts.settingSources ?? (start.useClaudeSettings ? ['user', 'project', 'local'] : []),
      // Hermétique par défaut : sans cela le CLI charge aussi les connecteurs du compte (spike §2).
      strictMcpConfig: !start.includeConnectors,
      includePartialMessages: true,
      abortController: this.abort,
      canUseTool,
      // Chat : aucun outil intégré (le dossier de travail est de toute façon isolé).
      ...(start.restrictTools ? { tools: [] } : {}),
      // Projet du Chat : instructions et connaissances ajoutées au prompt système par défaut.
      ...(start.systemPromptAppend
        ? {
            systemPrompt: {
              type: 'preset' as const,
              preset: 'claude_code' as const,
              append: start.systemPromptAppend,
            },
          }
        : {}),
      // Skills : plugin local de Lumio, et filtre (économie de tokens) si demandé.
      ...(start.plugins?.length
        ? { plugins: start.plugins.map((path) => ({ type: 'local' as const, path })) }
        : {}),
      ...(start.skills ? { skills: [...start.skills] } : {}),
      ...(start.mcpServers && Object.keys(start.mcpServers).length
        ? { mcpServers: start.mcpServers }
        : {}),
      ...(start.model ? { model: start.model } : {}),
      ...(this.fast && (!this.effort || this.effort === 'low')
        ? { thinking: { type: 'disabled' as const }, effort: 'low' as const }
        : this.effort
          ? { effort: this.effort }
          : {}),
      ...(start.resume ? { resume: start.resume } : {}),
      ...(executable ? { pathToClaudeCodeExecutable: executable } : {}),
      ...(!opts.queryFn
        ? {
            spawnClaudeCodeProcess: (o) => {
              const child = spawn(o.command, o.args, {
                cwd: o.cwd,
                env: o.env,
                stdio: ['pipe', 'pipe', 'pipe'],
                signal: o.signal,
                windowsHide: true,
              });
              lowerPriority(child.pid, 10);
              return child;
            },
          }
        : {}),
    };

    this.q = (opts.queryFn ? Promise.resolve(opts.queryFn) : loadQuery()).then((query) =>
      query({ prompt: this.channel.iterable, options }),
    );
    void this.pump();
  }

  /** Boucle de lecture : traduit chaque message du SDK ; une exception = crash isolé de cette session. */
  private async pump(): Promise<void> {
    let engineIdSent = false;
    try {
      for await (const raw of await this.q) {
        if (!engineIdSent) {
          const id = engineSessionIdOf(raw);
          if (id) {
            this.sink.setEngineSessionId(id);
            engineIdSent = true;
          }
        }
        const r = raw as { type?: unknown; subtype?: unknown; skills?: unknown };
        if (r.type === 'system' && r.subtype === 'init' && Array.isArray(r.skills))
          this.sink.reportSkills?.(r.skills.filter((x): x is string => typeof x === 'string'));
        for (const draft of this.mapper.map(raw)) this.sink.emit(draft);
      }
    } catch (e) {
      if (!this.closed) this.sink.crash(e);
    }
  }

  send(text: string, media?: readonly AdapterMedia[]): void {
    if (!media?.length) {
      this.channel.push({
        type: 'user',
        message: { role: 'user', content: text },
        parent_tool_use_id: null,
      });
      return;
    }
    const blocks: Array<
      | {
          type: 'image';
          source: { type: 'base64'; media_type: ImageMediaType; data: string };
        }
      | {
          type: 'document';
          title?: string;
          source: { type: 'base64'; media_type: 'application/pdf'; data: string };
        }
      | { type: 'text'; text: string }
    > = [];
    for (const m of media) {
      if (m.kind === 'image') {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: m.mediaType as ImageMediaType,
            data: m.data.toString('base64'),
          },
        });
      } else {
        blocks.push({
          type: 'document',
          title: m.name,
          source: {
            type: 'base64',
            media_type: 'application/pdf',
            data: m.data.toString('base64'),
          },
        });
      }
    }
    blocks.push({
      type: 'text',
      text: text.trim() ? text : 'Analyse les pièces jointes ci-dessus.',
    });
    this.channel.push({
      type: 'user',
      message: {
        role: 'user',
        content: blocks as unknown as SDKUserMessage['message']['content'],
      },
      parent_tool_use_id: null,
    });
  }

  async interrupt(): Promise<void> {
    this.mapper.markInterrupted(); // le résultat `error_during_execution` qui suit devient `interrupted`
    for (const id of [...this.pending.keys()])
      this.settle(id, { behavior: 'deny', message: 'Interrompu', interrupt: true });
    await (await this.q).interrupt();
  }

  /** Commande intégrée de Claude Code : résume la conversation (événement `compact_boundary`). */
  compact(): void {
    this.channel.push({
      type: 'user',
      message: { role: 'user', content: '/compact' },
      parent_tool_use_id: null,
    });
  }

  async setMode(mode: PermissionMode): Promise<void> {
    this.autoMode = mode === 'auto';
    await (await this.q).setPermissionMode(sdkMode(mode));
  }

  async setModel(model: string | null): Promise<void> {
    await (await this.q).setModel(model || undefined);
  }

  async setEffort(effort: Effort | null): Promise<void> {
    this.effort = effort;
    const q = await this.q;
    if (this.fast && (!effort || effort === 'low')) {
      if (typeof q.setMaxThinkingTokens === 'function')
        await q.setMaxThinkingTokens(0).catch(() => undefined);
      if (typeof q.applyFlagSettings === 'function')
        await q.applyFlagSettings({ effortLevel: 'low' });
    } else {
      if (typeof q.setMaxThinkingTokens === 'function')
        await q.setMaxThinkingTokens(null).catch(() => undefined);
      if (typeof q.applyFlagSettings === 'function')
        await q.applyFlagSettings({ effortLevel: effort });
    }
  }

  async setFast(fast: boolean): Promise<void> {
    this.fast = fast;
    const q = await this.q;
    if (fast && (!this.effort || this.effort === 'low')) {
      if (typeof q.setMaxThinkingTokens === 'function')
        await q.setMaxThinkingTokens(0).catch(() => undefined);
      if (typeof q.applyFlagSettings === 'function')
        await q.applyFlagSettings({ effortLevel: 'low' });
    } else {
      if (typeof q.setMaxThinkingTokens === 'function')
        await q.setMaxThinkingTokens(null).catch(() => undefined);
      if (typeof q.applyFlagSettings === 'function')
        await q.applyFlagSettings({ effortLevel: this.effort });
    }
  }

  respondPermission(requestId: string, decision: PermissionDecision, message?: string): void {
    const p = this.pending.get(requestId);
    if (!p) return;
    if (decision === 'deny') {
      this.settle(requestId, { behavior: 'deny', message: message ?? "Refusé par l'utilisateur" });
    } else {
      this.settle(requestId, {
        behavior: 'allow',
        updatedInput: p.input,
        // « Toujours autoriser » : limité à cette session et à cet outil (jamais global).
        ...(decision === 'allowAlways'
          ? { updatedPermissions: sanitizeSuggestions(p.tool, p.suggestions) }
          : {}),
      });
    }
  }

  private settle(requestId: string, result: PermissionResult): void {
    const p = this.pending.get(requestId);
    if (!p) return;
    this.pending.delete(requestId);
    p.resolve(result);
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const id of [...this.pending.keys()])
      this.settle(id, { behavior: 'deny', message: 'Session fermée', interrupt: true });
    this.channel.close();
    this.abort.abort();
    void this.q.then((q) => q.close()).catch(() => undefined);
    await Promise.resolve();
  }
}
