import { isWeb } from '../host/web-host';
import type { CoreConnection } from '@lumio/protocol';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useStore } from 'zustand';
import { CoreClient } from '../core/client';
import { createChatStore, type ChatState, type ChatStore } from '../store';
import { newlyWaiting } from '../code/attention';
import {
  loadCodeWorkspace,
  saveCodeWorkspace,
  visibleCodeSessionIds,
} from '../code/workspace-logic';
import { ChatController } from './controller';
import { PanelController } from '../code/panel-controller';
import { KanbanController } from '../code/kanban/kanban-controller';
import { AppController } from '../app/app-controller';
import { McpController } from '../mcp/mcp-controller';
import { xtermHost } from '../code/terminal-registry';
import { BrowserController } from '../browser/browser-controller';
import { activeMachine } from '../remote/machine';
import { MemoryController } from '../memory/memory-controller';
import { SkillsController } from '../skills/skills-controller';
import { ProjectsController } from '../projects/projects-controller';
import { AgentsController } from '../agents/agents-controller';
import { LumyController } from '../lumy/lumy-controller';
import { WorkflowsController } from '../workflows/workflows-controller';
import { ArtifactsController } from '../artifacts/artifacts-controller';
import { UsageController } from '../usage/usage-controller';
import { LIMIT_WARN, limitAlertKey, windowLabel } from '../usage/usage-logic';
import { CONNECT_TIMEOUT_MS, RemoteController } from '../remote/remote-controller';
import { VoiceController, type VoiceUiState } from '../voice/voice-controller';

export interface Runtime {
  store: ChatStore;
  client: CoreClient;
  controller: ChatController;
  /** Diff, commit et terminaux de l'onglet Code. */
  panel: PanelController;
  /** Tableau Kanban & File autonome par projet. */
  kanban: KanbanController;
  /** Registre MCP. */
  mcp: McpController;
  /** Réglages, connexion à Claude, informations du cœur. */
  app: AppController;
  /** Navigateur intégré (onglet Navigateur et Aperçu). */
  browser: BrowserController;
  /** Skills de la machine affichée. */
  skills: SkillsController;
  memory: MemoryController;
  /** Projets du Chat (instructions + connaissances). */
  projects: ProjectsController;
  agents: AgentsController;
  lumy: LumyController;
  workflows: WorkflowsController;
  /** Artéfacts persistants (pages, documents, SVG) et partage par lien. */
  artifacts: ArtifactsController;
  /** Quotas et recherche globale de la machine affichée. */
  usage: UsageController;
  /** Voix locale (multi-voix Piper/système + Chat vocal Whisper). */
  voice: VoiceController;
  /** Serveurs distants (gérés par le cœur local) et machine affichée. */
  remote: RemoteController;
  /** Client du cœur LOCAL (identique à `client` quand l'interface affiche ce PC). */
  localClient: CoreClient;
  /** État du lien avec le cœur local (identique à `store` sur ce PC). */
  localStore: ChatStore;
  /** Moteur annoncé par le main (« fake » en développement/test). */
  engine: () => CoreConnection['engine'];
}

/** Notification sans session : son clic ouvre l'onglet Lumy. */
export const LUMY_NOTIFICATION = 'lumy';

const Ctx = createContext<Runtime | null>(null);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Attend que le core soit prêt avant d'ouvrir le WebSocket (pas de connexion refusée au démarrage, ni pendant
 * un redémarrage du core). Lève si le core est définitivement arrêté ou ne démarre pas.
 */
async function waitForCore(store: ChatStore): Promise<CoreConnection> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const { connection, status } = await window.lumio.core.connection();
      store.actions.setCoreStatus(status);
      if (status.state === 'ready') return connection;
      if (status.state === 'failed') throw new Error(status.message ?? 'Le cœur est arrêté');
    } catch (e) {
      if (!(e instanceof Error) || !/démarre/.test(e.message)) throw e; // « Le cœur démarre… » : on patiente
    }
    if (Date.now() > deadline) throw new Error('Le cœur ne démarre pas');
    await sleep(200);
  }
}

/** Attend que le client soit connecté (le cœur local ouvre le tunnel vers le serveur distant). */
async function whenOpen(store: ChatStore): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (store.getState().link !== 'open') {
    if (Date.now() > deadline) throw new Error('Le cœur local est injoignable');
    await sleep(100);
  }
}

export function createRuntime(): Runtime {
  const store = createChatStore();
  const machine = activeMachine();
  store.actions.setCodeWorkspace(loadCodeWorkspace(machine));
  let engine: CoreConnection['engine'] = 'claude';
  // Interface sur un serveur distant : un second client parle au cœur local (gestion des serveurs, tunnel).
  const localStore = machine ? createChatStore() : store;
  const localClient = machine
    ? new CoreClient({ store: localStore, getConnection: () => waitForCore(localStore) })
    : undefined;
  const client = new CoreClient({
    store,
    getConnection: async () => {
      const local = await waitForCore(store);
      if (!machine || !localClient) {
        engine = local.engine;
        return local;
      }
      await whenOpen(localStore);
      const r = await localClient.request(
        { type: 'remote.connect', remoteId: machine },
        { timeoutMs: CONNECT_TIMEOUT_MS },
      );
      if (r.command !== 'remote.connect') throw new Error('Réponse inattendue');
      engine = r.data.connection.engine;
      return r.data.connection;
    },
  });
  const getEngine = () => engine;
  const remote = new RemoteController(localClient ?? client, client, machine);
  const controller = new ChatController(client, store, getEngine, () =>
    // Serveur distant ou interface web : sélecteur de dossiers du cœur (`fs.listDirs`), pas le sélecteur natif.
    machine || isWeb() ? remote.pickFolder() : window.lumio.pickFolder(),
  );
  const voice = new VoiceController(client, store, controller);
  return {
    store,
    client,
    localClient: localClient ?? client,
    localStore,
    controller,
    panel: new PanelController(client, store, xtermHost),
    kanban: new KanbanController(client, store),
    mcp: new McpController(client, store),
    app: new AppController(client, store),
    browser: new BrowserController(client, store),
    remote,
    skills: new SkillsController(client),
    memory: new MemoryController(client),
    projects: new ProjectsController(client, store, getEngine),
    agents: new AgentsController(client, store, (id) => controller.select(id)),
    lumy: new LumyController(client, store, (id) => controller.select(id), (action) => {
      if (action.type === 'speak') {
        const { selectedId, selectedCodeId, tab } = store.getState();
        const shown = tab === 'code' ? selectedCodeId : selectedId;
        // Déjà sous les yeux de l'utilisateur : l'annoncer serait redondant, sauf s'il peut répondre à la voix.
        const handsFree = action.ask && voice.getState().lumyVoiceActive;
        if (!handsFree && action.sessionId && action.sessionId === shown && document.hasFocus()) return;
        voice.announce(action.text, {
          ...(action.ask ? { ask: action.ask } : {}),
          ...(action.sessionId ? { sessionId: action.sessionId } : {}),
        });
      } else if (action.type === 'ask.closed') voice.askClosed(action.askId);
      else if (action.type === 'capture.request') {
        if (!document.hasFocus())
          window.lumio.notify(
            'Lumy demande à voir ton écran',
            action.reason,
            LUMY_NOTIFICATION,
          );
      }
      else if (action.type === 'navigate' && action.route === 'code' && action.sessionId) {
        void controller.selectCode(action.sessionId);
      }
    }),
    workflows: new WorkflowsController(client, store),
    artifacts: new ArtifactsController(client, store),
    usage: new UsageController(client),
    voice,
    engine: getEngine,
  };
}

/**
 * Démarre le client du core : le main fournit l'adresse et le jeton via le preload, puis tout passe par
 * WebSocket. Le renderer n'importe jamais @lumio/core.
 */
export function ChatRuntimeProvider({ children }: { children: ReactNode }) {
  const [runtime] = useState(createRuntime);

  useEffect(() => {
    const off = window.lumio.core.onStatus((s) => runtime.store.actions.setCoreStatus(s));
    if (runtime.localClient !== runtime.client) runtime.localClient.connect();
    runtime.client.connect();
    const stopRemote = runtime.remote.start();
    // Liste des serveurs : relue à chaque (re)connexion au cœur local.
    const stopRemoteRefresh = runtime.localStore.subscribe((state, prev) => {
      if (state.link === 'open' && prev.link !== 'open') void runtime.remote.refresh();
    });
    const stopPanel = runtime.panel.start();
    const stopKanban = runtime.kanban.start();
    const stopBrowser = runtime.browser.start();
    const stopProjects = runtime.projects.start();
    const stopAgents = runtime.agents.start();
    const stopLumy = runtime.lumy.start();
    runtime.voice.enableWake(async (rest) => {
      const id = await runtime.lumy.mainSessionId();
      const profile = runtime.lumy.store.getState().snapshot?.profile;
      await runtime.voice.wakeUp(id, rest, {
        model: profile?.model ?? '',
        ...(profile ? { provider: profile.provider, effort: profile.effort } : {}),
      });
    });
    const stopWorkflows = runtime.workflows.start();
    const stopArtifacts = runtime.artifacts.start();

    // Une session de code non affichée qui attend ta réponse : pastille dans la liste + notification système.
    const stopWatch = runtime.store.subscribe((state, prev) => {
      if (state.link === 'open' && prev.link !== 'open') {
        void runtime.voice.refreshStatus();
      }
      if (state.codeWorkspace !== prev.codeWorkspace) {
        saveCodeWorkspace(activeMachine(), state.codeWorkspace);
      }
      if (
        state.link === 'open' &&
        state.listLoaded &&
        (state.codeWorkspace !== prev.codeWorkspace || !prev.listLoaded || prev.link !== 'open')
      ) {
        void runtime.controller.ensureVisibleCodeHistories();
      }
      if (state.sessions === prev.sessions) return;
      const waiting = newlyWaiting(prev.sessions, state.sessions, {
        selectedCodeId: state.selectedCodeId,
        visibleCodeIds: visibleCodeSessionIds(state.codeWorkspace),
        onCodeTab: state.tab === 'code',
        windowFocused: document.hasFocus(),
      });
      for (const s of waiting) {
        runtime.store.actions.setAttention(s.id, true);
        const project = s.projectId ? state.projects[s.projectId]?.name : undefined;
        window.lumio.notify(
          'Lumio — validation demandée',
          `${s.title}${project ? ` · ${project}` : ''}`,
          s.id,
        );
      }
    });
    // Quotas : alerte (une fois par fenêtre et par période) au-delà du seuil ; tableau rafraîchi après chaque tour.
    const alerted = new Set<string>();
    const stopUsage = runtime.client.subscribe((m) => {
      if (m.type !== 'event') return;
      const e = m.event;
      if (e.type === 'turn.completed' && runtime.store.getState().tab === 'usage')
        void runtime.usage.refresh();
      // Un agent a fini un tour hors de ta vue (exécution planifiée, message d'un autre agent) : notification.
      if (e.type === 'turn.completed') {
        const ui = runtime.agents.store.getState();
        const agent = Object.values(ui.agents).find((x) => x.sessionId === e.sessionId);
        const visible =
          runtime.store.getState().tab === 'agents' &&
          ui.openId === agent?.id &&
          document.hasFocus();
        if (agent && !visible)
          window.lumio.notify(`Lumio — ${agent.name}`, 'L’agent a terminé son tour.', e.sessionId);
      }
      if (e.type !== 'rate.limit') return;
      for (const w of e.windows) {
        const high =
          w.status === 'rejected' ||
          w.status === 'allowed_warning' ||
          (w.utilization ?? 0) >= LIMIT_WARN;
        const key = limitAlertKey(w.window, w.resetsAt);
        if (!high || alerted.has(key)) continue;
        alerted.add(key);
        const pct = w.utilization === undefined ? '' : ` : ${Math.round(w.utilization * 100)} %`;
        runtime.store.actions.addNotice(
          'request',
          w.status === 'rejected'
            ? `Limite atteinte (${windowLabel(w.window)}). Voir l’onglet Quotas.`
            : `Limite bientôt atteinte (${windowLabel(w.window)}${pct}). Voir l’onglet Quotas.`,
        );
      }
    });
    const clock = setInterval(() => runtime.store.actions.tick(), 60_000);
    return () => {
      off();
      stopWatch();
      stopUsage();
      stopPanel();
      stopKanban();
      stopBrowser();
      stopProjects();
      stopAgents();
      stopLumy();
      stopWorkflows();
      stopArtifacts();
      clearInterval(clock);
      stopRemote();
      stopRemoteRefresh();
      runtime.voice.dispose();
      runtime.client.close();
      if (runtime.localClient !== runtime.client) runtime.localClient.close();
    };
  }, [runtime]);

  return <Ctx.Provider value={runtime}>{children}</Ctx.Provider>;
}

export function useRuntime(): Runtime {
  const r = useContext(Ctx);
  if (!r) throw new Error('ChatRuntimeProvider manquant');
  return r;
}

export function useChat<T>(selector: (s: ChatState) => T): T {
  return useStore(useRuntime().store, selector);
}

export function useVoice<T>(selector: (s: VoiceUiState) => T): T {
  const { voice } = useRuntime();
  return useSyncExternalStore(
    voice.subscribe,
    () => selector(voice.getState()),
    () => selector(voice.getState()),
  );
}
