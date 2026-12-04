import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initTheme } from './app/theme';
import { LoginPage } from './host/LoginPage';
import { WebUnauthorized, fetchBootstrap, installWebHost } from './host/web-host';
import './app.css';

initTheme();

const root = createRoot(document.getElementById('root')!);
const renderApp = () =>
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

/** Interface web (pas de preload Electron) : connexion d'abord, puis l'app branchée sur le cœur de la page. */
async function startWeb(): Promise<void> {
  try {
    const boot = await fetchBootstrap();
    installWebHost(boot.version);
    renderApp();
  } catch (e) {
    if (!(e instanceof WebUnauthorized)) {
      root.render(
        <main className="flex h-screen items-center justify-center bg-bg text-sm text-fg-2">
          Le serveur Lumio est injoignable ({e instanceof Error ? e.message : String(e)}).
        </main>,
      );
      return;
    }
    root.render(<LoginPage onLoggedIn={() => void startWeb()} />);
  }
}

if (window.lumio) renderApp();
else void startWeb();
