import { lazy, Suspense, useEffect } from 'react';
import { navigate, useRoute, type Route } from './router';
import { Sidebar } from './shell/Sidebar';
import { UpdateBanner } from './app/update';
import { TitleBar } from './shell/TitleBar';
import { MobileTabBar } from './shell/MobileTabBar';
import { ChatRuntimeProvider, useChat, useRuntime } from './chat/runtime';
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
import { LumyView } from './lumy/LumyView';
import { MemoryView } from './memory/MemoryView';
import { WorkflowsView } from './workflows/WorkflowsView';
import { ArtifactsView } from './artifacts/ArtifactsView';
import { NotificationToasts } from './app/NotificationToasts';
import { WorktreeMergeModal } from './code/WorktreeMergeModal';

// Page /design : chargée uniquement en développement (code mort éliminé du build).
const DesignPage = import.meta.env.DEV ? lazy(() => import('./pages/Design')) : null;

/** Accent par onglet : Chat & création ambre ; Code & outils techniques azur. */
const ACCENT: Record<Route, 'chat' | 'code'> = {
  chat: 'chat',
  projects: 'chat',
  lumy: 'chat',
  agents: 'chat',
  code: 'code',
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

export function App() {
  const route = useRoute();
  useEffect(() => {
    document.documentElement.dataset['accent'] = ACCENT[route];
  }, [route]);

  return (
    // Le client du core vit toute la durée de l'app : changer d'onglet ne coupe pas le streaming.
    <ChatRuntimeProvider>
      <div className="flex h-full flex-col bg-panel-2">
        <TitleBar route={route} />
        <UpdateBanner />
        <div className="flex min-h-0 flex-1">
          <Sidebar route={route} />
          <ThemeSync />
          <TabSync route={route} />
          <GlobalShortcuts route={route} />
          <ClaudeWatcher />
          {/* Canevas de travail enchâssé dans le cadre chrome (desktop) ; bord à bord sur mobile. */}
          <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-bg md:mr-2 md:mb-2 md:rounded-2xl md:border md:border-line/90 md:shadow-[var(--shadow-canvas)]">
            {(route === 'chat' || route === 'code') && (
              <WelcomeGate>{route === 'chat' ? <ChatView /> : <CodeView />}</WelcomeGate>
            )}
            {route === 'browser' && (
              <main className="flex min-w-0 flex-1 flex-col bg-bg" aria-label="Navigateur">
                <BrowserSurface />
              </main>
            )}
            {route === 'projects' && <ProjectsView />}
            {route === 'lumy' && <LumyView />}
            {route === 'agents' && <AgentsView />}
            {route === 'workflows' && <WorkflowsView />}
            {route === 'artifacts' && <ArtifactsView />}
            {route === 'memory' && <MemoryView />}
            {route === 'tools' && <McpSkillsView />}
            {route === 'usage' && <UsageView />}
            {route === 'servers' && <ServersView />}
            {route === 'settings' && <SettingsView />}
            {route === 'design' && DesignPage && (
              <Suspense fallback={null}>
                <DesignPage />
              </Suspense>
            )}
          </div>
          <NotificationToasts />
          <WorktreeMergeModal />
          <RemoteFolderPicker />
        </div>
        <MobileTabBar route={route} />
      </div>
    </ChatRuntimeProvider>
  );
}
