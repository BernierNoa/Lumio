import {
  ProtocolError,
  estimateTokens,
  type AgentEvent,
  type AgentEventDraft,
  type Effort,
  type Engine,
  type PermissionDecision,
  type PermissionMode,
  type Provider,
  type QueuedMessage,
  type SessionInfo,
  type SessionKind,
  type SessionStatus,
} from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENTS_MCP_NAME } from './agents-mcp';
import { classifyError } from './errors';
import { detectGit, validateMentions, validateProjectDir } from './projects';
import {
  CAPABILITIES_BY_PROVIDER,
  type AdapterMedia,
  type AdapterSendOptions,
  type AdapterSession,
  type AgentAdapter,
} from './adapter';
import { silentLogger, type Logger } from './logger';
import type { MediaStore } from './media';
import type { McpLaunch, McpLaunchResolver } from './mcp/registry';
import type { EffectiveClaude } from './settings';
import type { Repo } from './storage/repo';
import {
  buildTranscriptForSummary,
  formatCompactedContext,
  summarizeConversation,
} from './summarize';
import { relayPrompt } from './quota-relay';

export interface CreateSessionParams {
  kind: SessionKind;
  provider?: Provider | undefined;
  engine: Engine;
  cwd?: string | undefined;
  title?: string | undefined;
  projectId?: string | undefined;
  /** Chat seulement : projet du Chat (instructions + connaissances). */
  chatProjectId?: string | undefined;
  model?: string | undefined;
  effort?: Effort | undefined;
  toolsEnabled?: boolean | null | undefined;
  browserEnabled?: boolean | null | undefined;
  memoryEnabled?: boolean | null | undefined;
  orchestratorEnabled?: boolean | null | undefined;
  /** Résumé initial (continuation fraîche), persisté hors WS. */
  compactedSummary?: string | null | undefined;
  /** Worktree Git isolé créé pour cette session de code. */
  worktree?: { worktreePath: string; branch: string; baseBranch: string } | undefined;
  permissionMode: PermissionMode;
}

interface Live {
  adapterSession: AdapterSession;
  /** requestId → outil demandé. */
  pendingPermissions: Map<string, string>;
  /** Contexte du projet du Chat à placer devant le prochain message (moteurs sans prompt système). */
  contextPrefix?: string;
  /** Dernier instant d'activité (pour fermer automatiquement les sessions CLI inactives). */
  lastActivityAt: number;
  lastDeltaMessageId?: string;
  appliedFast?: boolean;
  appliedModel?: string | null;
}

export type EventListener = (event: AgentEvent) => void;
export type SessionChange =
  { type: 'updated'; session: SessionInfo } | { type: 'removed'; sessionId: string };
export type SessionChangeListener = (change: SessionChange) => void;

const DEFAULT_CHAT_TITLE = 'Nouveau chat';
const DEFAULT_CODE_TITLE = 'Nouvelle session';
const CHAT_AGENTS_HINT =
  'Tu disposes des outils MCP `lumio_agents` (`list_agents`, `get_agent`, `update_agent`) pour consulter et modifier les agents Lumio existants (nom, rôle, instructions, mission, contexte, fournisseur, modèle, effort, accès MCP, discussion entre agents, planification cron). Avant toute modification, appelle `get_agent` pour lire la configuration actuelle afin de ne pas écraser involontairement le contenu existant, puis applique uniquement les champs à changer avec `update_agent`.';
const isDefaultTitle = (t: string) => t === DEFAULT_CHAT_TITLE || t === DEFAULT_CODE_TITLE;
const snippet = (text: string, max: number) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/**
 * Orchestre les sessions : crée, démarre, interrompt, reprend, ferme. Chaque session a son propre
 * adaptateur vivant ; une panne d'un adaptateur est isolée (événement `error`, statut `error`) et ne
 * touche jamais les autres sessions. Tout événement est persisté AVANT d'être diffusé.
 */
export class SessionManager {
  private readonly live = new Map<string, Live>();
  private readonly listeners = new Set<EventListener>();
  private readonly sessionListeners = new Set<SessionChangeListener>();
  /** Titre candidat (1er message) en attente de la fin du premier tour. */
  private readonly pendingTitle = new Map<string, string>();
  /** Garde-fous anti-boucle pour la compaction automatique entre deux tours. */
  private readonly autoCompacting = new Map<string, Promise<void>>();
  private readonly lastAutoCompactSeq = new Map<string, number>();
  /** Tampon de regroupement des `message.delta` pendant le streaming (réduit SQLite + frames WS). */
  private readonly pendingDeltas = new Map<
    string,
    { messageId: string; text: string; timer: ReturnType<typeof setTimeout> }
  >();
  private idleReaper: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly repo: Repo,
    private readonly adapters: Partial<Record<Engine, AgentAdapter>>,
    private readonly logger: Logger = silentLogger,
    private readonly options: {
      chatsDir?: string;
      mcp?: McpLaunchResolver;
      /** Réglages effectifs d'une session (surcharge du projet sinon réglage global). */
      claude?: (projectId: string | null) => EffectiveClaude;
      /** Skills d'une session de code (plugin Lumio + filtre) ; et skills découverts par le moteur. */
      skills?: {
        launch: (session: SessionInfo) => { plugins?: string[]; skills?: string[] };
        discover: (names: string[]) => void;
      };
      /** Projets du Chat : existence, et contexte (instructions + connaissances) d'une conversation. */
      chatProjects?: {
        exists: (id: string) => boolean;
        contextOf: (id: string | null) => string | undefined;
      };
      /** Agents : contexte (rôle, instructions, mission, connaissances, équipe) de la conversation d'un agent. */
      agents?: { contextOf: (sessionId: string) => string | undefined };
      /** Lumy : contexte système et identification de ses conversations (accès complet aux outils). */
      lumy?: {
        contextOf: (sessionId: string) => string | undefined;
        isLumy?: (sessionId: string) => boolean;
        isMainSession?: (sessionId: string) => boolean;
        isFast?: (sessionId: string) => boolean;
      };
      /** Orchestrateur multi-modèles (sessions Code) : contexte système et arrêt des sous-agents. */
      orchestrator?: {
        contextOf: (session: SessionInfo) => string | undefined;
        onInterrupt?: (sessionId: string) => Promise<void>;
      };
      /** Mémoire persistante : bloc dynamique (Core + projet + pertinent à la requête) injecté au démarrage. */
      memory?: {
        contextOf: (session: SessionInfo, prompt?: string) => string | undefined;
        prepareContext?: (session: SessionInfo, prompt?: string) => Promise<string | undefined>;
        onCompact?: (session: SessionInfo) => void;
      };
      /** Stockage des médias (images et PDF joints aux messages). */
      media?: MediaStore;
      /** Seuil de compaction automatique (0 = désactivée ; ex. 0.7 = 70 % de la fenêtre). */
      autoCompactRatio?: () => number;
      /** En mode Chat vocal, ajoute une brève consigne de concision orale au message envoyé au modèle. */
      voiceConcisePrompt?: () => boolean;
      /** Notifié quand un tour d'agent se termine (statut repassé à idle/error). */
      onTurnCompleted?: (session: SessionInfo, reason: string) => void;
      /** Regroupement des `message.delta` consécutifs (ms). 0 = désactivé (défaut). */
      deltaCoalesceMs?: number;
      /** Ferme automatiquement les sessions CLI inactives (ex. `agy -p=`, `claude`) après ce délai (ms). 0 = désactivé. */
      idleCloseMs?: number;
    } = {},
  ) {
    if ((options.idleCloseMs ?? 0) > 0) {
      const intervalMs = Math.max(5_000, Math.min(60_000, Math.floor(options.idleCloseMs! / 3)));
      this.idleReaper = setInterval(() => this.reapIdleSessions(), intervalMs);
      this.idleReaper.unref?.();
    }
  }

  /** Ferme les adaptateurs vivants au repos depuis `idleCloseMs` dès qu'un `engineSessionId` permet la reprise. */
  reapIdleSessions(now = Date.now()): number {
    const idleCloseMs = this.options.idleCloseMs ?? 0;
    if (idleCloseMs <= 0) return 0;
    let closedCount = 0;
    for (const [sessionId, live] of [...this.live.entries()]) {
      if (live.pendingPermissions.size > 0) continue;
      const effectiveIdleMs = this.options.lumy?.isMainSession?.(sessionId)
        ? Math.max(idleCloseMs, 60 * 60_000)
        : idleCloseMs;
      if (now - live.lastActivityAt < effectiveIdleMs) continue;
      const s = this.repo.getSession(sessionId);
      if (!s || s.status !== 'idle' || !s.engineSessionId) continue;
      closedCount++;
      void this.close(sessionId).catch(() => undefined);
    }
    return closedCount;
  }

  /** Serveurs MCP résolus à l'avance (async : les secrets viennent du processus principal), consommés par `start`. */
  private readonly mcpPrepared = new Map<string, McpLaunch>();
  private readonly mcpPreparing = new Map<string, Promise<void>>();
  /** Contexte mémoire pré-calculé (async : embeddings locaux sur le 1er message), consommé par `start`. */
  private readonly memoryPrepared = new Map<string, string | undefined>();
  private readonly memoryPreparing = new Map<string, Promise<void>>();

  /**
   * Prépare le bloc mémoire hybride (vecteurs + FTS5 + graphe) pour le premier message d'une session.
   * Ne lève jamais : en cas d'erreur, `start()` replie sur le mode synchrone.
   */
  async prepareMemory(sessionId: string, prompt?: string): Promise<void> {
    const prep = this.options.memory?.prepareContext;
    const session = this.repo.getSession(sessionId);
    if (!prep || !session || this.live.has(sessionId) || this.memoryPrepared.has(sessionId))
      return;
    const inflight = this.memoryPreparing.get(sessionId);
    if (inflight) return inflight;
    const promise = (async () => {
      try {
        this.memoryPrepared.set(sessionId, await prep(session, prompt));
      } catch (e) {
        this.logger.warn('préparation mémoire impossible', { error: errMessage(e) });
      } finally {
        this.memoryPreparing.delete(sessionId);
      }
    })();
    this.memoryPreparing.set(sessionId, promise);
    return promise;
  }

  /** Persiste et diffuse un événement synthétique (ex. pill `memory.updated` dans le fil de conversation). */
  emitSyntheticEvent(sessionId: string, draft: AgentEventDraft): AgentEvent | null {
    if (!this.repo.getSession(sessionId)) return null;
    const ev = this.repo.appendEvent(sessionId, draft);
    this.broadcast(ev);
    return ev;
  }

  /**
   * À appeler (await) avant `send`/`resume` d'une session de code non démarrée : résout les serveurs MCP actifs
   * et leurs secrets. Ne lève jamais : un échec devient un avertissement, la session démarre sans ce serveur.
   */
  async prepareMcp(sessionId: string): Promise<void> {
    const resolver = this.options.mcp;
    const session = this.repo.getSession(sessionId);
    if (!resolver || !session || this.live.has(sessionId) || this.mcpPrepared.has(sessionId))
      return;
    const inflight = this.mcpPreparing.get(sessionId);
    if (inflight) return inflight;
    const promise = (async () => {
      try {
        this.mcpPrepared.set(sessionId, await resolver.resolveSession(session));
      } catch (e) {
        this.logger.warn('résolution MCP impossible', { error: errMessage(e) });
      } finally {
        this.mcpPreparing.delete(sessionId);
      }
    })();
    this.mcpPreparing.set(sessionId, promise);
    return promise;
  }

  /** Préchauffe une session (MCP + mémoire + démarrage adaptateur) en arrière-plan. */
  async warm(sessionId: string): Promise<void> {
    const session = this.repo.getSession(sessionId);
    if (!session || this.live.has(sessionId)) return;
    if (session.status === 'working' || session.status === 'waiting') return;
    const adapter = this.adapters[session.engine];
    if (
      !adapter ||
      session.engine === 'fake' ||
      (!adapter.capabilities.streamingInput && session.provider !== 'ollama')
    )
      return;
    await Promise.all([this.prepareMcp(sessionId), this.prepareMemory(sessionId)]);
    const current = this.repo.getSession(sessionId);
    if (!current || this.live.has(sessionId)) return;
    if (current.status === 'working' || current.status === 'waiting') return;
    try {
      this.start(sessionId);
    } catch (e) {
      this.logger.warn('préchauffage session ignoré', { error: errMessage(e) });
    }
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeSessions(listener: SessionChangeListener): () => void {
    this.sessionListeners.add(listener);
    return () => this.sessionListeners.delete(listener);
  }

  // ---------- lecture ----------

  list(): SessionInfo[] {
    return this.repo.listSessions();
  }

  find(sessionId: string): SessionInfo | undefined {
    return this.repo.getSession(sessionId);
  }

  get(sessionId: string, afterSeq?: number): { session: SessionInfo; events: AgentEvent[] } {
    this.flushDelta(sessionId);
    return { session: this.require(sessionId), events: this.repo.replay(sessionId, afterSeq) };
  }

  getRawEventsJson(
    sessionId: string,
    afterSeq?: number,
  ): { session: SessionInfo; eventsJson: string } {
    this.flushDelta(sessionId);
    return {
      session: this.require(sessionId),
      eventsJson: this.repo.replayEventsJson(sessionId, afterSeq),
    };
  }

  isRunning(sessionId: string): boolean {
    return this.live.has(sessionId);
  }

  // ---------- cycle de vie ----------

  create(params: CreateSessionParams): SessionInfo {
    const provider: Provider =
      params.provider ?? (params.engine === 'fake' ? 'claude' : params.engine);
    const engine: Engine = this.adapters[params.engine]
      ? params.engine
      : this.adapters[provider]
        ? provider
        : params.engine;
    if (!this.adapters[engine]) {
      throw new ProtocolError('adapter_error', `Moteur indisponible : ${engine}`);
    }
    const now = Date.now();
    const id = randomUUID();
    let cwd = params.cwd;
    if (params.kind === 'chat') {
      // Un chat tourne dans un dossier de travail isolé propre à Lumio, jamais dans un projet de l'utilisateur.
      cwd = join(this.options.chatsDir ?? join(tmpdir(), 'lumio-chats'), id);
      mkdirSync(cwd, { recursive: true });
    }
    if (params.chatProjectId) this.requireChatProject(params.kind, params.chatProjectId);
    let branch: string | null = null;
    if (params.kind === 'code' && params.projectId) {
      // Le cwd d'une session de code est le dossier du projet, revalidé par le core (jamais fourni par le renderer).
      const project = this.repo.getProject(params.projectId);
      if (!project)
        throw new ProtocolError('unknown_project', `Projet inconnu : ${params.projectId}`);
      cwd = params.worktree ? params.worktree.worktreePath : validateProjectDir(project.path);
      branch = params.worktree ? params.worktree.branch : detectGit(cwd).branch;
    } else if (!cwd) {
      throw new ProtocolError(
        'invalid_message',
        'projectId (ou cwd) est obligatoire pour une session de code',
      );
    }
    const session: SessionInfo = {
      id,
      kind: params.kind,
      projectId: params.projectId ?? null,
      chatProjectId: params.chatProjectId ?? null,
      title: params.title ?? (params.kind === 'chat' ? DEFAULT_CHAT_TITLE : DEFAULT_CODE_TITLE),
      provider,
      engine,
      model: params.model ?? null,
      effort: params.effort ?? null,
      toolsEnabled: params.toolsEnabled ?? null,
      browserEnabled: params.browserEnabled ?? null,
      memoryEnabled: params.memoryEnabled ?? null,
      orchestratorEnabled: params.orchestratorEnabled ?? null,
      permissionMode: params.permissionMode,
      cwd,
      branch,
      engineSessionId: null,
      preview: null,
      archivedAt: null,
      worktreePath: params.worktree?.worktreePath ?? null,
      worktreeBranch: params.worktree?.branch ?? null,
      worktreeBaseBranch: params.worktree?.baseBranch ?? null,
      worktreeMergedAt: null,
      status: 'idle',
      createdAt: now,
      updatedAt: now,
    };
    this.repo.insertSession(session, params.compactedSummary ?? null);
    this.notifySession(session);
    return session;
  }

  /** Démarre l'adaptateur de la session ; reprend (`resume`) si elle a déjà un identifiant moteur. Idempotent. */
  start(sessionId: string, initialPrompt?: string): SessionInfo {
    const session = this.require(sessionId);
    if (this.live.has(sessionId)) return session;
    const adapter = this.adapters[session.engine];
    if (!adapter)
      throw new ProtocolError('adapter_error', `Moteur indisponible : ${session.engine}`);

    const live = { pendingPermissions: new Map<string, string>(), lastActivityAt: Date.now() } as Live;
    const alive = () => this.live.get(sessionId) === live;
    // Enregistré AVANT adapter.start : un adaptateur peut émettre (ex. identifiant moteur) dès son constructeur.
    this.live.set(sessionId, live);
    const mcp = this.mcpPrepared.get(sessionId);
    this.mcpPrepared.delete(sessionId);
    const hasPreparedMemory = this.memoryPrepared.has(sessionId);
    const preparedMemory = this.memoryPrepared.get(sessionId);
    this.memoryPrepared.delete(sessionId);
    // Avertissements visibles (serveur ignoré, secret manquant) AVANT le démarrage du moteur.
    if (mcp?.statuses.length)
      this.emit(sessionId, { type: 'mcp.status', servers: mcp.statuses }, live);
    // Projet du Chat / Agent + éventuel résumé de compaction synthétique (avant la création d'engineSessionId).
    // Agent : contexte propre à l'agent, qu'il soit « chat » ou « code » (agent attaché à un projet).
    const agentContext = this.options.agents?.contextOf(session.id);
    const lumyContext = this.options.lumy?.contextOf(session.id);
    const isLumy = Boolean(lumyContext || this.options.lumy?.isLumy?.(session.id));
    const baseContext =
      lumyContext ??
      agentContext ??
      (session.kind === 'chat'
        ? this.options.chatProjects?.contextOf(session.chatProjectId)
        : undefined);
    const chatAgentsHint =
      session.kind === 'chat' && !agentContext && !lumyContext && mcp?.servers[AGENTS_MCP_NAME]
        ? CHAT_AGENTS_HINT
        : undefined;
    const resumeSummary = !session.engineSessionId
      ? this.repo.getCompactedSummary(sessionId)
      : null;
    const memoryContext = hasPreparedMemory
      ? preparedMemory
      : this.options.memory?.contextOf(session, initialPrompt);
    const orchestratorContext = this.options.orchestrator?.contextOf(session);
    const contextParts = [
      baseContext,
      orchestratorContext,
      memoryContext,
      chatAgentsHint,
      resumeSummary ? formatCompactedContext(resumeSummary) : undefined,
    ].filter((x): x is string => Boolean(x));
    const context = contextParts.length ? contextParts.join('\n\n') : undefined;
    const systemPromptAppend =
      context && (session.provider === 'claude' || session.provider === 'ollama')
        ? context
        : undefined;
    if (context && !systemPromptAppend) live.contextPrefix = context;
    const history = (() => {
      if (session.provider !== 'ollama') return undefined;
      const all = this.repo.replay(sessionId);
      // Après une compaction synthétique, ne rejoue que les tours postérieurs au dernier `context.compacted`.
      let startIdx = 0;
      for (let i = all.length - 1; i >= 0; i--) {
        if (all[i]?.type === 'context.compacted') {
          startIdx = i + 1;
          break;
        }
      }
      return all
        .slice(startIdx)
        .flatMap((e): Array<{ role: 'user' | 'assistant'; text: string }> =>
          e.type === 'message.user'
            ? [{ role: 'user', text: e.text }]
            : e.type === 'message.completed'
              ? [{ role: 'assistant', text: e.text }]
              : [],
        );
    })();
    const fast = Boolean(this.options.lumy?.isFast?.(sessionId));
    live.appliedFast = fast;
    live.appliedModel = session.model;
    try {
      live.adapterSession = adapter.start(
        {
          cwd: session.cwd,
          model: session.model,
          effort: session.effort,
          fast,
          permissionMode: session.permissionMode,
          resume: session.engineSessionId,
          restrictTools: session.kind === 'chat' && !isLumy,
          ...(systemPromptAppend ? { systemPromptAppend } : {}),
          ...(history?.length ? { history } : {}),
          useClaudeSettings: this.effectiveClaude(session).useClaudeSettings,
          includeConnectors: this.effectiveClaude(session).includeConnectors,
          ...(mcp && Object.keys(mcp.servers).length
            ? { mcpServers: mcp.servers, secretValues: mcp.secretValues }
            : {}),
          // Chat classique : sans outil, donc sans skill. Code : accès aux skills.
          ...(session.kind === 'code'
            ? (this.options.skills?.launch(session) ?? {})
            : { noSkills: true }),
          ...(this.options.media?.dir ? { mediaDir: this.options.media.dir } : {}),
        },
        {
          emit: (draft) => {
            if (alive()) this.emit(sessionId, draft, live);
          },
          setEngineSessionId: (id) => {
            if (alive()) this.patch(sessionId, { engineSessionId: id });
          },
          crash: (error) => {
            if (alive()) this.crash(sessionId, live, error);
          },
          reportSkills: (names) => this.options.skills?.discover(names),
        },
      );
    } catch (e) {
      this.live.delete(sessionId);
      this.crashEvent(sessionId, e);
      throw new ProtocolError('adapter_error', `Échec du démarrage : ${errMessage(e)}`);
    }
    return this.require(sessionId);
  }

  /** Alias explicite pour la commande `session.resume`. */
  resume(sessionId: string): SessionInfo {
    return this.start(sessionId);
  }

  send(
    sessionId: string,
    input: string,
    attachments: readonly string[] = [],
    mediaIds: readonly string[] = [],
    opts?: { voiceMode?: boolean; adapterOpts?: AdapterSendOptions },
  ): void {
    const session = this.require(sessionId);
    if (session.status === 'working' || session.status === 'waiting') {
      throw new ProtocolError('session_busy', 'Un tour est déjà en cours');
    }
    const storedMedia = mediaIds.length
      ? (() => {
          if (!this.options.media) {
            throw new ProtocolError('invalid_attachment', 'Stockage média indisponible');
          }
          return this.options.media.resolveIds(mediaIds);
        })()
      : [];
    if (!input.trim() && storedMedia.length === 0) {
      throw new ProtocolError('invalid_message', 'Un message ou une pièce jointe est requis');
    }
    // Mentions `@` : validées AVANT tout démarrage (Claude Code les lit sans demander de permission).
    let text = input;
    if (session.kind === 'code' && (input.trim() || attachments.length)) {
      validateMentions(input, attachments, session.cwd);
      const missing = attachments.filter((a) => !input.includes(`@${a}`));
      if (missing.length) text = `${input} ${missing.map((a) => `@${a}`).join(' ')}`.trim();
    }
    this.start(sessionId, text);
    const live = this.live.get(sessionId);
    if (!live) throw new ProtocolError('session_not_running', 'Session non démarrée');
    const titleSource = text.trim() || storedMedia.map((m) => m.ref.name).join(', ');
    if (
      session.kind === 'chat' &&
      session.title === DEFAULT_CHAT_TITLE &&
      !this.pendingTitle.has(sessionId)
    ) {
      this.pendingTitle.set(sessionId, snippet(titleSource, 48)); // chat : titre après le premier échange
    } else if (session.kind === 'code' && session.title === DEFAULT_CODE_TITLE) {
      // code : le tour peut attendre une permission, on nomme la session dès le premier message
      this.patch(sessionId, {
        title: snippet(titleSource.replace(/^(\[\w+\]\s*)/, ''), 48) || DEFAULT_CODE_TITLE,
      });
    }
    const mediaRefs = storedMedia.map((m) => m.ref);
    this.emit(
      sessionId,
      { type: 'message.user', text, ...(mediaRefs.length ? { media: mediaRefs } : {}) },
      live,
    );
    this.setStatus(sessionId, 'working', live);
    const prefix = live.contextPrefix;
    delete live.contextPrefix;
    const adapterMedia: AdapterMedia[] = storedMedia.map((m) => ({
      id: m.ref.id,
      kind: m.ref.kind,
      name: m.ref.name,
      mediaType: m.ref.mediaType,
      data: m.data,
      ...(m.filePath === undefined ? {} : { filePath: m.filePath }),
      ...(m.extractedText === undefined ? {} : { extractedText: m.extractedText }),
    }));
    const voiceHint =
      opts?.voiceMode && this.options.voiceConcisePrompt?.()
        ? '[Mode chat vocal : réponds de manière naturelle, directe et concise comme à l’oral, sans tableaux ni gros blocs de code sauf si demandé.]\n\n'
        : '';
    const fullText = prefix ? `${prefix}\n\n---\n\n${voiceHint}${text}` : `${voiceHint}${text}`;
    try {
      live.adapterSession.send(
        fullText,
        adapterMedia.length ? adapterMedia : undefined,
        opts?.adapterOpts,
      );
    } catch (e) {
      this.crash(sessionId, live, e);
    }
  }

  /**
   * Compaction à la demande ou automatique :
   * - Claude (avec session moteur active) : `/compact` natif du SDK ;
   * - Codex / Antigravity / Ollama (ou sans `/compact` natif) : compaction synthétique (résumé structuré +
   *   redémarrage d'un contexte moteur neuf).
   */
  async compact(sessionId: string, trigger: 'manual' | 'auto' = 'manual'): Promise<void> {
    const session = this.require(sessionId);
    if (session.status === 'working' || session.status === 'waiting')
      throw new ProtocolError('session_busy', 'Un tour est déjà en cours');

    this.options.memory?.onCompact?.(session);

    const nativeCapable =
      Boolean(CAPABILITIES_BY_PROVIDER[session.provider]?.compact) &&
      Boolean(session.engineSessionId);
    if (nativeCapable) {
      this.start(sessionId);
      const live = this.requireLive(sessionId);
      if (live.adapterSession.compact) {
        this.setStatus(sessionId, 'working', live);
        try {
          live.adapterSession.compact();
          return;
        } catch (e) {
          this.crash(sessionId, live, e);
          return;
        }
      }
    }

    // Compaction synthétique universelle (Codex, Antigravity, Ollama, ou repli).
    const events = this.repo.replay(sessionId);
    const hasMessages = events.some(
      (e) => e.type === 'message.user' || e.type === 'message.completed',
    );
    if (!hasMessages) {
      throw new ProtocolError('session_not_running', 'Rien à compacter : la conversation est vide');
    }
    let lastContextTokens: number | undefined;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if (e.type === 'turn.completed' && e.contextTokens !== undefined) {
        lastContextTokens = e.contextTokens;
        break;
      }
    }
    const preTokens =
      lastContextTokens ?? Math.max(1, estimateTokens(buildTranscriptForSummary(events)));
    const summary = await summarizeConversation(
      this.adapters[session.engine],
      session.cwd,
      events,
      this.repo.getCompactedSummary(sessionId),
    );
    await this.resetWithSummary(sessionId, summary, { trigger, preTokens });
  }

  /**
   * Réinitialise le contexte moteur d'une session (en gardant tout le journal visuel affiché) et enregistre
   * un résumé concis injecté au prochain tour. Utilisé par la compaction synthétique et les agents cron.
   */
  async resetWithSummary(
    sessionId: string,
    summary: string,
    opts: { trigger: 'manual' | 'auto'; preTokens?: number } = { trigger: 'auto' },
  ): Promise<void> {
    this.require(sessionId);
    await this.close(sessionId);
    this.patch(sessionId, { engineSessionId: null });
    const clean = summary.trim();
    this.repo.setCompactedSummary(sessionId, clean || null);
    const postTokens = clean ? estimateTokens(clean) : 0;
    const preTokens = Math.max(opts.preTokens ?? postTokens * 4, postTokens, 1);
    const ev = this.repo.appendEvent(sessionId, {
      type: 'context.compacted',
      trigger: opts.trigger,
      preTokens,
      postTokens,
    });
    this.broadcast(ev);
  }

  /**
   * Crée une nouvelle session vierge (même projet, fournisseur, modèle, effort, mode et réglages outils)
   * pré-remplie avec un résumé concis de la session courante.
   */
  async continueFresh(sessionId: string): Promise<{ session: SessionInfo; summary: string }> {
    const src = this.require(sessionId);
    if (src.status === 'working' || src.status === 'waiting') {
      throw new ProtocolError('session_busy', 'Attends la fin du tour avant de continuer ailleurs');
    }
    const events = this.repo.replay(sessionId);
    const summary = await summarizeConversation(
      this.adapters[src.engine],
      src.cwd,
      events,
      this.repo.getCompactedSummary(sessionId),
    );
    const baseTitle = src.title.replace(/\s*\(suite\)$/i, '').trim() || src.title;
    const title = `${baseTitle} (suite)`.slice(0, 80);
    const created = this.create({
      kind: src.kind,
      provider: src.provider,
      engine: src.engine,
      cwd: src.cwd,
      title,
      projectId: src.projectId ?? undefined,
      chatProjectId: src.chatProjectId ?? undefined,
      model: src.model ?? undefined,
      effort: src.effort ?? undefined,
      toolsEnabled: src.toolsEnabled ?? null,
      browserEnabled: src.browserEnabled ?? null,
      memoryEnabled: src.memoryEnabled ?? null,
      orchestratorEnabled: src.orchestratorEnabled ?? null,
      compactedSummary: summary || null,
      permissionMode: src.permissionMode,
    });
    if (summary) {
      let lastContextTokens: number | undefined;
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i]!;
        if (e.type === 'turn.completed' && e.contextTokens !== undefined) {
          lastContextTokens = e.contextTokens;
          break;
        }
      }
      const postTokens = estimateTokens(summary);
      const preTokens = Math.max(
        lastContextTokens ?? estimateTokens(buildTranscriptForSummary(events)),
        postTokens,
        1,
      );
      const ev = this.repo.appendEvent(created.id, {
        type: 'context.compacted',
        trigger: 'manual',
        preTokens,
        postTokens,
      });
      this.broadcast(ev);
      this.patch(created.id, { preview: snippet(summary, 140) });
    }
    return { session: this.require(created.id), summary };
  }

  /** Résumé d'une session pour le fournisseur qui prend le relais ; c'est lui qui l'écrit, l'ancien étant à sa limite. */
  async relaySummary(sessionId: string, engine: Engine): Promise<string> {
    const src = this.require(sessionId);
    if (src.status === 'working' || src.status === 'waiting')
      throw new ProtocolError('session_busy', 'Attends la fin du tour avant de changer de fournisseur');
    return summarizeConversation(
      this.adapters[engine],
      src.cwd,
      this.repo.replay(sessionId),
      this.repo.getCompactedSummary(sessionId),
    );
  }

  /**
   * Crée la session qui prend le relais chez un autre fournisseur : mêmes projet, outils et mode, worktree transmis,
   * résumé injecté. Une nouvelle session (et non un changement sur place) garde justes les quotas par fournisseur.
   * Renvoie aussi la dernière demande, à envoyer pour lancer le travail.
   */
  createRelay(
    sessionId: string,
    target: { provider: Provider; engine: Engine; model?: string | undefined; label: string },
    summary: string,
  ): { session: SessionInfo; prompt: string; mediaIds: string[] } {
    const src = this.require(sessionId);
    if (src.status === 'working' || src.status === 'waiting')
      throw new ProtocolError('session_busy', 'Attends la fin du tour avant de changer de fournisseur');
    const last = this.repo
      .replay(sessionId)
      .filter((e) => e.type === 'message.user')
      .at(-1);
    if (last?.type !== 'message.user')
      throw new ProtocolError('invalid_message', 'Aucune demande à transmettre');
    const project = src.projectId ? this.repo.getProject(src.projectId) : undefined;
    const worktree =
      src.worktreePath && src.worktreeBranch && !src.worktreeMergedAt && existsSync(src.worktreePath)
        ? {
            worktreePath: src.worktreePath,
            branch: src.worktreeBranch,
            baseBranch: src.worktreeBaseBranch ?? '',
          }
        : undefined;
    const base = src.title.replace(/ \(relais [^)]*\)$/, '');
    const session = this.create({
      kind: src.kind,
      provider: target.provider,
      engine: target.engine,
      cwd: src.cwd,
      title: `${base.slice(0, 60)} (relais ${target.label})`,
      projectId: src.projectId ?? undefined,
      chatProjectId: src.chatProjectId ?? undefined,
      model: target.model,
      toolsEnabled: src.toolsEnabled ?? null,
      browserEnabled: src.browserEnabled ?? null,
      memoryEnabled: src.memoryEnabled ?? null,
      orchestratorEnabled: src.orchestratorEnabled ?? null,
      compactedSummary: summary || null,
      worktree,
      permissionMode: src.permissionMode,
    });
    if (worktree) {
      if (!src.worktreeBaseBranch) this.patch(session.id, { worktreeBaseBranch: null });
      // Une seule session possède le worktree : sinon la fusion groupée proposerait deux fois la même branche.
      this.patch(src.id, {
        worktreePath: null,
        worktreeBranch: null,
        worktreeBaseBranch: null,
        ...(project ? { cwd: project.path, branch: null } : {}),
      });
    }
    // La suite prévue par l'utilisateur continue chez le nouveau fournisseur.
    if (src.queue?.length) {
      this.setQueue(session.id, src.queue);
      this.setQueue(src.id, []);
    }
    // Relais en chaîne : la demande reçue est déjà enveloppée, on ne garde que l'originale.
    const request = last.text.split('\n\nDemande à terminer :\n').at(-1)!;
    return {
      session: this.require(session.id),
      prompt: relayPrompt(src.kind, request),
      mediaIds: last.media?.map((m) => m.id) ?? [],
    };
  }

  /** Relais demandé dans l'interface : résumé, nouvelle session, puis envoi de la dernière demande. */
  async relay(
    sessionId: string,
    target: { provider: Provider; engine: Engine; model?: string | undefined; label: string },
  ): Promise<SessionInfo> {
    const summary = await this.relaySummary(sessionId, target.engine);
    await this.close(sessionId);
    const next = this.createRelay(sessionId, target, summary);
    await Promise.all([
      this.prepareMcp(next.session.id),
      this.prepareMemory(next.session.id, next.prompt),
    ]);
    this.send(next.session.id, next.prompt, [], next.mediaIds);
    return this.require(next.session.id);
  }

  /** Surcharge par session des outils MCP, du navigateur intégré, de la mémoire et du mode Orchestrateur (`null` = hérite). */
  async setTools(
    sessionId: string,
    patch: {
      toolsEnabled?: boolean | null | undefined;
      browserEnabled?: boolean | null | undefined;
      memoryEnabled?: boolean | null | undefined;
      orchestratorEnabled?: boolean | null | undefined;
    },
  ): Promise<SessionInfo> {
    this.require(sessionId);
    const changes: Partial<Omit<SessionInfo, 'id'>> = {};
    if (patch.toolsEnabled !== undefined) changes.toolsEnabled = patch.toolsEnabled;
    if (patch.browserEnabled !== undefined) changes.browserEnabled = patch.browserEnabled;
    if (patch.memoryEnabled !== undefined) changes.memoryEnabled = patch.memoryEnabled;
    if (patch.orchestratorEnabled !== undefined)
      changes.orchestratorEnabled = patch.orchestratorEnabled;
    if (Object.keys(changes).length) {
      this.patch(sessionId, changes);
      await this.refreshContext(sessionId);
    }
    return this.require(sessionId);
  }

  async interrupt(sessionId: string): Promise<void> {
    this.require(sessionId);
    this.flushDelta(sessionId);
    await this.options.orchestrator?.onInterrupt?.(sessionId);
    const live = this.requireLive(sessionId);
    await this.guard(sessionId, live, () => live.adapterSession.interrupt());
  }

  async setMode(sessionId: string, mode: PermissionMode): Promise<void> {
    this.require(sessionId);
    this.patch(sessionId, { permissionMode: mode });
    const live = this.live.get(sessionId);
    if (live) {
      await this.guard(sessionId, live, () => live.adapterSession.setMode(mode));
      // Passage en mode auto : valide immédiatement les demandes d'outils déjà en attente.
      if (mode === 'auto') {
        for (const [reqId, tool] of [...live.pendingPermissions.entries()]) {
          if (tool !== 'AskUserQuestion' && tool !== 'ExitPlanMode') {
            this.respondPermission(sessionId, reqId, 'allow');
          }
        }
      }
    }
  }

  async setModel(sessionId: string, model: string | null): Promise<void> {
    const session = this.require(sessionId);
    const adapter = this.adapters[session.engine];
    const live = this.live.get(sessionId);
    if (live && adapter && !adapter.capabilities.switchModelMidSession) {
      throw new ProtocolError(
        'unsupported_capability',
        `Le fournisseur ${session.provider} ne permet pas de changer de modèle en cours de session.`,
      );
    }
    this.patch(sessionId, { model });
    if (live) {
      live.appliedModel = model;
      await this.guard(sessionId, live, () => live.adapterSession.setModel(model));
    }
  }

  async setFast(sessionId: string, fast: boolean): Promise<void> {
    this.require(sessionId);
    const live = this.live.get(sessionId);
    if (live && live.adapterSession.setFast) {
      live.appliedFast = fast;
      await this.guard(sessionId, live, () => live.adapterSession.setFast!(fast));
    }
  }

  async applyTurnOverrides(
    sessionId: string,
    overrides: { model?: string | null; fast?: boolean },
    initialPrompt?: string,
  ): Promise<void> {
    const session = this.require(sessionId);
    if (session.status === 'working' || session.status === 'waiting') return;
    this.start(sessionId, initialPrompt);
    const live = this.live.get(sessionId);
    if (!live) return;
    if (overrides.fast !== undefined && live.appliedFast !== overrides.fast) {
      live.appliedFast = overrides.fast;
      if (live.adapterSession.setFast) {
        await this.guard(sessionId, live, () => live.adapterSession.setFast!(overrides.fast!));
      }
    }
    if (overrides.model !== undefined && live.appliedModel !== overrides.model) {
      const adapter = this.adapters[session.engine];
      if (adapter?.capabilities.switchModelMidSession) {
        live.appliedModel = overrides.model;
        await this.guard(sessionId, live, () => live.adapterSession.setModel(overrides.model!));
      }
    }
  }

  async setEffort(sessionId: string, effort: Effort | null): Promise<void> {
    const session = this.require(sessionId);
    this.patch(sessionId, { effort });
    const live = this.live.get(sessionId);
    const adapter = this.adapters[session.engine];
    if (live && adapter && live.adapterSession.setEffort)
      await this.guard(sessionId, live, () => live.adapterSession.setEffort!(effort));
  }

  respondPermission(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
    message?: string,
  ): void {
    this.require(sessionId);
    const live = this.requireLive(sessionId);
    if (!live.pendingPermissions.has(requestId)) {
      throw new ProtocolError('unknown_request', `Demande de permission inconnue : ${requestId}`);
    }
    const tool = live.pendingPermissions.get(requestId);
    live.pendingPermissions.delete(requestId);
    this.emit(
      sessionId,
      {
        type: 'permission.response',
        requestId,
        decision,
        ...(message === undefined ? {} : { message }),
      },
      live,
    );
    if (live.pendingPermissions.size === 0) this.setStatus(sessionId, 'working', live);
    try {
      live.adapterSession.respondPermission(requestId, decision, message);
    } catch (e) {
      this.crash(sessionId, live, e);
      return;
    }
    // Plan approuvé : on sort du mode plan (UI et moteur restent alignés sur `default`).
    if (tool === 'ExitPlanMode' && decision !== 'deny') {
      this.patch(sessionId, { permissionMode: 'default' });
      void live.adapterSession
        .setMode('default')
        .catch((e: unknown) => this.crash(sessionId, live, e));
    }
  }

  archive(sessionId: string): void {
    const s = this.require(sessionId);
    if (s.status === 'working' || s.status === 'waiting') {
      throw new ProtocolError('session_busy', "Interromps la session avant de l'archiver");
    }
    this.patch(sessionId, { archivedAt: Date.now() });
    void this.close(sessionId);
  }

  unarchive(sessionId: string): void {
    this.require(sessionId);
    this.patch(sessionId, { archivedAt: null });
  }

  private effectiveClaude(session: SessionInfo): EffectiveClaude {
    return (
      this.options.claude?.(session.projectId) ?? {
        useClaudeSettings: false,
        includeConnectors: false,
      }
    );
  }

  private requireChatProject(kind: SessionKind, chatProjectId: string): void {
    if (kind !== 'chat')
      throw new ProtocolError(
        'invalid_message',
        'Seul un chat peut appartenir à un projet du Chat',
      );
    if (!this.options.chatProjects?.exists(chatProjectId))
      throw new ProtocolError('unknown_chat_project', `Projet inconnu : ${chatProjectId}`);
  }

  /** Range un chat dans un projet du Chat (ou l'en sort) ; le nouveau contexte vaut dès le prochain message. */
  async setChatProject(sessionId: string, chatProjectId: string | null): Promise<SessionInfo> {
    const s = this.require(sessionId);
    if (chatProjectId) this.requireChatProject(s.kind, chatProjectId);
    this.patch(sessionId, { chatProjectId });
    await this.refreshContext(sessionId);
    return this.require(sessionId);
  }

  /**
   * Le contexte d'un projet a changé : une session vivante au repos est fermée pour repartir (reprise) avec le
   * nouveau contexte au prochain message. Une session en plein tour garde l'ancien jusqu'à son redémarrage.
   */
  async refreshContext(sessionId: string): Promise<void> {
    const s = this.repo.getSession(sessionId);
    if (!s || !this.live.has(sessionId)) return;
    if (s.status === 'working' || s.status === 'waiting') return;
    await this.close(sessionId);
  }

  /** Attend la fin d'une compaction automatique : un message envoyé pendant serait coupé par le redémarrage du moteur. */
  async compactionSettled(sessionId: string): Promise<void> {
    await this.autoCompacting.get(sessionId);
  }

  /** Remplace la file de messages (voir `MessageQueue`) et prévient les clients. */
  setQueue(sessionId: string, queue: QueuedMessage[]): void {
    this.patch(sessionId, { queue });
  }

  rename(sessionId: string, title: string): void {
    this.require(sessionId);
    this.patch(sessionId, { title });
  }

  /** Ferme l'adaptateur (la session et son historique restent en base, reprenables). */
  async close(sessionId: string): Promise<void> {
    this.require(sessionId);
    this.flushDelta(sessionId);
    await this.options.orchestrator?.onInterrupt?.(sessionId);
    const live = this.live.get(sessionId);
    if (!live) return;
    this.live.delete(sessionId);
    await live.adapterSession
      .close()
      .catch((e: unknown) => this.logger.warn('close adaptateur', { error: errMessage(e) }));
    this.setStatusRaw(sessionId, 'idle');
  }

  async delete(sessionId: string): Promise<void> {
    this.require(sessionId);
    this.dropDelta(sessionId);
    await this.options.orchestrator?.onInterrupt?.(sessionId);
    const live = this.live.get(sessionId);
    this.live.delete(sessionId);
    if (live) await live.adapterSession.close().catch(() => undefined);
    this.repo.deleteSession(sessionId);
    this.pendingTitle.delete(sessionId);
    for (const l of this.sessionListeners) l({ type: 'removed', sessionId });
  }

  async shutdown(): Promise<void> {
    if (this.idleReaper) {
      clearInterval(this.idleReaper);
      this.idleReaper = null;
    }
    await Promise.all([...this.live.keys()].map((id) => this.close(id).catch(() => undefined)));
  }

  // ---------- interne ----------

  private require(sessionId: string): SessionInfo {
    const s = this.repo.getSession(sessionId);
    if (!s) throw new ProtocolError('unknown_session', `Session inconnue : ${sessionId}`);
    return s;
  }

  private requireLive(sessionId: string): Live {
    const live = this.live.get(sessionId);
    if (!live) throw new ProtocolError('session_not_running', "La session n'est pas démarrée");
    return live;
  }

  private flushDelta(sessionId: string): void {
    const pending = this.pendingDeltas.get(sessionId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingDeltas.delete(sessionId);
    if (!this.repo.getSession(sessionId)) return;
    const event = this.repo.appendEvent(sessionId, {
      type: 'message.delta',
      messageId: pending.messageId,
      text: pending.text,
    });
    this.broadcast(event);
  }

  private dropDelta(sessionId: string): void {
    const pending = this.pendingDeltas.get(sessionId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingDeltas.delete(sessionId);
  }

  /** Persiste puis diffuse. Met à jour le statut en fonction de l'événement. */
  private emit(sessionId: string, draft: AgentEventDraft, live: Live): void {
    live.lastActivityAt = Date.now();
    const coalesceMs = this.options.deltaCoalesceMs ?? 0;
    if (coalesceMs > 0 && draft.type === 'message.delta') {
      if (live.lastDeltaMessageId !== draft.messageId) {
        this.flushDelta(sessionId);
        live.lastDeltaMessageId = draft.messageId;
        const event = this.repo.appendEvent(sessionId, draft);
        this.broadcast(event);
        return;
      }
      const existing = this.pendingDeltas.get(sessionId);
      if (existing && existing.messageId === draft.messageId) {
        existing.text += draft.text;
        return;
      }
      if (existing) this.flushDelta(sessionId);
      const timer = setTimeout(() => this.flushDelta(sessionId), coalesceMs);
      timer.unref?.();
      this.pendingDeltas.set(sessionId, {
        messageId: draft.messageId,
        text: draft.text,
        timer,
      });
      return;
    }
    if (draft.type === 'message.completed' || draft.type === 'turn.completed') {
      live.lastDeltaMessageId = undefined;
    }
    this.flushDelta(sessionId);
    // Enrichit `turn.completed` avec le modèle actif de la session s'il n'est pas déjà annoncé par l'adaptateur.
    let toPersist = draft;
    if (draft.type === 'turn.completed' && !draft.model) {
      const model = this.repo.getSession(sessionId)?.model;
      if (model) toPersist = { ...draft, model: model.slice(0, 120) };
    }
    const event = this.repo.appendEvent(sessionId, toPersist);
    this.broadcast(event);
    switch (toPersist.type) {
      case 'message.user':
        this.patch(sessionId, {
          preview: snippet(
            toPersist.text || toPersist.media?.map((m) => m.name).join(', ') || '',
            140,
          ),
        });
        break;
      case 'message.completed':
        this.patch(sessionId, { preview: snippet(toPersist.text, 140) });
        break;
      case 'permission.request':
        live.pendingPermissions.set(toPersist.requestId, toPersist.tool);
        this.setStatus(sessionId, 'waiting', live);
        break;
      case 'turn.completed':
        this.applyAutoTitle(sessionId, toPersist.reason);
        live.pendingPermissions.clear();
        this.setStatus(sessionId, toPersist.reason === 'error' ? 'error' : 'idle', live);
        {
          const finished = this.repo.getSession(sessionId);
          if (finished) this.options.onTurnCompleted?.(finished, toPersist.reason);
        }
        if (
          toPersist.reason === 'completed' &&
          toPersist.contextTokens !== undefined &&
          toPersist.contextWindow &&
          toPersist.contextWindow > 0
        ) {
          const threshold = this.options.autoCompactRatio?.() ?? 0;
          const ratio = toPersist.contextTokens / toPersist.contextWindow;
          if (
            threshold > 0 &&
            ratio >= threshold &&
            !this.autoCompacting.has(sessionId) &&
            this.lastAutoCompactSeq.get(sessionId) !== event.seq
          ) {
            this.lastAutoCompactSeq.set(sessionId, event.seq);
            const done = new Promise<void>((resolve) => {
              setTimeout(() => {
                void this.compact(sessionId, 'auto')
                  .catch((e: unknown) =>
                    this.logger.warn('auto-compaction ignorée', { error: errMessage(e) }),
                  )
                  .finally(() => {
                    this.autoCompacting.delete(sessionId);
                    resolve();
                  });
              }, 0);
            });
            this.autoCompacting.set(sessionId, done);
          }
        }
        break;
      default:
        break;
    }
  }

  private setStatus(sessionId: string, status: SessionStatus, live: Live): void {
    const current = this.repo.getSession(sessionId)?.status;
    if (current === status) return;
    this.patch(sessionId, { status });
    const event = this.repo.appendEvent(sessionId, { type: 'session.status', status });
    this.broadcast(event);
    void live;
  }

  /** Change le statut sans passer par un adaptateur (fermeture, crash) mais en journalisant. */
  private setStatusRaw(sessionId: string, status: SessionStatus): void {
    if (!this.repo.getSession(sessionId)) return;
    if (this.repo.getSession(sessionId)?.status === status) return;
    this.patch(sessionId, { status });
    this.broadcast(this.repo.appendEvent(sessionId, { type: 'session.status', status }));
  }

  private patch(sessionId: string, patch: Partial<Omit<SessionInfo, 'id'>>): void {
    this.repo.updateSession(sessionId, patch);
    const session = this.repo.getSession(sessionId);
    if (session) this.notifySession(session);
  }

  private notifySession(session: SessionInfo): void {
    for (const l of this.sessionListeners) {
      try {
        l({ type: 'updated', session });
      } catch (e) {
        this.logger.error('listener session', { error: errMessage(e) });
      }
    }
  }

  /** Titre automatique après le premier échange : début du premier message (sans appel au modèle). */
  private applyAutoTitle(sessionId: string, reason: string): void {
    const title = this.pendingTitle.get(sessionId);
    if (!title || reason === 'error') return;
    this.pendingTitle.delete(sessionId);
    const current = this.repo.getSession(sessionId)?.title;
    if (current && isDefaultTitle(current)) this.patch(sessionId, { title });
  }

  private broadcast(event: AgentEvent): void {
    for (const l of this.listeners) {
      try {
        l(event);
      } catch (e) {
        this.logger.error('listener', { error: errMessage(e) });
      }
    }
  }

  private async guard(sessionId: string, live: Live, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      this.crash(sessionId, live, e);
      throw new ProtocolError('adapter_error', errMessage(e));
    }
  }

  private crash(sessionId: string, live: Live, error: unknown): void {
    if (this.live.get(sessionId) !== live) return;
    this.live.delete(sessionId);
    void live.adapterSession.close().catch(() => undefined);
    const status = this.repo.getSession(sessionId)?.status;
    this.crashEvent(sessionId, error);
    // Un moteur planté n'émet pas `turn.completed` : sans ce signal, une carte Kanban resterait « En cours ».
    if (status === 'working' || status === 'waiting') {
      const crashed = this.repo.getSession(sessionId);
      if (crashed) this.options.onTurnCompleted?.(crashed, 'error');
    }
  }

  private crashEvent(sessionId: string, error: unknown): void {
    this.logger.error('crash adaptateur', { sessionId, error: errMessage(error) });
    try {
      if (!this.repo.getSession(sessionId)) return;
      this.broadcast(
        this.repo.appendEvent(sessionId, {
          type: 'error',
          code:
            classifyError(errMessage(error), this.repo.getSession(sessionId)?.provider) ??
            'adapter_crash',
          message: errMessage(error),
        }),
      );
      this.setStatusRaw(sessionId, 'error');
    } catch (e) {
      // Base fermée ou session supprimée pendant le crash : on ne relance jamais une exception depuis un handler d'adaptateur.
      this.logger.error('journalisation du crash impossible', { sessionId, error: errMessage(e) });
    }
  }

  /** Marque le worktree d'une session comme fusionné/supprimé et ramène son `cwd` sur le dépôt principal. */
  markWorktreeMerged(sessionId: string, projectCwd: string, targetBranch: string | null): SessionInfo {
    this.patch(sessionId, {
      cwd: projectCwd,
      branch: targetBranch,
      worktreeMergedAt: Date.now(),
    });
    return this.require(sessionId);
  }

  /**
   * Revient en arrière dans l'historique d'une session jusqu'à `maxSeq` :
   * ferme l'adaptateur vivant, tronque les événements postérieurs, et prépare un résumé de continuation.
   */
  async rewindSession(
    sessionId: string,
    maxSeq: number,
  ): Promise<{ session: SessionInfo; events: AgentEvent[] }> {
    const session = this.require(sessionId);
    if (session.status === 'working' || session.status === 'waiting') {
      throw new ProtocolError('session_busy', 'Interromps le tour en cours avant de revenir en arrière.');
    }
    const live = this.live.get(sessionId);
    if (live) {
      this.live.delete(sessionId);
      await live.adapterSession.close().catch(() => undefined);
    }
    this.dropDelta(sessionId);
    this.repo.truncateEventsAfter(sessionId, maxSeq);
    const remaining = this.repo.replay(sessionId);
    const summaryText = buildTranscriptForSummary(remaining, 12_000);
    this.repo.setCompactedSummary(
      sessionId,
      summaryText ? formatCompactedContext(summaryText) : null,
    );
    this.patch(sessionId, {
      engineSessionId: null,
      status: 'idle',
    });
    return { session: this.require(sessionId), events: remaining };
  }
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
