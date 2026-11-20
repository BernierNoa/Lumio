import { lazy, Suspense, useEffect } from 'react';
import { useRoute, type Route } from './router';
import { Sidebar } from './shell/Sidebar';
import { TitleBar } from './shell/TitleBar';
import { ChatRuntimeProvider } from './chat/runtime';
import { ChatView } from './chat/ChatView';
import { CodeView, McpView, SettingsView } from './shell/Views';

// Page /design : chargée uniquement en développement (code mort éliminé du build).
const DesignPage = import.meta.env.DEV ? lazy(() => import('./pages/Design')) : null;

/** Accent par onglet : Chat violet ; Code et MCP bleu ; Réglages violet. */
const ACCENT: Record<Route, 'chat' | 'code'> = {
  chat: 'chat',
  code: 'code',
  mcp: 'code',
  settings: 'chat',
  design: 'chat',
};

export function App() {
  const route = useRoute();
  useEffect(() => {
    document.documentElement.dataset['accent'] = ACCENT[route];
  }, [route]);

  return (
    <div className="flex h-full flex-col">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar route={route} />
        {/* Le client du core vit toute la durée de l'app : changer d'onglet ne coupe pas le streaming. */}
        <ChatRuntimeProvider>{route === 'chat' && <ChatView />}</ChatRuntimeProvider>
        {route === 'code' && <CodeView />}
        {route === 'mcp' && <McpView />}
        {route === 'settings' && <SettingsView />}
        {route === 'design' && DesignPage && (
          <Suspense fallback={null}>
            <DesignPage />
          </Suspense>
        )}
      </div>
    </div>
  );
}
