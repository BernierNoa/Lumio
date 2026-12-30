import { lazy, Suspense, useEffect } from 'react';
import { navigate, useRoute, type Route } from './router';
import { UpdateBanner } from './app/update';
import { TitleBar } from './shell/TitleBar';
import { MobileTabBar } from './shell/MobileTabBar';
import { useTopBarCollapsed } from './shell/topbar-state';
import { useEdgeSwipeBack } from './shell/mobile';
import { isWeb } from './host/web-host';
import { ChatRuntimeProvider, useChat, useRuntime, LUMY_NOTIFICATION } from './chat/runtime';
import { applyTheme } from './app/theme';
import { ChatView } from './chat/ChatView';
import { CodeView } from './code/CodeView';
import { McpSkillsView } from './mcp/McpSkillsView';
import { BrowserSurface } from './browser/BrowserSurface';
import { GlobalShortcuts } from './shell/Overlays';
import { SettingsView } from './app/SettingsView';
import { ClaudeWatcher, WelcomeGate } from './app/WelcomeGate';
import { ServersView } from './remote/ServersView';
import { UsageView } from './usage/UsageView';
import { RemoteFolderPicker } from './remote/RemoteFolderPicker';
import { ProjectsView } from './projects/ProjectsView';
import { AgentsView } from './agents/AgentsView';
import { KanbanView } from './kanban/KanbanView';
import { LumyView } from './lumy/LumyView';
import { LumyCaptureCard } from './lumy/LumyCaptureCard';
import { LumyFloatingOrb } from './lumy/LumyFloatingOrb';
import { MemoryView } from './memory/MemoryView';
import { WorkflowsView } from './workflows/WorkflowsView';
import { ArtifactsView } from './artifacts/ArtifactsView';
import { NotificationToasts } from './app/NotificationToasts';
import { WorktreeMergeModal } from './code/WorktreeMergeModal';

// Page /design : chargée uniquement en développement (code mort éliminé du build).
const DesignPage = import.meta.env.DEV ? lazy(() => import('./pages/Design')) : null;

/** Accent par onglet : Chat & création ambre solaire ; Code & outils techniques azur. */
const ACCENT: Record<Route, 'chat' | 'code'> = {
  chat: 'chat',
  projects: 'chat',
  lumy: 'chat',
  agents: 'chat',
  code: 'code',
  kanban: 'code',
  browser: 'code',
  tools: 'code',
  usage: 'code',
  servers: 'code',
  workflows: 'chat',
  artifacts: 'code',
  memory: 'chat',
  settings: 'chat',
  design: 'chat',
};

/** Synchronise le thème du DOM (et de la fenêtre) avec le réglage persisté dans le cœur. */
function ThemeSync() {
  const theme = useChat((s) => s.settings.theme);
  const loaded = useChat((s) => s.settingsLoaded);
  useEffect(() => {
    if (loaded) applyTheme(theme);
  }, [theme, loaded]);
  return null;
}

/** Tient le store au courant de l'onglet affiché et ouvre la session d'une notification cliquée. */
function TabSync({ route }: { route: Route }) {
  const { store, controller, agents } = useRuntime();
  useEffect(() => {
    store.actions.setTab(route);
  }, [store, route]);
  useEffect(
    () =>
      window.lumio.onNotificationClick((sessionId) => {
        if (sessionId === LUMY_NOTIFICATION) return navigate('lumy');
        const agent = Object.values(agents.store.getState().agents).find(
          (a) => a.sessionId === sessionId,
        );
        if (agent) {
          navigate('agents');
          void agents.open(agent.id);
          return;
        }
        navigate('code');
        void controller.selectCode(sessionId);
      }),
    [controller, agents],
  );
  return null;
}

/** Pages plein écran (sans colonne latérale propre) : enveloppées directement dans un panneau Bento flottant. */
const SINGLE_PANE_ROUTES = new Set<Route>([
  'projects',
  'kanban',
  'lumy',
  'memory',
  'usage',
  'servers',
  'browser',
  'design',
]);

export function App() {
  const route = useRoute();
  useEffect(() => {
    document.documentElement.dataset['accent'] = ACCENT[route];
  }, [route]);
  useEdgeSwipeBack(route);

  const singlePane = SINGLE_PANE_ROUTES.has(route);
  const topBarCollapsed = useTopBarCollapsed();
  const webCompactPad = topBarCollapsed && isWeb() ? 'md:pt-2.5' : '';

  return (
    // Le client du core vit toute la durée de l'app : changer d'onglet ne coupe pas le streaming.
    <ChatRuntimeProvider>
      <div className="flex h-full flex-col studio-stage">
        <TitleBar route={route} />
        <UpdateBanner />
        <ThemeSync />
        <TabSync route={route} />
        <GlobalShortcuts route={route} />
        <ClaudeWatcher />
        <div
          className={`flex min-h-0 flex-1 md:px-2.5 md:pb-2.5 ${webCompactPad} ${singlePane ? '' : 'md:gap-2.5'}`}
        >
          {(route === 'chat' || route === 'code') && (
            <WelcomeGate>{route === 'chat' ? <ChatView /> : <CodeView />}</WelcomeGate>
          )}
          {route === 'browser' && (
            <main
              className="studio-pane flex min-w-0 flex-1 flex-col overflow-hidden"
              aria-label="Navigateur"
            >
              <BrowserSurface />
            </main>
          )}
          {route === 'projects' && (
            <div className="studio-pane flex min-h-0 min-w-0 flex-1 overflow-hidden">
              <ProjectsView />
            </div>
          )}
          {route === 'kanban' && (
            <main
              className="studio-pane flex min-h-0 min-w-0 flex-1 overflow-hidden"
              aria-label="Kanban"
            >
              <KanbanView />
            </main>
          )}
          {route === 'lumy' && (
            <div className="studio-pane flex min-h-0 min-w-0 flex-1 overflow-hidden">
              <LumyView />
            </div>
          )}
          {route === 'agents' && <AgentsView />}
          {route === 'workflows' && <WorkflowsView />}
          {route === 'artifacts' && <ArtifactsView />}
          {route === 'memory' && (
            <div className="studio-pane flex min-h-0 min-w-0 flex-1 overflow-hidden">
              <MemoryView />
            </div>
          )}
          {route === 'tools' && <McpSkillsView />}
          {route === 'usage' && (
            <div className="studio-pane flex min-h-0 min-w-0 flex-1 overflow-hidden">
              <UsageView />
            </div>
          )}
          {route === 'servers' && (
            <div className="studio-pane flex min-h-0 min-w-0 flex-1 overflow-hidden">
              <ServersView />
            </div>
          )}
          {route === 'settings' && <SettingsView />}
          {route === 'design' && DesignPage && (
            <div className="studio-pane flex min-h-0 min-w-0 flex-1 overflow-hidden">
              <Suspense fallback={null}>
                <DesignPage />
              </Suspense>
            </div>
          )}
        </div>
        <NotificationToasts />
        <LumyFloatingOrb route={route} />
        <LumyCaptureCard />
        <WorktreeMergeModal />
        <RemoteFolderPicker />
        <MobileTabBar route={route} />
      </div>
    </ChatRuntimeProvider>
  );
}
