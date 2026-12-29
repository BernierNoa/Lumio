import { HOME_TERMINAL_ID } from '@lumio/protocol';
import { Button, Logo } from '@lumio/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { ProviderLogo } from './BrandLogo';
import { CopyCommand } from '../chat/ErrorCards';
import { useChat, useRuntime } from '../chat/runtime';
import { TerminalPanel } from '../code/panel/TerminalPanel';
import { PROVIDER_INFO } from './providers-ui';
import { welcomeView } from './welcome-logic';

/**
 * Accueil sobre : vérifie que Claude Code est utilisable et connecté (le cœur lance le binaire officiel ;
 * Lumio ne lit ni ne stocke aucun identifiant). Remplace Chat et Code tant que ce n'est pas le cas.
 */
/** Vérifie Claude Code dès que le cœur répond (quel que soit l'onglet affiché). Monté une fois dans l'app. */
export function ClaudeWatcher() {
  const { app } = useRuntime();
  const link = useChat((s) => s.link);
  const claude = useChat((s) => s.claude);
  const providersLoaded = useChat((s) => s.providersLoaded);
  useEffect(() => {
    if (link === 'open' && claude.phase === 'unknown') void app.checkClaude();
    if (link === 'open' && !providersLoaded) void app.checkProviders();
  }, [link, claude.phase, providersLoaded, app]);
  return null;
}

export function WelcomeGate({ children }: { children: ReactNode }) {
  const { app } = useRuntime();
  const link = useChat((s) => s.link);
  const coreState = useChat((s) => s.core?.state);
  const claude = useChat((s) => s.claude);
  const otherReady = useChat((s) =>
    s.providers.some(
      (p) =>
        p.provider !== 'claude' &&
        p.state === 'ok' &&
        s.settings.enabledProviders?.[p.provider] !== false,
    ),
  );
  const view = welcomeView(link, coreState, claude, otherReady);

  const failing = claude.phase === 'done' && claude.check.state !== 'ok';
  useEffect(() => {
    if (!failing) return;
    const onFocus = () => void app.checkClaude();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [failing, app]);

  if (view.kind === 'hidden') return <>{children}</>;
  return <Welcome view={view} />;
}

function Welcome({ view }: { view: Exclude<ReturnType<typeof welcomeView>, { kind: 'hidden' }> }) {
  const { app } = useRuntime();
  const [terminal, setTerminal] = useState(false);

  if (view.kind === 'checking') {
    return (
      <main
        className="flex min-w-0 flex-1 flex-col items-center justify-center gap-4 bg-bg"
        data-testid="welcome-checking"
        aria-busy="true"
      >
        <Logo size={40} />
        <p role="status" className="flex items-center gap-2 text-sm text-fg-2">
          <span className="thinking-dot size-2 rounded-full bg-accent" />
          Vérification de Claude Code…
        </p>
      </main>
    );
  }

  const { check } = view;
  const notFound = check.state === 'not_found';
  return (
    <main
      className="flex min-w-0 flex-1 flex-col items-center overflow-y-auto bg-bg px-6 py-12 max-md:p-4 max-md:pt-[max(1.5rem,env(safe-area-inset-top))]"
      data-testid="welcome"
      aria-label="Bienvenue dans Lumio"
    >
      <div className="w-full max-w-xl">
        <div className="flex items-center gap-3">
          <Logo size={36} />
        </div>
        <h1 className="mt-6 text-xl font-semibold">
          {notFound
            ? 'Claude Code est introuvable'
            : check.state === 'error'
              ? 'Impossible de vérifier Claude Code'
              : 'Connecte Claude Code pour commencer'}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-fg-2">
          Lumio pilote Claude Code avec <strong className="text-fg">ton abonnement</strong> : pas de
          clé API.
          {check.state === 'not_logged_in' &&
            ' Claude Code n’est pas encore connecté sur cet ordinateur.'}
        </p>

        <ProvidersStatusList />
        {check.state === 'not_logged_in' && (
          <ol className="mt-5 space-y-4 text-sm" data-testid="welcome-steps">
            <li>
              <span className="font-medium">1. Ouvre le terminal de Lumio</span>
              <span className="text-fg-2">
                {' '}
                — bouton ci-dessous : la commande <code className="font-mono">claude</code> y est
                déjà disponible (Lumio embarque Claude Code, inutile de l’installer à part).
              </span>
            </li>
            <li>
              <span className="font-medium">2. Lance la connexion</span>
              <CopyCommand command="claude login" />
            </li>
            <li>
              <span className="font-medium">3. Reviens ici</span>
              <span className="text-fg-2">
                {' '}
                — Lumio revérifie automatiquement dès que la fenêtre reprend le focus.
              </span>
            </li>
          </ol>
        )}
        {(notFound || check.state === 'error') && (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-danger/50 px-3 py-2 text-sm text-danger"
            data-testid="welcome-problem"
          >
            {check.message ??
              'Claude Code est introuvable. Réinstalle Lumio, ou installe Claude Code puis relance l’application.'}
          </p>
        )}

        <div className="mt-6 flex flex-wrap gap-2">
          <Button
            variant="ghost"
            onClick={() => setTerminal((t) => !t)}
            data-testid="welcome-terminal"
            className="max-md:min-h-11"
          >
            {terminal ? 'Masquer le terminal' : 'Ouvrir le terminal'}
          </Button>
          <Button
            onClick={() => {
              void app.checkClaude();
              void app.checkProviders(true);
            }}
            disabled={view.rechecking}
            data-testid="welcome-recheck"
            className="max-md:min-h-11"
          >
            {view.rechecking ? 'Vérification…' : 'Revérifier'}
          </Button>
        </div>

        {terminal && (
          <div
            className="mt-4 h-64 overflow-hidden rounded-xl border border-line bg-bg"
            data-testid="welcome-terminal-box"
          >
            <TerminalPanel projectId={HOME_TERMINAL_ID} visible />
          </div>
        )}

        <p className="mt-8 text-xs leading-relaxed text-fg-2">
          Lumio ne lit, ne copie et ne stocke jamais tes identifiants Claude : elle constate
          seulement que Claude Code fonctionne, en le lançant comme tu le ferais toi-même.
        </p>
      </div>
    </main>
  );
}

function ProvidersStatusList() {
  const providers = useChat((s) => s.providers);
  if (providers.length === 0) return null;
  return (
    <div
      className="mt-5 space-y-2 rounded-xl border border-line bg-panel p-3"
      data-testid="welcome-providers"
    >
      <p className="text-xs font-medium text-fg-2">État des CLI détectés</p>
      {providers.map((p) => {
        const info = PROVIDER_INFO[p.provider];
        const stateLabel =
          p.state === 'ok'
            ? `Connecté${p.version ? ` (${p.version})` : ''}`
            : p.state === 'not_found'
              ? p.provider === 'ollama'
                ? 'Arrêté / non installé'
                : 'Non installé'
              : p.provider === 'ollama' && p.state === 'error'
                ? 'Aucun modèle installé'
                : 'Non connecté';
        const tone =
          p.state === 'ok' ? 'text-ok' : p.state === 'not_found' ? 'text-fg-2' : 'text-warn';
        return (
          <div key={p.provider} className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-2 text-fg">
              <ProviderLogo provider={p.provider} className="size-4" />
              {info.name} ({info.vendor})
            </span>
            <span className={tone}>
              {stateLabel}
              {p.state !== 'ok' && (
                <code className="ml-2 rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-fg-2">
                  {p.loginCommand}
                </code>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
