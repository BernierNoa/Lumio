import {
  DEFAULT_MODELS_BY_PROVIDER,
  diffLumySnapshot,
  type LumySnapshot,
  HOME_TERMINAL_ID,
  MemoryImportItem,
  PDF_MAX_BYTES,
  ProtocolError,
  decodeClientMessage,
  encodeServerMessage,
  type AgentEvent,
  type ClaudeCheck,
  type ClientMessage,
  type Engine,
  type MemoryItemInfo,
  type Provider,
  type ProviderStatus,
  type ServerMessage,
  type SessionInfo,
} from '@lumio/protocol';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { AdapterSendOptions, AgentAdapter } from './adapter';
import { AgyAdapter } from './adapters/agy';
import { OpenCodeAdapter } from './adapters/opencode';
import { OpenCodeServerPool } from './adapters/opencode-server';
import { ProviderSetup, type SetupFetch } from './provider-setup';
import { ClaudeAdapter } from './adapters/claude';
import { CodexAdapter } from './adapters/codex';
import { OllamaAdapter } from './adapters/ollama';
import {
  ArtifactService,
  ArtifactStore,
  createArtifactHandler,
  createSharedArtifactHandler,
} from './artifacts';
import { ARTIFACTS_MCP_NAME, ARTIFACTS_MCP_PATH, createArtifactsMcpHandler } from './artifacts-mcp';
import { MediaStore, createMediaHandler, decodeBase64Strict } from './media';
import { createWebHandler, type WebOptions } from './web';
import { extractPdf } from './pdf';
import { BROWSER_MCP_NAME, BROWSER_MCP_PATH, createBrowserMcpHandler } from './browser/mcp-server';
import { NoBrowser, type BrowserBackend, type BrowserCall } from './browser/remote-browser';
import { createLogger, type Logger } from './logger';
import { MessageQueue } from './message-queue';
import { MemorySecretStore, type SecretStore } from './secrets';
import { suggestCommitMessage } from './commit-message';
import { ProjectGit } from './git';
import { WorktreeGit } from './git-worktree';
import { McpRegistry, type McpLaunch } from './mcp/registry';
import { checkClaude } from './claude-check';
import { listClaudeModels } from './claude-cli';
import { checkAllProviders, listProviderModels } from './providers-check';
import { SettingsService } from './settings';
import { CORE_VERSION } from './version';
import { ProjectService } from './project-service';
import { detectGit } from './projects';
import { TerminalManager, type PtyFactory } from './terminal';
import { SessionManager } from './session-manager';
import { openStorage } from './storage/db';
import { Repo } from './storage/repo';
import { SearchService } from './search';
import { probeClaudeQuotas } from './claude-quotas';
import { probeAgyQuotas, probeOpencodeQuotas } from './quotas';
import { UsageService } from './usage';
import type { RemoteManager } from './remote/manager';
import { listDirs } from './fs-list';
import { SkillsService } from './skills';
import { ChatProjectService } from './chat-projects';
import { AgentService } from './agents';
import { LumyService } from './lumy';
import { classifyLumyTurn, modelSupportsEffort, pickFastModel } from './lumy-fast';
import { LumyLive } from './lumy-live';
import { PowerShellPc, type PcBackend } from './pc/host';
import { LUMY_MCP_NAME, LUMY_MCP_PATH, createLumyMcpHandler } from './lumy-mcp';
import { MemoryService, agentScopeId, projectScopeId, type MemoryItem } from './memory';
import { LocalEmbeddingService } from './memory-embeddings';
import { consolidateMemories, extractMemoriesFromSession } from './memory-extract';
import {
  MEMORY_MCP_NAME,
  MEMORY_MCP_PATH,
  createMemoryMcpHandler,
  type MemoryMcpSessionContext,
} from './memory-mcp';
import { WorkflowService } from './workflows';
import { createWorkflowWebhookHandler } from './workflows-webhook';
import { latestReset } from './quota-relay';
import { KanbanService, providerLabel, type ExecToolResult, type VerifyCommandResult } from './kanban';
import { KanbanSupervisor } from './kanban-supervisor';
import { createKanbanWebhookHandler } from './kanban-webhook';
import { OrchestratorService } from './orchestrator';
import {
  ORCHESTRATOR_MCP_NAME,
  ORCHESTRATOR_MCP_PATH,
  createOrchestratorMcpHandler,
} from './orchestrator-mcp';
import { PushService, loadVapidKeys } from './push';
import { PermissionPush } from './push-actions';
import { createPushHttpHandler } from './push-http';
import { createWidgetHandler } from './widget';
import { WORKFLOWS_MCP_NAME, WORKFLOWS_MCP_PATH, createWorkflowsMcpHandler } from './workflows-mcp';
import { FakeVoiceService, LocalVoiceService, type VoiceServiceLike } from './voice';
import {
  AGENTS_MCP_NAME,
  AGENTS_MCP_PATH,
  AGENTS_SESSION_HEADER,
  agentToken,
  createAgentsMcpHandler,
} from './agents-mcp';

export interface CoreOptions {
  /** Défaut : 127.0.0.1. Tout autre hôte exige `allowNonLoopback` (future version VPS derrière Tailscale). */
  host?: string;
  /** 0 = port aléatoire. */
  port?: number;
  /** Jeton d'authentification (généré par le processus parent). Au moins 16 caractères. */
  token: string;
  /** Dossier de données (SQLite). `:memory:` pour les tests. */
  dataDir: string;
  adapters?: Partial<Record<Engine, AgentAdapter>>;
  /** Stockage de secrets injectable (safeStorage côté Electron). Défaut : mémoire. */
  secretStore?: SecretStore;
  logger?: Logger;
  allowNonLoopback?: boolean;
  /** Dossier des espaces de travail isolés des chats. Défaut : <dataDir>/chats. */
  chatsDir?: string;
  /** Fabrique de pty injectable (tests) ; défaut : node-pty chargé à la demande. */
  ptyFactory?: PtyFactory;
  /** Dossier personnel dont `.claude.json` est lu (import MCP). Défaut : celui de l'utilisateur. */
  homeDir?: string;
  /** Délai maximal d'un test de connexion MCP (ms). */
  mcpTestTimeoutMs?: number;
  /** Contrôle de connexion Claude (injectable : tests et e2e sans binaire réel). */
  claudeCheck?: () => Promise<ClaudeCheck>;
  /** Contrôle multi-fournisseurs injectable (tests et e2e sans binaires réels). */
  providersCheck?: () => Promise<ProviderStatus[]>;
  /** `fetch` injectable pour l'installation des fournisseurs (tests sans réseau). */
  providerFetch?: SetupFetch;
  /** Contrôle post-installation injectable (tests : le binaire téléchargé n'est pas exécutable). */
  providerSmokeTest?: (binary: string) => Promise<boolean>;
  /** Navigateur intégré (processus principal d'Electron) ; absent : core seul, pas de navigateur. */
  browser?: BrowserBackend;
  /** Ne pas lancer le planificateur des agents (tests). */
  disableAgentScheduler?: boolean;
  /** Serveurs distants (cœur LOCAL de l'app seulement) ; absent : commandes `remote.*` refusées. */
  remote?: RemoteManager;
  /** Mode serveur distant (`lumio-core --server`) : désactive strictement les fonctionnalités locales comme Ollama. */
  serverMode?: boolean;
  /** Interface web (`--web`) : fichiers de l'interface + authentification du navigateur (voir `web.ts`). */
  web?: WebOptions;
  /** Service voix injectable (tests) ; défaut : LocalVoiceService (ou FakeVoiceService en mode fake). */
  voice?: VoiceServiceLike;
  /** Contrôle du PC injectable (tests) ; défaut : PowerShell, seulement dans l'app Windows locale. */
  pc?: PcBackend;
  /** Exécuteur de commande de vérification Kanban injectable (tests). */
  kanbanRunVerify?: (
    command: string,
    cwd: string,
    signal: AbortSignal,
  ) => Promise<VerifyCommandResult>;
  /** Exécuteur CLI (`git`, `gh`) Kanban injectable (tests). */
  kanbanExecTool?: (file: string, args: string[], cwd: string) => Promise<ExecToolResult>;
}

export interface CoreHandle {
  host: string;
  port: number;
  url: string;
  manager: SessionManager;
  secretStore: SecretStore;
  close(): Promise<void>;
}

/** Commandes qui trahissent une présence humaine sur ce client (et non une resynchronisation). */
const USER_ACTIONS =
  /^(session\.(create|send|interrupt|setModel|setMode|get)|permission\.respond|terminal\.write|voice\.transcribe|settings\.update|git\.(commit|push|stage)|kanban\.(create|move|startTask)|lumy\.(task|routine|approval|ask|inbox|stage|capture)\..+)$/;
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

function digest(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}

function tokenMatches(expected: string, given: string | null | undefined): boolean {
  if (!given) return false;
  return timingSafeEqual(digest(expected), digest(given));
}

function tokenOf(req: IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  return new URL(req.url ?? '/', 'http://localhost').searchParams.get('token');
}

/** Démarre le cœur : SQLite + SessionManager + serveur WebSocket authentifié. Aucune dépendance Electron. */
export async function startCore(options: CoreOptions): Promise<CoreHandle> {
  const host = options.host ?? '127.0.0.1';
  if (!LOOPBACK.has(host) && !options.allowNonLoopback) {
    throw new Error(`Hôte non local refusé : ${host} (127.0.0.1 par défaut)`);
  }
  if (options.token.length < 16) throw new Error('Jeton trop court (16 caractères minimum)');

  // Jeton du MCP navigateur : distinct de celui de l'interface, jamais journalisé ni affiché.
  const browserToken = randomBytes(32).toString('hex');
  // Secret des jetons du MCP des agents (un jeton par conversation d'agent, dérivé par HMAC).
  const agentsSecret = randomBytes(32).toString('hex');
  const browser = options.browser ?? new NoBrowser();
  const logger =
    options.logger ?? createLogger({ secrets: [options.token, browserToken, agentsSecret] });
  const secretStore = options.secretStore ?? new MemorySecretStore();
  const storage = openStorage(options.dataDir);
  const repo = new Repo(storage.db);
  repo.resetStaleStatuses();
  const artifactService = new ArtifactService(storage.db);
  const isFakeOnly = Boolean(options.adapters?.fake && !options.adapters?.claude);
  const codexHome = process.env['CODEX_HOME'] || join(options.homeDir ?? homedir(), '.codex');
  // Installation des fournisseurs (OpenCode, DeepSeek) et clés API : sur la machine de ce cœur (PC ou serveur distant).
  const providerSetup = new ProviderSetup({
    dataDir:
      options.dataDir === ':memory:' ? join(tmpdir(), 'lumio-providers-mem') : options.dataDir,
    secrets: secretStore,
    ...(options.providerFetch ? { fetchFn: options.providerFetch } : {}),
    onProgress: (progress) => {
      for (const ws of wss.clients) send(ws, { type: 'providers.setup', progress });
    },
    smokeTest: options.providerSmokeTest ?? (async () => true),
  });
  void providerSetup.ready();
  // Vérifier les CLI prend des dizaines de secondes : état persisté sur disque + rafraîchissement en arrière-plan.
  const providersCacheFile =
    options.dataDir !== ':memory:' && !isFakeOnly && !options.providersCheck
      ? join(options.dataDir, 'providers-cache.json')
      : undefined;
  let statusValue: { at: number; providers: ProviderStatus[]; live: boolean } | undefined;
  const modelsForProvider = (provider: Provider) =>
    statusValue?.providers.find((p) => p.provider === provider)?.models ??
    DEFAULT_MODELS_BY_PROVIDER[provider];
  let statusInflight: Promise<ProviderStatus[]> | undefined;
  let closed = false;
  if (providersCacheFile && existsSync(providersCacheFile)) {
    try {
      const rawCache = JSON.parse(readFileSync(providersCacheFile, 'utf8')) as {
        at?: unknown;
        providers?: unknown;
      };
      if (
        typeof rawCache.at === 'number' &&
        Array.isArray(rawCache.providers) &&
        rawCache.providers.length > 0
      ) {
        statusValue = {
          at: rawCache.at,
          providers: rawCache.providers as ProviderStatus[],
          live: false,
        };
      }
    } catch {
      /* cache disque illisible : ignoré */
    }
  }
  const filterProviders = (list: ProviderStatus[]): ProviderStatus[] =>
    options.serverMode ? list.filter((p) => p.provider !== 'ollama') : list;
  const saveProvidersCache = (at: number, providers: ProviderStatus[]): void => {
    if (!providersCacheFile) return;
    try {
      const tmp = `${providersCacheFile}.tmp`;
      writeFileSync(tmp, JSON.stringify({ at, providers }), { mode: 0o600 });
      renameSync(tmp, providersCacheFile);
    } catch {
      /* écriture best-effort */
    }
  };
  const refreshProviderStatuses = (): Promise<ProviderStatus[]> => {
    if (statusInflight) return statusInflight;
    const p = (async () => {
      await providerSetup.ready();
      const list = options.providersCheck
        ? await options.providersCheck()
        : await checkAllProviders({
            settings: settings.get(),
            includeOllama: !options.serverMode,
            opencodeBinary: providerSetup.binary(),
            hasOpencodeKey: providerSetup.hasKey('opencode'),
            opencodeEnv: providerSetup.envFor('opencode'),
            hasDeepseekKey: providerSetup.hasKey('deepseek'),
            deepseekEnv: providerSetup.envFor('deepseek'),
            ...(options.claudeCheck
              ? { claudeCheck: options.claudeCheck }
              : { claudeModels: () => listClaudeModels() }),
          });
      const at = Date.now();
      statusValue = { at, providers: list, live: true };
      saveProvidersCache(at, list);
      if (!closed) {
        const filtered = filterProviders(list);
        for (const ws of wss.clients) {
          if (pushRefreshClients.has(ws)) send(ws, { type: 'providers.updated', providers: filtered });
        }
      }
      return list;
    })().finally(() => {
      if (statusInflight === p) statusInflight = undefined;
    });
    statusInflight = p;
    return p;
  };
  const providerStatuses = (refresh = false): Promise<ProviderStatus[]> => {
    if (refresh) return refreshProviderStatuses();
    if (statusValue) {
      if (!statusValue.live || Date.now() - statusValue.at >= 600_000) {
        setImmediate(() => {
          if (!closed) void refreshProviderStatuses().catch(() => undefined);
        });
      }
      return Promise.resolve(statusValue.providers);
    }
    return refreshProviderStatuses();
  };
  const usage = new UsageService(
    storage.raw,
    options.dataDir === ':memory:' || isFakeOnly
      ? undefined
      : {
          codexSessionsDir: join(codexHome, 'sessions'),
          cacheFile: join(options.dataDir, 'quotas-cache.json'),
          probeClaude: () => probeClaudeQuotas(),
          probeAgy: () => probeAgyQuotas({ strict: true }),
          probeOpencode: async () => {
            await providerSetup.ready();
            return probeOpencodeQuotas({ apiKey: providerSetup.opencodeApiKey(), strict: true });
          },
        },
  );
  const search = new SearchService(storage.raw);
  const chatsDir =
    options.chatsDir ??
    (options.dataDir === ':memory:' ? undefined : join(options.dataDir, 'chats'));
  const worktreesDir =
    options.dataDir === ':memory:'
      ? join(tmpdir(), 'lumio-worktrees-mem')
      : join(options.dataDir, 'worktrees');
  // Le registre MCP a besoin des projets, et le gestionnaire de sessions du registre : on les relie ensuite.
  const settings = new SettingsService(repo);
  const skills = new SkillsService(options.dataDir, options.homeDir ?? homedir());
  const chatProjects = new ChatProjectService(storage.db);
  const media = new MediaStore(options.dataDir);
  const voice: VoiceServiceLike =
    options.voice ??
    (isFakeOnly ? new FakeVoiceService() : new LocalVoiceService(options.dataDir, logger, secretStore));
  const memory = new MemoryService(storage.raw);
  const embeddings = new LocalEmbeddingService(options.dataDir, logger, {
    enabled: settings.get().memoryLocalEmbeddings && !isFakeOnly,
  });
  memory.setEmbeddingProvider(embeddings);
  const formatMemoryItem = (i: MemoryItem): MemoryItemInfo => {
    const [kind, id] = i.scopeId.split(':', 2);
    const label = !id
      ? ''
      : kind === 'code'
        ? (repo.getProject(id)?.name ?? '')
        : kind === 'agent'
          ? (ref.agents?.list().find((a) => a.id === id)?.name ?? '')
          : (chatProjects.list().find((p) => p.id === id)?.name ?? '');
    return { ...i, scopeLabel: label };
  };
  /** Faits de toutes les portées, avec le nom lisible du projet ou de l'agent concerné. */
  const memoryItems = (includeArchived = false): MemoryItemInfo[] =>
    memory.listAll({ includeArchived }).map(formatMemoryItem);
  /** Résout la configuration mémoire effective d'une session (global, surcharge session, agent, workflow). */
  const memoryAccessOf = (
    session: SessionInfo,
  ): { enabled: boolean; readOnly: boolean; agentId?: string } => {
    if (ref.workflows?.isWorkflowSession(session.id)) return { enabled: false, readOnly: true };
    const lumyMode = ref.lumy?.memoryModeOf(session.id);
    if (lumyMode) {
      if (lumyMode === 'none') return { enabled: false, readOnly: true };
      return { enabled: true, readOnly: lumyMode === 'read' };
    }
    const ag = ref.agents?.ofSession(session.id);
    if (ag) {
      if (ag.memoryMode === 'none') return { enabled: false, readOnly: true, agentId: ag.id };
      return { enabled: true, readOnly: ag.memoryMode === 'read', agentId: ag.id };
    }
    const enabled = session.memoryEnabled ?? settings.get().memoryEnabled;
    return { enabled, readOnly: false };
  };
  const extractTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const extracting = new Set<string>();
  const runAutoExtract = async (sessionId: string, force = false): Promise<number> => {
    if (extracting.has(sessionId)) return 0;
    const sess = repo.getSession(sessionId);
    if (!sess) return 0;
    const access = memoryAccessOf(sess);
    if (!access.enabled || access.readOnly) return 0;
    if (!force && (!settings.get().memoryAutoExtract || isFakeOnly)) return 0;
    const adapter = adapters[sess.engine];
    const events = repo.replay(sessionId);
    const afterSeq = repo.getLastMemorySeq(sessionId);
    extracting.add(sessionId);
    try {
      const res = await extractMemoriesFromSession({
        adapter,
        cwd: sess.cwd,
        sessionId,
        scopeId: projectScopeId(sess),
        events,
        afterSeq,
        memory,
        force,
        onMemoryUpdated: (notice) => {
          manager.emitSyntheticEvent(sessionId, {
            type: 'memory.updated',
            action: notice.action,
            memoryId: notice.item.id,
            content: notice.item.content,
            category: notice.item.category,
            source: 'auto_extract',
            ...(notice.previousContent ? { previousContent: notice.previousContent } : {}),
          });
        },
      });
      if (res.lastSeq > afterSeq) repo.setLastMemorySeq(sessionId, res.lastSeq);
      return res.extracted;
    } catch (e) {
      logger.warn('extraction mémoire automatique ignorée', {
        error: e instanceof Error ? e.message : String(e),
      });
      return 0;
    } finally {
      extracting.delete(sessionId);
    }
  };
  const scheduleAutoExtract = (sessionId: string) => {
    if (!settings.get().memoryAutoExtract || isFakeOnly) return;
    const prev = extractTimers.get(sessionId);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      extractTimers.delete(sessionId);
      void runAutoExtract(sessionId, false);
    }, 20_000);
    t.unref?.();
    extractTimers.set(sessionId, t);
  };
  const ref: {
    mcp?: McpRegistry;
    agents?: AgentService;
    lumy?: LumyService;
    workflows?: WorkflowService;
    kanban?: KanbanService;
    kanbanSupervisor?: KanbanSupervisor;
    orchestrator?: OrchestratorService;
  } = {};
  // OpenCode et DeepSeek (même binaire) : serveurs gardés chauds entre les tours. LUMIO_OPENCODE_SERVER=0 pour désactiver.
  const opencodePool =
    process.env['LUMIO_OPENCODE_SERVER'] === '0' ? undefined : new OpenCodeServerPool();
  const rawAdapters: Partial<Record<Engine, AgentAdapter>> = options.adapters ?? {
    claude: new ClaudeAdapter(),
    codex: new CodexAdapter(),
    agy: new AgyAdapter(),
    opencode: new OpenCodeAdapter({
      engine: 'opencode',
      binary: () => providerSetup.binary(),
      extraEnv: () => providerSetup.envFor('opencode'),
      ...(opencodePool ? { pool: opencodePool } : {}),
    }),
    deepseek: new OpenCodeAdapter({
      engine: 'deepseek',
      binary: () => providerSetup.binary(),
      extraEnv: () => providerSetup.envFor('deepseek'),
      ...(opencodePool ? { pool: opencodePool } : {}),
    }),
    ...(options.serverMode
      ? {}
      : { ollama: new OllamaAdapter({ baseUrl: () => settings.get().ollamaUrl }) }),
  };
  const adapters: Partial<Record<Engine, AgentAdapter>> = options.serverMode
    ? (Object.fromEntries(Object.entries(rawAdapters).filter(([k]) => k !== 'ollama')) as Partial<
        Record<Engine, AgentAdapter>
      >)
    : rawAdapters;
  const manager: SessionManager = new SessionManager(repo, adapters, logger, {
    ...(chatsDir ? { chatsDir } : {}),
    mcp: { resolveSession: (session) => withBrowser(session, ref.mcp!.resolveSession(session)) },
    claude: (projectId) => settings.effective(projectId ? repo.getProject(projectId) : undefined),
    skills: {
      launch: () => skills.launch(settings.get().skillFilter),
      discover: (names) => skills.discover(names),
    },
    chatProjects: {
      exists: (id) => chatProjects.exists(id),
      contextOf: (id) => chatProjects.contextOf(id),
    },
    agents: { contextOf: (sessionId) => ref.agents?.contextOf(sessionId) },
    lumy: {
      contextOf: (sessionId) => ref.lumy?.contextOf(sessionId),
      isLumy: (sessionId) => ref.lumy?.isLumySession(sessionId) ?? false,
      isMainSession: (sessionId) => ref.lumy?.isMainSession(sessionId) ?? false,
      isFast: (sessionId) => ref.lumy?.isFastSession(sessionId) ?? false,
    },
    orchestrator: {
      contextOf: (session) => ref.orchestrator?.contextOf(session),
      onInterrupt: (sessionId) =>
        ref.orchestrator?.stopAllForSession(sessionId) ?? Promise.resolve(),
    },
    memory: {
      contextOf: (session, prompt) => {
        const access = memoryAccessOf(session);
        if (!access.enabled) return undefined;
        return memory.contextOf(session, prompt, {
          budgetChars: settings.get().memoryContextBudgetChars,
          agentId: access.agentId,
          readOnly: access.readOnly,
        });
      },
      prepareContext: async (session, prompt) => {
        const access = memoryAccessOf(session);
        if (!access.enabled) return undefined;
        const built = await memory.contextOfAsync(session, prompt, {
          budgetChars: settings.get().memoryContextBudgetChars,
          agentId: access.agentId,
          readOnly: access.readOnly,
        });
        return built.block;
      },
      onCompact: (session) => {
        void runAutoExtract(session.id, false);
      },
    },
    media,
    autoCompactRatio: () => settings.get().autoCompactRatio,
    voiceConcisePrompt: () => settings.get().voiceConcisePrompt,
    deltaCoalesceMs: isFakeOnly || process.env['VITEST'] ? 0 : 40,
    idleCloseMs: isFakeOnly || process.env['VITEST'] ? 0 : 5 * 60_000,
    onTurnCompleted: (finished, reason) => {
      scheduleAutoExtract(finished.id);
      // Un message en attente prolonge le travail : ni vérification Kanban ni fusion avant la fin de la file.
      if (queue.handleTurnCompleted(finished, reason)) return;
      afterTurn(finished, reason);
    },
  });
  /** Suite d'un tour quand la session n'a plus rien en attente. */
  const afterTurn = (finished: SessionInfo, reason: string): void => {
    if (ref.kanban?.handleTurnCompleted(finished, reason)) {
      return;
    }
    if (
      finished.kind !== 'code' ||
      !finished.projectId ||
      !finished.worktreePath ||
      finished.worktreeMergedAt
    ) {
      return;
    }
    const projectId = finished.projectId;
    void (async () => {
      const wtSessions = repo.listActiveWorktreeSessions(projectId);
      if (wtSessions.length === 0) return;
      // Si au moins un autre agent worktree travaille encore (ou attend une permission), on attend le dernier.
      if (wtSessions.some((s) => s.status === 'working' || s.status === 'waiting')) return;
      const prompt = await buildWorktreePrompt(projectId);
      if (prompt.branches.some((b) => b.aheadCount > 0 || b.dirtyCount > 0)) {
        for (const ws of wss.clients) {
          send(ws, { type: 'worktree.mergePrompt', prompt });
        }
      }
    })().catch((e: unknown) => {
      logger.warn('vérification merge worktree ignorée', {
        error: e instanceof Error ? e.message : String(e),
      });
    });
  };
  const queue: MessageQueue = new MessageQueue({
    manager,
    media,
    logger,
    deliver: (sessionId, m) =>
      sendUserMessage({
        sessionId,
        text: m.text,
        attachments: m.attachments,
        media: m.media.map((x) => x.id),
      }),
    onDrained: (session) => afterTurn(session, 'completed'),
  });
  /** Le contexte d'un projet du Chat a changé : ses conversations au repos repartent avec le nouveau. */
  const refreshChatProject = (id: string) =>
    Promise.all(chatProjects.sessionIdsOf(id).map((sid) => manager.refreshContext(sid)));

  // Adresse du MCP navigateur, connue une fois le port ouvert.
  const bound: {
    url?: string;
    agentsUrl?: string;
    lumyUrl?: string;
    workflowsUrl?: string;
    memoryUrl?: string;
    orchestratorUrl?: string;
    artifactsUrl?: string;
  } = {};
  /**
   * Ajoute le navigateur intégré (MCP `lumio_browser`, HTTP local + jeton) aux serveurs d'une session de code, si
   * le navigateur existe (Electron) et que le réglage « Navigateur pour l'agent » est actif. Un serveur du registre
   * portant le même nom garde la priorité.
   */
  async function withBrowser(session: SessionInfo, base: Promise<McpLaunch>): Promise<McpLaunch> {
    const launch = await base;
    const finish = (out: McpLaunch): McpLaunch => {
      for (const secret of providerSetup.secretValues()) {
        if (!out.secretValues.includes(secret)) out.secretValues.push(secret);
      }
      return out;
    };
    const agent = ref.agents?.mcpOf(session.id);
    const lumyAccess = ref.lumy?.mcpOf(session.id);
    /** Ajoute le MCP des artéfacts si les outils de la session sont actifs (jamais depuis une étape de workflow). */
    const addArtifacts = (): void => {
      if (!bound.artifactsUrl || launch.servers[ARTIFACTS_MCP_NAME]) return;
      if (ref.workflows?.isWorkflowSession(session.id)) return;
      const token = agentToken(agentsSecret, session.id);
      launch.servers[ARTIFACTS_MCP_NAME] = {
        type: 'http',
        url: bound.artifactsUrl,
        headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
      };
      launch.statuses.push({ name: ARTIFACTS_MCP_NAME, status: 'pending' });
      launch.secretValues.push(token);
    };
    if (lumyAccess) {
      // Lumy (mode J.A.R.V.I.S.) : accès complet à tous les outils de Lumio.
      if (!lumyAccess.mcp) {
        launch.servers = {};
        launch.statuses = [];
        launch.secretValues = [];
      }
      const token = agentToken(agentsSecret, session.id);
      if (bound.lumyUrl) {
        launch.servers[LUMY_MCP_NAME] = {
          type: 'http',
          url: bound.lumyUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: LUMY_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      if (lumyAccess.memoryMode !== 'none' && bound.memoryUrl && !launch.servers[MEMORY_MCP_NAME]) {
        launch.servers[MEMORY_MCP_NAME] = {
          type: 'http',
          url: bound.memoryUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: MEMORY_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      if (lumyAccess.mcp && bound.agentsUrl && !launch.servers[AGENTS_MCP_NAME]) {
        launch.servers[AGENTS_MCP_NAME] = {
          type: 'http',
          url: bound.agentsUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: AGENTS_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      if (lumyAccess.mcp && bound.workflowsUrl && !launch.servers[WORKFLOWS_MCP_NAME]) {
        launch.servers[WORKFLOWS_MCP_NAME] = {
          type: 'http',
          url: bound.workflowsUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: WORKFLOWS_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      if (
        lumyAccess.mcp &&
        bound.orchestratorUrl &&
        ref.orchestrator?.getConfig().workers.length &&
        !launch.servers[ORCHESTRATOR_MCP_NAME]
      ) {
        launch.servers[ORCHESTRATOR_MCP_NAME] = {
          type: 'http',
          url: bound.orchestratorUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: ORCHESTRATOR_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      if (lumyAccess.mcp) addArtifacts();
      if (!lumyAccess.mcp) return finish(launch);
      if (browser.available && bound.url && !launch.servers[BROWSER_MCP_NAME]) {
        launch.servers[BROWSER_MCP_NAME] = {
          type: 'http',
          url: bound.url,
          headers: { Authorization: `Bearer ${browserToken}` },
        };
        launch.statuses.push({ name: BROWSER_MCP_NAME, status: 'pending' });
        launch.secretValues.push(browserToken);
      }
      return finish(launch);
    } else if (agent) {
      // Agent : MCP globaux selon son réglage (indépendant de « Outils dans le Chat »), et le MCP des agents.
      if (!agent.mcp) {
        launch.servers = {};
        launch.statuses = [];
        launch.secretValues = [];
      }
      if (agent.talk && bound.agentsUrl) {
        const token = agentToken(agentsSecret, session.id);
        launch.servers[AGENTS_MCP_NAME] = {
          type: 'http',
          url: bound.agentsUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: AGENTS_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      if (agent.memoryMode !== 'none' && bound.memoryUrl && !launch.servers[MEMORY_MCP_NAME]) {
        const token = agentToken(agentsSecret, session.id);
        launch.servers[MEMORY_MCP_NAME] = {
          type: 'http',
          url: bound.memoryUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: MEMORY_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      if (agent.mcp) addArtifacts();
      if (!agent.mcp) return finish(launch);
    } else {
      const s = settings.get();
      // Surcharge par session : `toolsEnabled` (MCP) et `browserEnabled` (navigateur), sinon défaut global.
      const toolsOn = session.toolsEnabled ?? (session.kind === 'chat' ? s.chatTools : true);
      if (!toolsOn) {
        launch.servers = {};
        launch.statuses = [];
        launch.secretValues = [];
      }
      if (toolsOn) addArtifacts();
      // Chat classique : accès au MCP `lumio_agents` (lecture et modification des agents créés) si des agents existent.
      if (
        toolsOn &&
        session.kind === 'chat' &&
        bound.agentsUrl &&
        ref.agents?.list().length &&
        !launch.servers[AGENTS_MCP_NAME]
      ) {
        const token = agentToken(agentsSecret, session.id);
        launch.servers[AGENTS_MCP_NAME] = {
          type: 'http',
          url: bound.agentsUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: AGENTS_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      // Chat et Code : l'IA peut créer et gérer des workflows (jamais depuis une étape de workflow : pas de récursion).
      if (
        toolsOn &&
        bound.workflowsUrl &&
        !ref.workflows?.isWorkflowSession(session.id) &&
        !launch.servers[WORKFLOWS_MCP_NAME]
      ) {
        const token = agentToken(agentsSecret, session.id);
        launch.servers[WORKFLOWS_MCP_NAME] = {
          type: 'http',
          url: bound.workflowsUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: WORKFLOWS_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      // Mémoire persistante : découplée de `chatTools` — toujours disponible si la mémoire est active sur la session.
      const sessionMemOn = session.memoryEnabled ?? s.memoryEnabled;
      if (
        sessionMemOn &&
        bound.memoryUrl &&
        !ref.workflows?.isWorkflowSession(session.id) &&
        !launch.servers[MEMORY_MCP_NAME]
      ) {
        const token = agentToken(agentsSecret, session.id);
        launch.servers[MEMORY_MCP_NAME] = {
          type: 'http',
          url: bound.memoryUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: MEMORY_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      // Mode Orchestrateur (sessions Code) : découplé de `toolsEnabled`, toujours injecté quand activé sur la session.
      if (
        session.kind === 'code' &&
        session.orchestratorEnabled &&
        bound.orchestratorUrl &&
        !ref.workflows?.isWorkflowSession(session.id) &&
        !launch.servers[ORCHESTRATOR_MCP_NAME]
      ) {
        const token = agentToken(agentsSecret, session.id);
        launch.servers[ORCHESTRATOR_MCP_NAME] = {
          type: 'http',
          url: bound.orchestratorUrl,
          headers: { Authorization: `Bearer ${token}`, [AGENTS_SESSION_HEADER]: session.id },
        };
        launch.statuses.push({ name: ORCHESTRATOR_MCP_NAME, status: 'pending' });
        launch.secretValues.push(token);
      }
      const browserOn =
        session.browserEnabled ??
        (session.kind === 'chat' ? s.chatTools && s.browserForAgent : s.browserForAgent);
      if (!browserOn || !browser.available || !bound.url || launch.servers[BROWSER_MCP_NAME]) {
        return finish(launch);
      }
      launch.servers[BROWSER_MCP_NAME] = {
        type: 'http',
        url: bound.url,
        headers: { Authorization: `Bearer ${browserToken}` },
      };
      launch.statuses.push({ name: BROWSER_MCP_NAME, status: 'pending' });
      launch.secretValues.push(browserToken);
      return finish(launch);
    }
    if (!browser.available || !bound.url || !settings.get().browserForAgent) return finish(launch);
    if (launch.servers[BROWSER_MCP_NAME]) return finish(launch);
    launch.servers[BROWSER_MCP_NAME] = {
      type: 'http',
      url: bound.url,
      headers: { Authorization: `Bearer ${browserToken}` },
    };
    launch.statuses.push({ name: BROWSER_MCP_NAME, status: 'pending' });
    launch.secretValues.push(browserToken);
    return finish(launch);
  }

  const projects = new ProjectService(repo, manager, settings);
  const mcp = new McpRegistry(repo, secretStore, projects, logger, {
    ...(options.homeDir ? { homeDir: options.homeDir } : {}),
    ...(options.mcpTestTimeoutMs ? { testTimeoutMs: options.mcpTestTimeoutMs } : {}),
  });
  ref.mcp = mcp;
  const gitOf = (projectId: string) => new ProjectGit(projects.pathOf(projectId));
  const wtGitOf = (projectId: string) => new WorktreeGit(projects.pathOf(projectId));

  async function buildWorktreePrompt(projectId: string) {
    const project = repo.getProject(projectId);
    if (!project) throw new ProtocolError('unknown_project', `Projet inconnu : ${projectId}`);
    const wtSessions = repo.listActiveWorktreeSessions(projectId);
    const git = wtGitOf(projectId);
    const targetBranch =
      wtSessions[0]?.worktreeBaseBranch ??
      (wtSessions.length > 0
        ? await git.defaultBaseBranch()
        : (detectGit(project.path).branch ?? 'main'));
    const branches = await Promise.all(
      wtSessions.map(async (s) => {
        const branch = s.worktreeBranch!;
        const baseBranch = s.worktreeBaseBranch ?? targetBranch;
        const worktreePath = s.worktreePath!;
        const { aheadCount, dirtyCount } = await git.worktreeBranchInfo(
          worktreePath,
          branch,
          baseBranch,
        );
        return {
          sessionId: s.id,
          sessionTitle: s.title,
          branch,
          baseBranch,
          worktreePath,
          aheadCount,
          dirtyCount,
          status: s.status,
        };
      }),
    );
    return {
      projectId,
      projectName: project.name,
      targetBranch,
      branches,
    };
  }
  const push = new PushService(storage.db, {
    logger,
    vapid: () => (options.dataDir === ':memory:' ? null : loadVapidKeys(options.dataDir)),
    preferences: () => settings.get().notifications,
  });
  const agents = new AgentService(storage.db, manager, {
    engineFor: (provider) => (adapters[provider] ? provider : 'fake'),
    logger,
    onCronError: (agent, error) =>
      push.notify({
        type: 'cron_error',
        title: `Cron en échec — « ${agent.name} »`,
        body: error,
        url: '#/agents',
        dedupKey: `cron_error:agent:${agent.id}`,
      }),
  });
  ref.agents = agents;
  const artifactPreviews = new ArtifactStore();
  const lumyLive = new LumyLive({
    sessions: () => manager.list(),
    projects: () => repo.listProjects(),
    kanbanTasks: (projectId) => repo.listKanbanTasks(projectId),
    usage: (days) =>
      usage.summary({ days, utcOffsetMinutes: new Date().getTimezoneOffset() }),
    limits: () => usage.limits(),
  });
  // Sur un serveur ou en interface web, « le PC » ne serait pas celui de l'utilisateur.
  const pc =
    options.serverMode || options.web
      ? undefined
      : (options.pc ??
        (process.platform === 'win32' && !isFakeOnly ? new PowerShellPc({ logger }) : undefined));
  const activePc = () => (settings.get().lumyPcControl ? pc : undefined);
  const lumy = new LumyService(storage.db, manager, {
    engineFor: (provider) => (adapters[provider] ? provider : 'fake'),
    logger,
    onNotify: (ev) => push.notify(ev),
    onAction: (action) => {
      const open = [...wss.clients].filter((ws) => ws.readyState === ws.OPEN);
      if (action.type === 'speak' || action.type === 'capture.request') {
        // Un seul appareil parle ou montre son écran : le dernier utilisé, jamais PC et téléphone à la fois.
        const last = open.sort((a, b) => (lastUsed.get(b) ?? 0) - (lastUsed.get(a) ?? 0))[0];
        if (last) send(last, { type: 'lumy.action', action });
        return last !== undefined;
      }
      for (const ws of open) send(ws, { type: 'lumy.action', action });
      return open.length > 0;
    },
    live: () => lumyLive,
    modelsFor: modelsForProvider,
    pcControl: () => activePc() !== undefined,
    watched: () => wss.clients.size > 0,
    presence: () => settings.get().lumyPresence,
    ci: {
      tasks: () => repo.listProjects().flatMap((p) => repo.listKanbanTasks(p.id)),
      check: (taskId) => kanban.checkCi(taskId),
      fix: (taskId) => kanban.fixCi(taskId),
    },
    resumeSession: async (sid) => {
      const text = 'Le tour précédent s’est arrêté sur une erreur. Reprends là où tu en étais.';
      await Promise.all([manager.prepareMcp(sid), manager.prepareMemory(sid, text)]);
      manager.send(sid, text);
    },
    putStagePreview: (html) => artifactPreviews.put(html),
    saveArtifact: (input) => artifactService.create(input),
  });
  ref.lumy = lumy;
  const warmLumyMain = () => {
    if (isFakeOnly || process.env['VITEST']) return;
    const p = lumy.getProfile();
    if (p.fastMode && p.mainSessionId) void manager.warm(p.mainSessionId);
  };
  const agentsMcp = createAgentsMcpHandler({
    agents,
    secret: agentsSecret,
    logger,
    isLumySession: (sid) => lumy.isLumySession(sid),
    isChatSession: (sid) => repo.getSession(sid)?.kind === 'chat' && !agents.ofSession(sid),
  });

  const workflows = new WorkflowService(storage.db, manager, agents, {
    engineFor: (provider) => (adapters[provider] ? provider : 'fake'),
    logger,
    onCronError: (workflow, error) =>
      push.notify({
        type: 'cron_error',
        title: `Cron en échec — « ${workflow.name} »`,
        body: error,
        url: '#/workflows',
        dedupKey: `cron_error:workflow:${workflow.id}`,
      }),
  });
  ref.workflows = workflows;
  const workflowsMcp = createWorkflowsMcpHandler({
    workflows,
    secret: agentsSecret,
    logger,
    isEligibleSession: (sid) =>
      !!repo.getSession(sid) && !agents.ofSession(sid) && !workflows.isWorkflowSession(sid),
  });

  const memoryMcp = createMemoryMcpHandler({
    memory,
    secret: agentsSecret,
    logger,
    contextOf: (sid): MemoryMcpSessionContext | null => {
      const sess = repo.getSession(sid);
      if (!sess) return null;
      const access = memoryAccessOf(sess);
      if (!access.enabled) return null;
      return {
        sessionId: sid,
        scopeId: projectScopeId(sess),
        ...(access.agentId ? { agentScopeId: agentScopeId(access.agentId) } : {}),
        readOnly: access.readOnly,
      };
    },
    onEvent: (ev) => {
      manager.emitSyntheticEvent(ev.sessionId, {
        type: 'memory.updated',
        action: ev.action,
        memoryId: ev.item.id,
        content: ev.item.content,
        category: ev.item.category,
        source: 'mcp',
        ...(ev.previousContent ? { previousContent: ev.previousContent } : {}),
      });
    },
  });

  const relayAvailable = (provider: Provider): boolean => {
    if (!adapters[provider] || settings.get().enabledProviders[provider] === false) return false;
    // État inconnu (pas encore sondé) : on tente ; installé mais déconnecté : le relais échouerait à coup sûr.
    const state = statusValue?.providers.find((p) => p.provider === provider)?.state;
    return state === undefined || state === 'ok';
  };
  const relayModel = (provider: Provider): string | undefined => {
    const s = settings.get();
    if (provider === s.defaultCodeProvider && s.defaultCodeModel) return s.defaultCodeModel;
    return modelsForProvider(provider)[0]?.id;
  };
  const kanban = new KanbanService(repo, manager, {
    worktreesDir,
    engineFor: (provider) => (adapters[provider] ? provider : 'fake'),
    adapterFor: (engine) => adapters[engine] ?? adapters.claude ?? adapters.fake,
    settings,
    projects,
    notify: (event) => push.notify(event),
    logger,
    relayAvailable,
    relayAllowed: (provider) => ref.kanbanSupervisor?.allows(provider) ?? true,
    supervised: () => settings.get().lumyKanban.enabled,
    pickReviewer: (task) => ref.kanbanSupervisor?.pickReviewer(task) ?? null,
    relayModel,
    quotaResetAt: (provider) =>
      latestReset(
        usage.limits().filter((l) => l.provider === provider),
        Date.now(),
      ),
    ...(options.kanbanRunVerify ? { runVerify: options.kanbanRunVerify } : {}),
    ...(options.kanbanExecTool ? { execTool: options.kanbanExecTool } : {}),
  });
  ref.kanban = kanban;
  const kanbanSupervisor = new KanbanSupervisor(repo, kanban, {
    settings,
    limits: () => usage.limits(),
    models: modelsForProvider,
    available: relayAvailable,
    engineFor: (provider) => (adapters[provider] ? provider : 'fake'),
    adapterFor: (engine) => adapters[engine] ?? adapters.fake,
    providerLabel,
    refreshLimits: () => void refreshQuotas(),
    notify: (event) => push.notify(event),
    approve: (sid, requestId) => manager.respondPermission(sid, requestId, 'allow'),
    decline: (sid, requestId, message) =>
      manager.respondPermission(sid, requestId, 'deny', message),
    logger,
  });
  ref.kanbanSupervisor = kanbanSupervisor;

  const orchestrator = new OrchestratorService(repo, {
    engineFor: (provider) => (adapters[provider] ? provider : 'fake'),
    adapterFor: (engine) => adapters[engine] ?? adapters.fake,
    settings,
    ...(options.serverMode ? { serverMode: true } : {}),
    logger,
  });
  ref.orchestrator = orchestrator;
  const orchestratorMcp = createOrchestratorMcpHandler({
    orchestrator,
    secret: agentsSecret,
    logger,
    isEligibleSession: (sid) => {
      if (lumy.isLumySession(sid)) return true;
      const s = repo.getSession(sid);
      return Boolean(s && s.kind === 'code' && s.orchestratorEnabled);
    },
  });

  const workflowWebhook = createWorkflowWebhookHandler({ workflows, logger });
  const kanbanWebhook = createKanbanWebhookHandler({ kanban, logger });
  const browserMcp = createBrowserMcpHandler({ backend: browser, token: browserToken, logger });
  const artifactPage = createArtifactHandler(artifactPreviews);
  const sharedArtifactPage = createSharedArtifactHandler(artifactService);
  const artifactsMcp = createArtifactsMcpHandler({
    artifacts: artifactService,
    secret: agentsSecret,
    logger,
    isEligibleSession: (sid) => Boolean(repo.getSession(sid)),
    onEvent: (ev) => {
      manager.emitSyntheticEvent(ev.sessionId, {
        type: 'artifact.updated',
        action: ev.action,
        artifact: ev.artifact,
      });
    },
  });
  const mediaPage = createMediaHandler(media);
  const web = options.web
    ? createWebHandler({ ...options.web, dataDir: options.dataDir, logger })
    : undefined;
  const authorized = (req: IncomingMessage): boolean =>
    tokenMatches(options.token, tokenOf(req)) || (web?.authenticated(req) ?? false);
  const pushHttp = createPushHttpHandler({ push, logger, authorized });
  const widgetPage = createWidgetHandler({ workflows, agents, push, authorized });
  const lumyMcpHandler = createLumyMcpHandler(lumy, agentsSecret, logger, {
    projects,
    gitOf,
    kanban,
    kanbanSupervisor,
    terminals: () => terminals,
    manager,
    search,
    chatProjects,
    skills,
    mcp,
    settings,
    usage,
    pc: activePc,
    cpuPercent: () => lumyLive.cpuPercent(),
    providerStatuses,
    ...(options.remote ? { remote: options.remote } : {}),
    startCodeSession: async (input) => {
      const prefs = settings.get();
      const provider = input.provider ?? prefs.defaultCodeProvider ?? 'claude';
      const model =
        input.model ??
        (provider === prefs.defaultCodeProvider && prefs.defaultCodeModel
          ? prefs.defaultCodeModel
          : undefined);
      const effort = input.effort ?? prefs.defaultCodeEffort ?? undefined;
      let worktree: { worktreePath: string; branch: string; baseBranch: string } | undefined;
      if (input.useWorktree) {
        const shortId = randomUUID().slice(0, 8);
        const branchName = `lumio/${shortId}`;
        const wtPath = join(worktreesDir, input.projectId, shortId);
        worktree = await wtGitOf(input.projectId).createWorktree(wtPath, branchName);
      }
      return manager.create({
        kind: 'code',
        provider,
        engine: adapters[provider] ? provider : adapters.fake ? 'fake' : provider,
        projectId: input.projectId,
        ...(input.title ? { title: input.title } : {}),
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        ...(worktree ? { worktree } : {}),
        permissionMode: input.permissionMode ?? prefs.defaultPermissionMode,
      });
    },
  });
  const lumyMcp = (req: IncomingMessage, res: ServerResponse): boolean => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== LUMY_MCP_PATH) return false;
    void lumyMcpHandler(req, res);
    return true;
  };
  const http = createServer((req, res) => {
    if (
      browserMcp(req, res) ||
      agentsMcp(req, res) ||
      lumyMcp(req, res) ||
      workflowsMcp(req, res) ||
      workflowWebhook(req, res) ||
      kanbanWebhook(req, res) ||
      memoryMcp(req, res) ||
      orchestratorMcp(req, res) ||
      artifactsMcp(req, res) ||
      sharedArtifactPage(req, res) ||
      artifactPage(req, res) ||
      mediaPage(req, res) ||
      pushHttp(req, res) ||
      widgetPage(req, res)
    )
      return;
    if (web?.handle(req, res)) return;
    res.writeHead(426, { 'content-type': 'text/plain' });
    res.end('WebSocket requis');
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 24 * 1024 * 1024 });
  /** Clients ayant annoncé le support des mises à jour poussées (`providers.updated`, `usage.limitsUpdated`). */
  const pushRefreshClients = new WeakSet<WebSocket>();
  /** Clients qui savent appliquer `lumy.delta` (les autres reçoivent l'instantané complet). */
  const lumyDeltaClients = new WeakSet<WebSocket>();
  /** Dernière action de l'utilisateur par client. */
  const lastUsed = new WeakMap<WebSocket, number>();

  http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!tokenMatches(options.token, tokenOf(req)) && !web?.authorizeUpgrade(req)) {
      logger.warn('connexion refusée : jeton absent ou invalide');
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }
    const caps = new URL(req.url ?? '/', 'http://localhost').searchParams.get('caps') ?? '';
    const supportsPushRefresh = caps.split(',').includes('push-refresh');
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (supportsPushRefresh) pushRefreshClients.add(ws);
      wss.emit('connection', ws);
    });
  });

  const strictWire = Boolean(process.env['VITEST'] || process.env['LUMIO_STRICT_WIRE']);
  const send = (ws: WebSocket, message: ServerMessage): void => {
    if (ws.readyState !== ws.OPEN) return;
    try {
      ws.send(strictWire ? encodeServerMessage(message) : JSON.stringify(message));
    } catch (e) {
      // Sortie invalide = bug du cœur : on le signale au client plutôt que de l'ignorer.
      logger.error('message serveur invalide', {
        error: e instanceof Error ? e.message : String(e),
        ...(e instanceof ProtocolError && e.details !== undefined ? { details: e.details } : {}),
      });
      const err = new ProtocolError('internal_error', 'Message serveur invalide');
      ws.send(JSON.stringify({ type: 'error', error: err.toWire() }));
    }
  };

  /** Envoi d'un message de l'utilisateur (direct ou depuis la file) : préparation, checkpoint, modèle de Lumy, envoi. */
  const sendUserMessage = async (m: {
    sessionId: string;
    text: string;
    attachments?: string[] | undefined;
    media?: string[] | undefined;
    voiceMode?: boolean | undefined;
  }): Promise<void> => {
    await Promise.all([
      manager.prepareMcp(m.sessionId),
      manager.prepareMemory(m.sessionId, m.text),
    ]);
    const sess = repo.getSession(m.sessionId);
    if (
      sess &&
      sess.kind === 'code' &&
      existsSync(sess.cwd) &&
      !lumy.isLumySession(m.sessionId)
    ) {
      const seqBefore = repo.getLastEventSeq(m.sessionId);
      const snap = await new WorktreeGit(sess.cwd)
        .createSnapshot(m.text.slice(0, 60))
        .catch(() => null);
      if (snap) {
        repo.insertCheckpoint({
          id: randomUUID(),
          sessionId: m.sessionId,
          projectId: sess.projectId,
          eventSeq: seqBefore,
          gitRef: snap,
          label: m.text.trim().slice(0, 60) || 'Tour',
          createdAt: Date.now(),
        });
        const checkpoints = repo.listCheckpoints(m.sessionId);
        for (const ws of wss.clients) {
          send(ws, { type: 'checkpoint.updated', sessionId: m.sessionId, checkpoints });
        }
      }
    }
    let sendOpts: { voiceMode?: boolean; adapterOpts?: AdapterSendOptions } | undefined =
      m.voiceMode ? { voiceMode: true } : undefined;
    if (sess && lumy.isMainSession(m.sessionId)) {
      const profile = lumy.getProfile();
      if (profile.fastMode) {
        const tier = classifyLumyTurn(m.text, {
          hasMedia: Boolean(m.media?.length),
          hasAttachments: Boolean(m.attachments?.length),
          voiceMode: Boolean(m.voiceMode),
        });
        const isSimple = tier !== 'complex';
        const available = modelsForProvider(sess.provider);
        const fastModel = pickFastModel(sess.provider, available, profile.fastModel);
        const targetModel = isSimple && fastModel ? fastModel : profile.model;
        const targetFast = isSimple && (!profile.effort || profile.effort === 'low');
        await manager.applyTurnOverrides(
          m.sessionId,
          { fast: targetFast, ...(fastModel ? { model: targetModel } : {}) },
          m.text,
        );
        const adapterOpts: AdapterSendOptions = {
          mcpScope:
            tier === 'simple_chat'
              ? 'none'
              : tier === 'simple_action'
                ? 'lumy_only'
                : 'all',
          fastVariant:
            targetFast &&
            modelSupportsEffort(sess.provider, targetModel ?? fastModel, 'low', available)
              ? 'low'
              : null,
        };
        sendOpts = { ...(m.voiceMode ? { voiceMode: true } : {}), adapterOpts };
      }
    }
    manager.send(m.sessionId, m.text, m.attachments, m.media, sendOpts);
  };

  const unsubscribeSessions = manager.subscribeSessions((change) => {
    for (const ws of wss.clients) {
      send(
        ws,
        change.type === 'updated'
          ? { type: 'session.updated', session: change.session }
          : { type: 'session.removed', sessionId: change.sessionId },
      );
    }
  });
  const unsubscribeProjects = projects.subscribe((change) => {
    for (const ws of wss.clients) {
      send(
        ws,
        change.type === 'updated'
          ? { type: 'project.updated', project: change.project }
          : { type: 'project.removed', projectId: change.projectId },
      );
    }
  });
  let lastLumy: LumySnapshot | null = null;
  const unsubscribeLumy = lumy.subscribe((snapshot) => {
    // Seuls les éléments changés sont diffusés : l'état complet dépasse vite 1 Mo.
    const delta = diffLumySnapshot(lastLumy, snapshot);
    lastLumy = snapshot;
    for (const ws of wss.clients)
      send(
        ws,
        lumyDeltaClients.has(ws)
          ? { type: 'lumy.delta', delta }
          : { type: 'lumy.updated', snapshot },
      );
  });
  const unsubscribeAgents = agents.subscribe((change) => {
    for (const ws of wss.clients)
      send(
        ws,
        change.type === 'updated'
          ? { type: 'agent.updated', agent: change.agent }
          : { type: 'agent.removed', agentId: change.agentId },
      );
  });
  const unsubscribeWorkflows = workflows.subscribe((change) => {
    for (const ws of wss.clients)
      send(
        ws,
        change.type === 'updated'
          ? { type: 'workflow.updated', workflow: change.workflow }
          : change.type === 'removed'
            ? { type: 'workflow.removed', workflowId: change.workflowId }
            : { type: 'workflow.run.updated', run: change.run },
      );
  });
  const unsubscribeArtifacts = artifactService.subscribe((change) => {
    for (const ws of wss.clients)
      send(
        ws,
        change.type === 'updated'
          ? { type: 'artifact.updated', artifact: change.artifact }
          : { type: 'artifact.removed', artifactId: change.artifactId },
      );
  });
  const unsubscribeKanban = kanban.subscribe((change) => {
    for (const ws of wss.clients) {
      send(ws, {
        type: 'kanban.updated',
        projectId: change.projectId,
        tasks: change.tasks,
        queue: change.queue,
      });
    }
  });
  const unsubscribeSupervisor = kanbanSupervisor.subscribe((supervisor) => {
    for (const ws of wss.clients) send(ws, { type: 'kanban.supervisor', supervisor });
  });
  const unsubscribeOrchestrator = orchestrator.subscribe((state) => {
    for (const ws of wss.clients) {
      send(ws, { type: 'orchestrator.updated', state });
    }
  });
  const unsubscribeChatProjects = chatProjects.subscribe((change) => {
    for (const ws of wss.clients)
      send(
        ws,
        change.type === 'updated'
          ? { type: 'chatProject.updated', project: change.project }
          : { type: 'chatProject.removed', chatProjectId: change.chatProjectId },
      );
  });
  const workflowNameOf = (id: string): string => {
    try {
      return workflows.get(id).name;
    } catch {
      return id;
    }
  };
  const unsubscribeNotifications = push.subscribe((notification) => {
    for (const ws of wss.clients) send(ws, { type: 'notification', notification });
  });
  const unsubscribeRunNotifications = workflows.subscribe((change) => {
    if (change.type !== 'run') return;
    const run = change.run;
    const name = workflowNameOf(run.workflowId);
    if (run.status === 'waiting_approval') {
      const prompt = run.waiting?.prompt ?? 'Une étape attend ta validation';
      const content = run.waiting?.content.trim() ?? '';
      const full = [prompt, content].filter(Boolean).join('\n');
      push.notify({
        type: 'approval_pending',
        title: `Validation en attente — « ${name} »`,
        body: full.length <= 200 ? full : prompt,
        url: '#/workflows',
        dedupKey: `approval_pending:${run.id}:${run.waiting?.stepId ?? ''}:${run.waiting?.expiresAt ?? ''}`,
        action: {
          // Contenu trop long pour la notification : on n'approuve pas ce qu'on n'a pas lu.
          canApprove: Boolean(run.waiting) && full.length <= 200,
          decide: (d) => {
            // La décision vaut pour l'étape affichée, pas pour une validation suivante du même run.
            const now = workflows.pendingRuns().find((r) => r.id === run.id)?.waiting;
            if (
              !now ||
              now.stepId !== run.waiting?.stepId ||
              now.expiresAt !== run.waiting.expiresAt ||
              now.expiresAt <= Date.now()
            )
              throw new ProtocolError('unknown_request', 'Cette validation n’est plus en attente');
            const { done } = workflows.resolveApproval(run.id, { action: d });
            done.catch(() => undefined);
          },
        },
      });
      return;
    }
    if (run.status === 'running' || run.endedAt === null) return;
    const ok = run.status === 'success';
    const output = run.results.filter((r) => !r.parentId).at(-1)?.output ?? '';
    push.notify({
      type: 'run_finished',
      title: ok ? `« ${name} » terminé` : `« ${name} » en échec`,
      body: ok
        ? output.replace(/\s+/g, ' ').trim().slice(0, 200) || 'Exécution réussie'
        : (run.error ?? 'Exécution en échec'),
      url: '#/workflows',
      dedupKey: `run_finished:${run.workflowId}:${run.status}`,
    });
  });
  const unsubscribeVoiceProgress = voice.subscribeProgress((progress) => {
    for (const ws of wss.clients) send(ws, { type: 'voice.downloadProgress', progress });
  });
  const unsubscribeSettings = settings.subscribe((next) => {
    for (const ws of wss.clients) send(ws, { type: 'settings.updated', settings: next });
    projects.refreshAll(); // les valeurs effectives des projets changent avec les défauts globaux
  });
  const unsubscribeMcp = mcp.subscribe((change) => {
    for (const ws of wss.clients)
      send(
        ws,
        change.type === 'updated'
          ? { type: 'mcp.updated', server: change.server }
          : { type: 'mcp.removed', serverId: change.serverId },
      );
  });
  const unsubscribeBrowser = browser.subscribe((state) => {
    for (const ws of wss.clients) send(ws, { type: 'browser.state', state });
  });
  const remote = options.remote;
  const unsubscribeRemote =
    remote?.subscribe((status) => {
      for (const ws of wss.clients) send(ws, { type: 'remote.status', status });
    }) ?? (() => undefined);
  const needRemote = (): RemoteManager => {
    if (!remote)
      throw new ProtocolError('not_implemented', 'Serveurs distants : gérés par le cœur local');
    return remote;
  };
  const refreshQuotas = (only?: readonly Provider[]) =>
    usage.probeLimitsBackground({
      ttlMs: 60_000,
      ...(only ? { providers: only } : {}),
      onUpdated: (limits) => {
        if (closed) return;
        kanbanSupervisor.schedule();
        for (const ws of wss.clients) {
          if (pushRefreshClients.has(ws)) send(ws, { type: 'usage.limitsUpdated', limits });
        }
      },
    });
  const permissionPush = new PermissionPush({
    session: (sid) => repo.getSession(sid),
    enabled: () => push.vapid !== null && push.countActive() > 0,
    skip: (sid) => lumy.isLumySession(sid),
    respond: (sid, requestId, decision) => manager.respondPermission(sid, requestId, decision),
    notify: (event) => push.notify(event),
    urlOf: (s) => (agents.ofSession(s.id) ? '#/agents' : s.kind === 'code' ? '#/code' : '#/chat'),
  });
  const unsubscribeEvents = manager.subscribe((event: AgentEvent) => {
    permissionPush.onEvent(event);
    kanbanSupervisor.onEvent(event);
    for (const ws of wss.clients) send(ws, { type: 'event', event });
    if (event.type === 'rate.limit') kanbanSupervisor.schedule();
    // OpenCode n'annonce pas ses limites : après un tour Go, on relit le quota (une requête HTTP, au plus une par minute).
    if (event.type === 'turn.completed' && event.model?.startsWith('opencode-go/'))
      refreshQuotas(['opencode']);
    // Limite Claude atteinte : le moteur n'annonce pas toujours la fenêtre en cause ni son heure de remise à zéro.
    if (
      event.type === 'error' &&
      event.code === 'rate_limit' &&
      repo.getSession(event.sessionId)?.provider === 'claude'
    )
      refreshQuotas(['claude']);
  });

  const terminals = new TerminalManager(
    {
      data: (terminalId, data) => {
        for (const ws of wss.clients) send(ws, { type: 'terminal.data', terminalId, data });
      },
      exit: (terminalId, code) => {
        for (const ws of wss.clients) send(ws, { type: 'terminal.exit', terminalId, code });
      },
    },
    options.ptyFactory,
  );

  wss.on('connection', (ws) => {
    send(ws, { type: 'ready', protocol: 1 });
    ws.on('message', (data) => {
      void onMessage(ws, data.toString());
    });
  });

  async function onMessage(ws: WebSocket, raw: string): Promise<void> {
    let id: string | undefined;
    try {
      const message = decodeClientMessage(raw);
      id = message.id;
      if (!strictWire && message.type === 'session.get') {
        const { session, eventsJson } = manager.getRawEventsJson(
          message.sessionId,
          message.afterSeq,
        );
        if (ws.readyState === ws.OPEN) {
          ws.send(
            `{"type":"reply","id":${JSON.stringify(message.id)},"command":"session.get","data":{"session":${JSON.stringify(session)},"events":${eventsJson}}}`,
          );
        }
        return;
      }
      const passive = message.type === 'voice.transcribe' && message.background;
      if (USER_ACTIONS.test(message.type) && !passive) lastUsed.set(ws, Date.now());
      if (message.type === 'lumy.get' && message.delta) lumyDeltaClients.add(ws);
      send(ws, await dispatch(message));
    } catch (e) {
      const err =
        e instanceof ProtocolError
          ? e
          : new ProtocolError('internal_error', e instanceof Error ? e.message : 'Erreur interne');
      if (!(e instanceof ProtocolError)) logger.error('erreur interne', { error: err.message });
      send(ws, { type: 'error', ...(id ? { id } : {}), error: err.toWire() });
    }
  }

  async function dispatch(m: ClientMessage): Promise<ServerMessage> {
    switch (m.type) {
      case 'session.create': {
        const provider = m.provider ?? (m.engine === 'fake' ? 'claude' : m.engine);
        const engine =
          m.engine === 'fake'
            ? adapters[provider] && process.env['LUMIO_ENGINE'] === 'fake'
              ? provider
              : 'fake'
            : m.provider && m.engine === 'claude'
              ? m.provider
              : m.engine;
        if (options.serverMode && (provider === 'ollama' || engine === 'ollama')) {
          throw new ProtocolError(
            'unsupported_capability',
            'Ollama est disponible uniquement en local (pas sur un serveur distant).',
          );
        }
        let worktree: { worktreePath: string; branch: string; baseBranch: string } | undefined;
        if (m.kind === 'code' && m.projectId && m.useWorktree) {
          const shortId = randomUUID().slice(0, 8);
          const branchName = `lumio/${shortId}`;
          const wtPath = join(worktreesDir, m.projectId, shortId);
          worktree = await wtGitOf(m.projectId).createWorktree(wtPath, branchName);
        }
        const session = manager.create({
          kind: m.kind,
          provider,
          engine,
          cwd: m.cwd,
          title: m.title,
          projectId: m.projectId,
          chatProjectId: m.chatProjectId,
          model: m.model,
          effort: m.effort,
          toolsEnabled: m.toolsEnabled,
          browserEnabled: m.browserEnabled,
          memoryEnabled: m.memoryEnabled,
          orchestratorEnabled: m.orchestratorEnabled,
          worktree,
          permissionMode: m.permissionMode,
        });
        return { type: 'reply', id: m.id, command: m.type, data: { session } };
      }
      case 'lumy.get':
        lumy.refreshLive();
        return { type: 'reply', id: m.id, command: m.type, data: { snapshot: lumy.snapshot() } };
      case 'lumy.updateProfile': {
        const profile = await lumy.updateProfile(m.patch);
        warmLumyMain();
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { profile },
        };
      }
      case 'lumy.session': {
        const data = lumy.ensureMainSession();
        warmLumyMain();
        return { type: 'reply', id: m.id, command: m.type, data };
      }
      case 'lumy.resetSession': {
        const data = await lumy.resetMainSession();
        warmLumyMain();
        return { type: 'reply', id: m.id, command: m.type, data };
      }
      case 'lumy.task.create':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { task: lumy.createTask(m.draft) },
        };
      case 'lumy.task.run':
        return { type: 'reply', id: m.id, command: m.type, data: { task: lumy.runTask(m.taskId) } };
      case 'lumy.task.steer':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { task: await lumy.steerTask(m.taskId, m.message) },
        };
      case 'lumy.task.cancel':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { task: await lumy.cancelTask(m.taskId) },
        };
      case 'lumy.task.promoteToRoutine':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { routine: lumy.promoteTaskToRoutine(m.taskId, m.name, m.schedule) },
        };
      case 'lumy.routine.create':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { routine: lumy.createRoutine(m.draft) },
        };
      case 'lumy.routine.update':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { routine: lumy.updateRoutine(m.routineId, m.patch) },
        };
      case 'lumy.ask.answer':
        lumy.answerAsk(m.askId, m.decision);
        return { type: 'reply', id: m.id, command: m.type, data: { ok: true } };
      case 'lumy.approval.decide':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { approval: lumy.decideApproval(m.approvalId, m.decision, m.note) },
        };
      case 'lumy.inbox.update':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            item: lumy.updateInbox(m.itemId, {
              ...(m.pinned !== undefined ? { pinned: m.pinned } : {}),
              ...(m.archived !== undefined ? { archived: m.archived } : {}),
            }),
          },
        };
      case 'lumy.space.upsert':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { space: lumy.upsertSpace(m.space) },
        };
      case 'lumy.heartbeat.run':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { task: lumy.runHeartbeat('manual') },
        };
      case 'lumy.task.remove':
        await lumy.removeTask(m.taskId);
        return { type: 'reply', id: m.id, command: m.type, data: { ok: true } };
      case 'lumy.routine.remove':
        await lumy.removeRoutine(m.routineId);
        return { type: 'reply', id: m.id, command: m.type, data: { ok: true } };
      case 'lumy.routine.run': {
        return { type: 'reply', id: m.id, command: m.type, data: lumy.runRoutine(m.routineId) };
      }
      case 'lumy.inbox.markRead':
        lumy.markInboxRead(m.all ? undefined : m.itemId);
        return { type: 'reply', id: m.id, command: m.type, data: { ok: true } };
      case 'lumy.inbox.remove':
        lumy.removeInbox(m.itemId);
        return { type: 'reply', id: m.id, command: m.type, data: { ok: true } };
      case 'lumy.space.remove':
        lumy.removeSpace(m.spaceId);
        return { type: 'reply', id: m.id, command: m.type, data: { ok: true } };
      case 'lumy.stage.clear':
        lumy.clearStage();
        return { type: 'reply', id: m.id, command: m.type, data: { ok: true } };
      case 'lumy.stage.setStep':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { stage: lumy.setStageStep(m.step) },
        };
      case 'lumy.stage.live':
        return { type: 'reply', id: m.id, command: m.type, data: { stage: lumy.presentLiveStage(m.live) } };
      case 'lumy.stage.history':
        return { type: 'reply', id: m.id, command: m.type, data: { stages: lumy.stageHistory() } };
      case 'lumy.stage.restore':
        return { type: 'reply', id: m.id, command: m.type, data: { stage: lumy.restoreStage(m.stageId) } };
      case 'lumy.stage.forget':
        lumy.forgetStage(m.stageId);
        return { type: 'reply', id: m.id, command: m.type, data: { ok: true } };
      case 'lumy.capture.submit':
        lumy.submitCapture(m.requestId, m.image, m.error);
        return { type: 'reply', id: m.id, command: m.type, data: { ok: true } };
      case 'lumy.stage.saveArtifact':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { artifact: lumy.saveStageAsArtifact() },
        };
      case 'agent.list':
        return { type: 'reply', id: m.id, command: m.type, data: { agents: agents.list() } };
      case 'agent.create':
        if (options.serverMode && m.draft.provider === 'ollama') {
          throw new ProtocolError(
            'unsupported_capability',
            'Ollama est disponible uniquement en local (pas sur un serveur distant).',
          );
        }
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { agent: agents.create(m.draft) },
        };
      case 'agent.update':
        if (options.serverMode && m.patch.provider === 'ollama') {
          throw new ProtocolError(
            'unsupported_capability',
            'Ollama est disponible uniquement en local (pas sur un serveur distant).',
          );
        }
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { agent: await agents.update(m.agentId, m.patch) },
        };
      case 'agent.remove':
        await agents.remove(m.agentId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'agent.session':
        return { type: 'reply', id: m.id, command: m.type, data: agents.ensureSession(m.agentId) };
      case 'agent.run':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await agents.run(m.agentId, 'manual', m.note),
        };
      case 'workflow.list':
        return { type: 'reply', id: m.id, command: m.type, data: { workflows: workflows.list() } };
      case 'workflow.create':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: workflows.createWithSecret(m.draft),
        };
      case 'workflow.update':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: workflows.updateWithSecret(m.workflowId, m.patch),
        };
      case 'workflow.remove':
        workflows.remove(m.workflowId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'workflow.run': {
        const { done, run } = workflows.start(m.workflowId, 'manual', m.text);
        done.catch(() => undefined);
        return { type: 'reply', id: m.id, command: m.type, data: { run } };
      }
      case 'workflow.runs':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { runs: workflows.runs(m.workflowId) },
        };
      case 'workflow.webhook.rotate':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: workflows.rotateWebhookSecret(m.workflowId),
        };
      case 'workflow.approval.resolve': {
        const { done, run } = workflows.resolveApproval(
          m.runId,
          m.decision === 'approve'
            ? { action: 'approve', content: m.content }
            : { action: 'reject', reason: m.reason },
        );
        done.catch(() => undefined);
        return { type: 'reply', id: m.id, command: m.type, data: { run } };
      }
      case 'chatProject.list':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { projects: chatProjects.list() },
        };
      case 'chatProject.get':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: chatProjects.get(m.chatProjectId),
        };
      case 'chatProject.create':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { project: chatProjects.create(m.name, m.description) },
        };
      case 'chatProject.update': {
        const project = chatProjects.update(m.chatProjectId, m.patch);
        if (m.patch.instructions !== undefined || m.patch.name !== undefined)
          await refreshChatProject(m.chatProjectId);
        return { type: 'reply', id: m.id, command: m.type, data: { project } };
      }
      case 'chatProject.remove':
        chatProjects.get(m.chatProjectId);
        for (const sid of chatProjects.sessionIdsOf(m.chatProjectId)) await manager.delete(sid);
        chatProjects.remove(m.chatProjectId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'chatProject.addDoc': {
        const data = chatProjects.addDoc(m.chatProjectId, m.name, m.content);
        await refreshChatProject(m.chatProjectId);
        return { type: 'reply', id: m.id, command: m.type, data };
      }
      case 'chatProject.addPdf': {
        const buf = decodeBase64Strict(m.dataBase64);
        if (buf.length === 0) throw new ProtocolError('invalid_attachment', 'PDF vide.');
        if (buf.length > PDF_MAX_BYTES) {
          throw new ProtocolError('invalid_attachment', 'PDF trop volumineux (15 Mo maximum).');
        }
        const extracted = await extractPdf(buf);
        if (!extracted.text.trim()) {
          throw new ProtocolError(
            'invalid_attachment',
            'Aucun texte extractible dans ce PDF (document scanné ou vide).',
          );
        }
        const data = chatProjects.addDoc(m.chatProjectId, m.name, extracted.text);
        await refreshChatProject(m.chatProjectId);
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { ...data, pages: extracted.pages },
        };
      }
      case 'chatProject.getDoc':
        return { type: 'reply', id: m.id, command: m.type, data: chatProjects.getDoc(m.docId) };
      case 'chatProject.removeDoc': {
        const project = chatProjects.removeDoc(m.docId);
        await refreshChatProject(project.id);
        return { type: 'reply', id: m.id, command: m.type, data: { project } };
      }
      case 'session.setChatProject':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { session: await manager.setChatProject(m.sessionId, m.chatProjectId) },
        };
      case 'session.list':
        return { type: 'reply', id: m.id, command: m.type, data: { sessions: manager.list() } };
      case 'session.get':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: manager.get(m.sessionId, m.afterSeq),
        };
      case 'session.send': {
        await sendUserMessage(m);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      }
      case 'session.queue.add':
        queue.add(m.sessionId, m.text, m.attachments, m.media);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.queue.update':
        queue.update(m.sessionId, m.messageId, m.text);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.queue.remove':
        queue.remove(m.sessionId, m.messageId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.queue.hold':
        queue.hold(m.sessionId, m.messageId, m.held);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.queue.run':
        queue.run(m.sessionId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.interrupt':
        await manager.interrupt(m.sessionId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.setMode':
        await manager.setMode(m.sessionId, m.mode);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.setModel':
        await manager.setModel(m.sessionId, m.model);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'artifact.put':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { path: artifactPreviews.put(m.html) },
        };
      case 'artifact.list':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { artifacts: artifactService.list() },
        };
      case 'artifact.get':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { artifact: artifactService.get(m.artifactId) },
        };
      case 'artifact.delete': {
        const removed = artifactService.remove(m.artifactId);
        if (removed.sessionId) {
          manager.emitSyntheticEvent(removed.sessionId, {
            type: 'artifact.updated',
            action: 'deleted',
            artifact: removed,
          });
        }
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      }
      case 'artifact.share':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { artifact: artifactService.share(m.artifactId) },
        };
      case 'artifact.unshare':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { artifact: artifactService.unshare(m.artifactId) },
        };
      case 'media.upload':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            media: await media.put({
              name: m.name,
              mediaType: m.mediaType,
              dataBase64: m.dataBase64,
            }),
          },
        };
      case 'session.setEffort':
        await manager.setEffort(m.sessionId, m.effort);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.setTools':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            session: await manager.setTools(m.sessionId, {
              toolsEnabled: m.toolsEnabled,
              browserEnabled: m.browserEnabled,
              memoryEnabled: m.memoryEnabled,
              orchestratorEnabled: m.orchestratorEnabled,
            }),
          },
        };
      case 'session.continueFresh':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await manager.continueFresh(m.sessionId),
        };
      case 'session.relay': {
        const src = manager.get(m.sessionId).session;
        if (agents.ofSession(src.id) || lumy.isLumySession(src.id))
          throw new ProtocolError(
            'unsupported_capability',
            'Pour un agent ou Lumy, change le fournisseur dans ses réglages.',
          );
        if (m.provider === src.provider)
          throw new ProtocolError('invalid_message', 'Choisis un autre fournisseur');
        if (!relayAvailable(m.provider))
          throw new ProtocolError('adapter_error', `${providerLabel(m.provider)} n’est pas disponible`);
        const session =
          (await kanban.relayFromSession(src.id, m.provider)) ??
          (await manager.relay(src.id, {
            provider: m.provider,
            engine: m.provider,
            model: relayModel(m.provider),
            label: providerLabel(m.provider),
          }));
        return { type: 'reply', id: m.id, command: m.type, data: { session } };
      }
      case 'permission.respond':
        manager.respondPermission(m.sessionId, m.requestId, m.decision, m.message);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.rename':
        manager.rename(m.sessionId, m.title);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.delete':
        await manager.delete(m.sessionId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.resume':
        await manager.prepareMcp(m.sessionId);
        manager.resume(m.sessionId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.close':
        await manager.close(m.sessionId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.archive':
        manager.archive(m.sessionId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'session.unarchive':
        manager.unarchive(m.sessionId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'project.add':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { project: projects.add(m.path, m.name) },
        };
      case 'project.list':
        return { type: 'reply', id: m.id, command: m.type, data: { projects: projects.list() } };
      case 'project.update':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            project: projects.update(m.projectId, {
              name: m.name,
              useClaudeSettings: m.useClaudeSettings,
              claudeSettings: m.claudeSettings,
              connectors: m.connectors,
            }),
          },
        };
      case 'project.remove':
        await terminals.closeProject(m.projectId);
        await projects.remove(m.projectId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'project.files':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await projects.filesAsync(m.projectId, m.query, m.limit),
        };
      case 'git.status':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: await gitOf(m.projectId).status() },
        };
      case 'git.diff':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { diff: await gitOf(m.projectId).diff(m.path) },
        };
      case 'git.stage':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: await gitOf(m.projectId).stage(m.paths) },
        };
      case 'git.unstage':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: await gitOf(m.projectId).unstage(m.paths) },
        };
      case 'git.commit':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await gitOf(m.projectId).commit(m.message, { amend: m.amend ?? false }),
        };
      case 'git.discard':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: await gitOf(m.projectId).discard(m.paths) },
        };
      case 'git.branches':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await gitOf(m.projectId).branches(),
        };
      case 'git.log':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await gitOf(m.projectId).log(m.ref, m.limit, m.skip),
        };
      case 'git.show':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { commit: await gitOf(m.projectId).show(m.commit) },
        };
      case 'git.checkout':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: await gitOf(m.projectId).checkout(m.branch) },
        };
      case 'git.createBranch':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            status: await gitOf(m.projectId).createBranch(m.name, m.from, m.checkout),
          },
        };
      case 'git.deleteBranch':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: await gitOf(m.projectId).deleteBranch(m.name, m.force) },
        };
      case 'git.merge':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await gitOf(m.projectId).merge(m.branch),
        };
      case 'git.fetch':
        return { type: 'reply', id: m.id, command: m.type, data: await gitOf(m.projectId).fetch() };
      case 'git.pull':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await gitOf(m.projectId).pull(m.strategy),
        };
      case 'git.push':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await gitOf(m.projectId).push(m.forceWithLease),
        };
      case 'git.continue':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: await gitOf(m.projectId).continueOperation() },
        };
      case 'git.abort':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: await gitOf(m.projectId).abortOperation() },
        };
      case 'git.stashList':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { stashes: await gitOf(m.projectId).stashList() },
        };
      case 'git.stash': {
        const git = gitOf(m.projectId);
        const status = await git.stash(m.message, m.includeUntracked);
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status, stashes: await git.stashList() },
        };
      }
      case 'git.stashApply': {
        const git = gitOf(m.projectId);
        const status = await git.stashApply(m.index, m.pop);
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status, stashes: await git.stashList() },
        };
      }
      case 'git.stashDrop':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { stashes: await gitOf(m.projectId).stashDrop(m.index) },
        };
      case 'git.init':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: await gitOf(m.projectId).init() },
        };
      case 'worktree.status':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await buildWorktreePrompt(m.projectId),
        };
      case 'worktree.mergeAll': {
        const project = repo.getProject(m.projectId);
        if (!project) throw new ProtocolError('unknown_project', `Projet inconnu : ${m.projectId}`);
        const wtSessions = repo.listActiveWorktreeSessions(m.projectId);
        const wanted = m.sessionIds ? new Set(m.sessionIds) : null;
        const selected = wanted ? wtSessions.filter((s) => wanted.has(s.id)) : wtSessions;
        const git = wtGitOf(m.projectId);
        const targetBranch =
          m.targetBranch ?? wtSessions[0]?.worktreeBaseBranch ?? (await git.defaultBaseBranch());
        const res = await git.mergeWorktreeBranches(
          selected.map((s) => ({
            sessionId: s.id,
            sessionTitle: s.title,
            branch: s.worktreeBranch!,
            worktreePath: s.worktreePath!,
          })),
          targetBranch,
          m.deleteAfterMerge,
        );
        if (m.deleteAfterMerge) {
          for (const item of [...res.merged, ...res.skipped]) {
            manager.markWorktreeMerged(item.sessionId, project.path, targetBranch);
          }
        }
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { projectId: m.projectId, targetBranch, ...res },
        };
      }
      case 'worktree.discard': {
        const session = repo.getSession(m.sessionId);
        if (!session)
          throw new ProtocolError('unknown_session', `Session inconnue : ${m.sessionId}`);
        if (session.projectId && session.worktreePath) {
          await wtGitOf(session.projectId).removeWorktree(
            session.worktreePath,
            session.worktreeBranch,
            true,
          );
          const updated = manager.markWorktreeMerged(
            m.sessionId,
            projects.pathOf(session.projectId),
            detectGit(projects.pathOf(session.projectId)).branch ?? null,
          );
          return { type: 'reply', id: m.id, command: m.type, data: { session: updated } };
        }
        return { type: 'reply', id: m.id, command: m.type, data: { session } };
      }
      case 'checkpoint.list':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { checkpoints: repo.listCheckpoints(m.sessionId) },
        };
      case 'checkpoint.rewind': {
        const cp = repo.getCheckpoint(m.checkpointId);
        if (!cp || cp.sessionId !== m.sessionId) {
          throw new ProtocolError('invalid_message', 'Checkpoint introuvable');
        }
        const session = repo.getSession(m.sessionId);
        if (!session)
          throw new ProtocolError('unknown_session', `Session inconnue : ${m.sessionId}`);
        if (session.kind === 'code' && existsSync(session.cwd)) {
          await new WorktreeGit(session.cwd).restoreSnapshot(cp.gitRef);
        }
        const { session: updated, events } = await manager.rewindSession(m.sessionId, cp.eventSeq);
        const checkpoints = repo.listCheckpoints(m.sessionId);
        for (const ws of wss.clients) {
          send(ws, { type: 'checkpoint.updated', sessionId: m.sessionId, checkpoints });
        }
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { session: updated, events, checkpoints },
        };
      }
      case 'git.suggestMessage': {
        const git = gitOf(m.projectId);
        const diff = await git.stagedDiff(30_000);
        if (!diff.trim())
          throw new ProtocolError('git_error', 'Aucune modification indexée à décrire.');
        // Moteur de la dernière session du projet (sinon Claude) ; session éphémère sans outil.
        const last = manager
          .list()
          .filter((s) => s.projectId === m.projectId && adapters[s.engine])
          .sort((a, b) => b.updatedAt - a.updatedAt)[0];
        const adapter = adapters[last?.engine ?? 'claude'];
        if (!adapter) throw new ProtocolError('adapter_error', 'Moteur indisponible');
        const message = await suggestCommitMessage(adapter, projects.pathOf(m.projectId), diff);
        return { type: 'reply', id: m.id, command: m.type, data: { message } };
      }
      case 'terminal.open':
        // Le cwd est imposé par le cœur : le client ne peut ni le choisir ni choisir le shell.
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            terminal: m.projectId
              ? await terminals.open(m.projectId, projects.pathOf(m.projectId), m.cols, m.rows)
              : // Accueil (`claude login`) : dossier personnel, choisi ici — jamais par le client.
                await terminals.open(HOME_TERMINAL_ID, homedir(), m.cols, m.rows),
          },
        };
      case 'terminal.write':
        terminals.write(m.terminalId, m.data);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'terminal.resize':
        terminals.resize(m.terminalId, m.cols, m.rows);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'terminal.close':
        await terminals.close(m.terminalId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'terminal.list':
        if (m.projectId !== HOME_TERMINAL_ID) projects.pathOf(m.projectId);
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { terminals: terminals.list(m.projectId) },
        };
      case 'browser.state':
        return { type: 'reply', id: m.id, command: m.type, data: { state: browser.state() } };
      case 'browser.navigate':
      case 'browser.back':
      case 'browser.forward':
      case 'browser.reload':
      case 'browser.stop': {
        const op = m.type.slice('browser.'.length) as
          'navigate' | 'back' | 'forward' | 'reload' | 'stop';
        const call = (
          op === 'navigate' ? { op, url: (m as { url: string }).url } : { op }
        ) as BrowserCall;
        const r = await browser.call(call, 'user');
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { state: r.state ?? browser.state() },
        } as ServerMessage;
      }
      case 'browser.clearData':
        await browser.call({ op: 'clearData' }, 'user');
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'remote.list':
        return { type: 'reply', id: m.id, command: m.type, data: await needRemote().list() };
      case 'remote.add':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { remote: await needRemote().add(m.remote) },
        };
      case 'remote.update':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { remote: await needRemote().update(m.remoteId, m.patch) },
        };
      case 'remote.remove':
        await needRemote().remove(m.remoteId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'remote.connect':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await needRemote().connect(m.remoteId, m.trustFingerprint),
        };
      case 'remote.disconnect':
        await needRemote().disconnect(m.remoteId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'remote.stopServer':
        await needRemote().stopServer(m.remoteId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'fs.listDirs':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: listDirs(m.path, options.homeDir ?? homedir()),
        };
      case 'session.compact':
        await manager.compact(m.sessionId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'skills.list':
        return { type: 'reply', id: m.id, command: m.type, data: { skills: skills.list() } };
      case 'skills.get':
        return { type: 'reply', id: m.id, command: m.type, data: { skill: skills.get(m.name) } };
      case 'skills.save':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { skills: skills.save(m.skill, m.previousName) },
        };
      case 'skills.remove':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { skills: skills.remove(m.name) },
        };
      case 'skills.setEnabled':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { skills: skills.setEnabled(m.skillId, m.enabled) },
        };
      case 'skills.importPreview':
        return { type: 'reply', id: m.id, command: m.type, data: skills.importPreview() };
      case 'skills.import':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { skills: skills.import(m.names) },
        };
      case 'memory.list':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { items: memoryItems(Boolean(m.includeArchived)) },
        };
      case 'memory.add':
        try {
          memory.remember(m.content, {
            scope: m.scope,
            ...(m.scopeId ? { scopeId: m.scopeId } : {}),
            ...(m.category ? { category: m.category } : {}),
            ...(m.tags ? { tags: m.tags } : {}),
            ...(m.entities ? { entities: m.entities } : {}),
            ...(m.importance ? { importance: m.importance } : {}),
            ...(m.pinned ? { pinned: true } : {}),
            ...(m.expiresAt !== undefined ? { expiresAt: m.expiresAt } : {}),
            sourceType: 'manual',
          });
        } catch (e) {
          throw new ProtocolError('invalid_message', e instanceof Error ? e.message : String(e));
        }
        return { type: 'reply', id: m.id, command: m.type, data: { items: memoryItems() } };
      case 'memory.update':
        try {
          memory.update(m.memoryId, m.patch);
        } catch (e) {
          throw new ProtocolError('invalid_message', e instanceof Error ? e.message : String(e));
        }
        return { type: 'reply', id: m.id, command: m.type, data: { items: memoryItems() } };
      case 'memory.pin':
        memory.setPinned(m.memoryId, m.pinned);
        return { type: 'reply', id: m.id, command: m.type, data: { items: memoryItems() } };
      case 'memory.remove':
        memory.forget(m.memoryId);
        return { type: 'reply', id: m.id, command: m.type, data: { items: memoryItems() } };
      case 'memory.restore':
        memory.restore(m.memoryId);
        return { type: 'reply', id: m.id, command: m.type, data: { items: memoryItems(true) } };
      case 'memory.purge':
        memory.purge(m.memoryId);
        return { type: 'reply', id: m.id, command: m.type, data: { items: memoryItems(true) } };
      case 'memory.bulkRemove': {
        const removed = memory.bulkRemove(m.memoryIds);
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { removed, items: memoryItems() },
        };
      }
      case 'memory.clear':
        memory.clear();
        return { type: 'reply', id: m.id, command: m.type, data: { items: memoryItems() } };
      case 'memory.import': {
        const imported = memory.importMany(m.items.map((i) => MemoryImportItem.parse(i)));
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { imported, items: memoryItems() },
        };
      }
      case 'memory.preview': {
        const built = await memory.contextOfAsync(
          { projectId: m.projectId ?? null, chatProjectId: m.chatProjectId ?? null },
          m.query,
          { budgetChars: settings.get().memoryContextBudgetChars, bumpUsage: false },
        );
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            preview: {
              block: built.block ?? '',
              chars: built.chars,
              tokens: built.tokens,
              coreItems: built.coreItems.map(formatMemoryItem),
              projectItems: built.projectItems.map(formatMemoryItem),
              dynamicItems: built.dynamicItems.map((h) => ({
                item: formatMemoryItem(h.item),
                score: Math.round(h.score * 1000) / 1000,
              })),
              topics: built.topics,
            },
          },
        };
      }
      case 'memory.health':
        return { type: 'reply', id: m.id, command: m.type, data: { health: memory.health() } };
      case 'memory.cleanup': {
        const cleaned = memory.cleanup({
          removeYaml: m.removeYaml,
          archiveExpired: m.archiveExpired,
        });
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { cleaned, items: memoryItems() },
        };
      }
      case 'memory.consolidate': {
        const defEngine = settings.get().defaultChatProvider;
        const adapter =
          adapters[defEngine] ??
          adapters['claude'] ??
          adapters['agy'] ??
          adapters['codex'] ??
          Object.values(adapters)[0];
        const result = await consolidateMemories({
          adapter: isFakeOnly ? undefined : adapter,
          cwd: chatsDir ?? tmpdir(),
          memory,
        });
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { result, items: memoryItems() },
        };
      }
      case 'memory.extractSession': {
        const extracted = await runAutoExtract(m.sessionId, true);
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { extracted, items: memoryItems() },
        };
      }
      case 'memory.embeddingStatus': {
        const h = memory.health();
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: embeddings.status(h.embedded, h.active) },
        };
      }
      case 'memory.embeddingDownload': {
        embeddings.setEnabled(true);
        await embeddings.download();
        await memory.indexMissingEmbeddings();
        const h = memory.health();
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: embeddings.status(h.embedded, h.active) },
        };
      }
      case 'memory.syncProject': {
        const proj = repo.getProject(m.projectId);
        if (!proj) throw new ProtocolError('unknown_project', `Projet inconnu : ${m.projectId}`);
        const scopeId = `code:${proj.id}`;
        const filePath = join(proj.path, '.lumio', 'memory.md');
        let synced: number;
        if (m.direction === 'export') {
          mkdirSync(join(proj.path, '.lumio'), { recursive: true });
          const md = memory.exportProjectMarkdown(scopeId, proj.name);
          writeFileSync(filePath, md, 'utf8');
          synced = memory
            .listAll()
            .filter((i) => i.scope === 'project' && i.scopeId === scopeId).length;
        } else {
          if (!existsSync(filePath)) {
            throw new ProtocolError('invalid_message', `Fichier introuvable : ${filePath}`);
          }
          synced = memory.importProjectMarkdown(scopeId, readFileSync(filePath, 'utf8'));
        }
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { synced, path: filePath, items: memoryItems() },
        };
      }
      case 'memory.graph':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { graph: memory.graph(m.scopeId) },
        };
      case 'settings.get':
        return { type: 'reply', id: m.id, command: m.type, data: { settings: settings.get() } };
      case 'settings.update': {
        const updated = settings.update(m.patch);
        if (statusValue) statusValue.at = 0;
        embeddings.setEnabled(updated.memoryLocalEmbeddings && !isFakeOnly);
        if (m.patch.orchestrator !== undefined || m.patch.enabledProviders !== undefined) {
          for (const s of manager.list()) {
            if (s.kind === 'code' && s.orchestratorEnabled) {
              void manager.refreshContext(s.id).catch(() => undefined);
            }
          }
        }
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { settings: updated },
        };
      }
      case 'claude.check':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { check: await (options.claudeCheck ?? checkClaude)() },
        };
      case 'providers.status': {
        const list = await providerStatuses(m.refresh);
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            providers: filterProviders(list),
          },
        };
      }
      case 'providers.models':
        await providerSetup.ready();
        if (m.provider === 'ollama' && options.serverMode) {
          throw new ProtocolError(
            'unsupported_capability',
            'Ollama est disponible uniquement en local (pas sur un serveur distant).',
          );
        }
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await listProviderModels(m.provider, {
            settings: settings.get(),
            ...(options.claudeCheck ? {} : { claudeModels: () => listClaudeModels() }),
            opencodeBinary: providerSetup.binary(),
            hasOpencodeKey: providerSetup.hasKey('opencode'),
            opencodeEnv: providerSetup.envFor('opencode'),
            hasDeepseekKey: providerSetup.hasKey('deepseek'),
            deepseekEnv: providerSetup.envFor('deepseek'),
          }),
        };
      case 'providers.install': {
        const r = await providerSetup.install(m.provider);
        statusValue = undefined;
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { provider: m.provider, version: r.version, binary: r.binary },
        };
      }
      case 'providers.setKey': {
        const hasKey = await providerSetup.setKey(m.provider, m.key);
        statusValue = undefined;
        return { type: 'reply', id: m.id, command: m.type, data: { hasKey } };
      }
      case 'core.info':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            info: {
              version: CORE_VERSION,
              protocol: 1,
              engine: adapters.fake && !adapters.claude ? 'fake' : 'claude',
              node: process.version,
              platform: process.platform,
              sessions: manager.list().length,
              projects: projects.list().length,
              mcpServers: mcp.list().length,
            },
          },
        };
      case 'mcp.list':
        return { type: 'reply', id: m.id, command: m.type, data: { servers: mcp.list() } };
      case 'mcp.add':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { server: await mcp.add(m.server) },
        };
      case 'mcp.update':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { server: await mcp.update(m.serverId, m.patch) },
        };
      case 'mcp.remove':
        await mcp.remove(m.serverId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'mcp.test':
        return { type: 'reply', id: m.id, command: m.type, data: await mcp.test(m.serverId) };
      case 'mcp.bind':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { server: mcp.bind(m.serverId, m, m.enabled) },
        };
      case 'mcp.importPreview':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: mcp.importPreview(m.source, m.projectId),
        };
      case 'mcp.import':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { servers: await mcp.import(m.previewId, m.names, m.enabledGlobal) },
        };
      case 'mcp.active':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { servers: mcp.active(m.projectId) },
        };
      case 'usage.summary': {
        if (m.probe) refreshQuotas();
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            summary: usage.summary({
              days: m.days,
              utcOffsetMinutes: m.utcOffsetMinutes,
              ...(m.provider ? { provider: m.provider } : {}),
            }),
          },
        };
      }
      case 'search.query':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { hits: search.query(m.query, m.limit) },
        };
      case 'voice.status':
        await voice.refreshApiKeys?.();
        return { type: 'reply', id: m.id, command: m.type, data: { status: voice.status() } };
      case 'voice.synthesize': {
        const cur = settings.get();
        const data = await voice.synthesize({
          text: m.text,
          engine: m.engine ?? cur.voiceEngine,
          voiceId: m.voiceId ?? cur.voiceId,
          speed: m.speed ?? cur.voiceSpeed,
          language: m.language ?? cur.voiceLanguage,
          settings: cur,
        });
        return { type: 'reply', id: m.id, command: m.type, data };
      }
      case 'voice.transcribe': {
        const cur = settings.get();
        const data = await voice.transcribe({
          audioBase64: m.audioBase64,
          language: m.language ?? cur.voiceLanguage,
          model: m.model ?? cur.voiceSttModel,
        });
        return { type: 'reply', id: m.id, command: m.type, data };
      }
      case 'voice.download':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: await voice.download(m.target, m.itemId) },
        };
      case 'voice.removeModel':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { status: voice.removeModel(m.target, m.itemId) },
        };
      case 'voice.setApiKey': {
        const status = await voice.setApiKey(m.provider, m.apiKey);
        return { type: 'reply', id: m.id, command: m.type, data: { status } };
      }
      case 'kanban.list':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: kanban.list(m.projectId),
        };
      case 'kanban.overview':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { boards: kanban.boards(), supervisor: kanbanSupervisor.state() },
        };
      case 'kanban.create':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: {
            task: kanban.create({
              projectId: m.projectId,
              title: m.title,
              description: m.description,
              column: m.column,
              priority: m.priority,
              provider: m.provider,
              model: m.model,
              effort: m.effort,
              maxRetries: m.maxRetries,
              source: m.source,
              externalRef: m.externalRef,
            }),
          },
        };
      case 'kanban.update':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { task: kanban.update(m.taskId, m.patch) },
        };
      case 'kanban.move':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { task: kanban.move(m.taskId, m.column, m.position) },
        };
      case 'kanban.remove':
        await kanban.remove(m.taskId);
        return { type: 'reply', id: m.id, command: m.type, data: {} };
      case 'kanban.startTask':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await kanban.startTask(m.taskId),
        };
      case 'kanban.stopTask':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { task: await kanban.stopTask(m.taskId) },
        };
      case 'kanban.setQueue':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: kanban.setQueue(m.projectId, {
            queueActive: m.queueActive,
            verifyCommand: m.verifyCommand,
            maxConcurrentTasks: m.maxConcurrentTasks,
            rotateWebhookSecret: m.rotateWebhookSecret,
            reviewProvider: m.reviewProvider,
            reviewModel: m.reviewModel,
          }),
        };
      case 'kanban.mergeTask':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await kanban.mergeTask(m.taskId, m.targetBranch),
        };
      case 'kanban.createPr':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await kanban.createPr(m.taskId, {
            draft: m.draft,
            baseBranch: m.baseBranch,
          }),
        };
      case 'kanban.checkCi':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { ci: await kanban.checkCi(m.taskId) },
        };
      case 'kanban.fixCi':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: await kanban.fixCi(m.taskId),
        };
      case 'orchestrator.state':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { state: orchestrator.getState(m.sessionId) },
        };
      case 'orchestrator.stopRun':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { state: await orchestrator.stopRun(m.sessionId, m.runId) },
        };
      case 'orchestrator.clear':
        return {
          type: 'reply',
          id: m.id,
          command: m.type,
          data: { state: orchestrator.clear(m.sessionId) },
        };
    }
  }

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(options.port ?? 0, host, resolve);
  });
  const port = (http.address() as AddressInfo).port;
  const shownHost = host === '::1' ? '[::1]' : host;
  bound.url = `http://${shownHost}:${port}${BROWSER_MCP_PATH}`;
  bound.agentsUrl = `http://${shownHost}:${port}${AGENTS_MCP_PATH}`;
  bound.lumyUrl = `http://${shownHost}:${port}${LUMY_MCP_PATH}`;
  bound.workflowsUrl = `http://${shownHost}:${port}${WORKFLOWS_MCP_PATH}`;
  bound.memoryUrl = `http://${shownHost}:${port}${MEMORY_MCP_PATH}`;
  bound.orchestratorUrl = `http://${shownHost}:${port}${ORCHESTRATOR_MCP_PATH}`;
  bound.artifactsUrl = `http://${shownHost}:${port}${ARTIFACTS_MCP_PATH}`;
  // Missions coupées par l'arrêt précédent : à solder avant que les routines ne repartent.
  await lumy.recoverInterrupted();
  void kanban
    .recover()
    .catch((e: unknown) => logger.warn('reprise kanban', { error: String(e) }))
    // Après la reprise : les cartes coupées sont de nouveau « Prêtes ».
    .finally(() => kanbanSupervisor.start());
  // Exécutions planifiées des agents (cron, heure locale) ; désactivable pour les tests.
  if (!options.disableAgentScheduler) {
    agents.startScheduler();
    lumy.startScheduler();
    workflows.startScheduler();
  }
  // Réchauffage différé et basse priorité du cache des fournisseurs (sans bloquer le démarrage).
  let warmProvidersTimer: ReturnType<typeof setTimeout> | undefined;
  if (
    providersCacheFile &&
    !process.env['VITEST'] &&
    (!statusValue || Date.now() - statusValue.at >= 600_000)
  ) {
    warmProvidersTimer = setTimeout(() => {
      if (!closed) void refreshProviderStatuses().catch(() => undefined);
    }, 3_000);
    warmProvidersTimer.unref?.();
  }
  logger.info('core démarré', { host, port });

  return {
    host,
    port,
    url: `ws://${shownHost}:${port}`,
    manager,
    secretStore,
    async close() {
      closed = true;
      if (warmProvidersTimer) clearTimeout(warmProvidersTimer);
      unsubscribeBrowser();
      unsubscribeRemote();
      await remote?.dispose();
      unsubscribeEvents();
      permissionPush.dispose();
      unsubscribeSessions();
      unsubscribeProjects();
      unsubscribeMcp();
      unsubscribeSettings();
      unsubscribeChatProjects();
      unsubscribeVoiceProgress();
      unsubscribeAgents();
      unsubscribeLumy();
      unsubscribeWorkflows();
      unsubscribeArtifacts();
      unsubscribeKanban();
      unsubscribeSupervisor();
      kanbanSupervisor.dispose();
      queue.dispose();
      kanban.dispose();
      unsubscribeOrchestrator();
      await orchestrator.dispose();
      unsubscribeNotifications();
      unsubscribeRunNotifications();
      for (const t of extractTimers.values()) clearTimeout(t);
      extractTimers.clear();
      await embeddings.unload();
      workflows.stopScheduler();
      agents.stopScheduler();
      lumy.stopScheduler();
      pc?.close();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await new Promise<void>((resolve) => http.close(() => resolve()));
      await terminals.dispose();
      await manager.shutdown();
      opencodePool?.dispose();
      storage.close();
    },
  };
}
