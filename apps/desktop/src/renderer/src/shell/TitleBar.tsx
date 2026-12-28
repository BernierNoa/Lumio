import { Kbd, Logo } from '@lumio/ui';
import { useAgentSessionIds } from '../agents/hooks';
import { useChat, useRuntime } from '../chat/runtime';
import { isWeb } from '../host/web-host';
import { useLumyBadge, useLumySessionIds } from '../lumy/hooks';
import { MachineSwitcher } from '../remote/MachineSwitcher';
import { navigate, type Route } from '../router';
import { displayKeys } from '../shortcuts';
import { usePendingApprovals } from '../workflows/hooks';
import { IconArrowLeft, IconPlus, IconSearch } from './icons';
import { MASTER_DETAIL, setMobilePane, useMobilePane } from './mobile';
import { activityOf } from './rail-state';

const ROUTE_LABEL: Record<Route, string> = {
  chat: 'Chat',
  projects: 'Projets',
  code: 'Code',
  lumy: 'Lumy',
  agents: 'Agents',
  workflows: 'Workflows',
  artifacts: 'Artéfacts',
  memory: 'Mémoire',
  tools: 'MCP & Skills',
  browser: 'Navigateur',
  usage: 'Quotas',
  servers: 'Serveurs',
  settings: 'Réglages',
  design: 'Design',
};

/**
 * Barre de titre native unifiée (44 px) : logo, sélecteur de machine, contexte actif,
 * barre Spotlight (Ctrl+K), indicateur d'activité globale et action rapide.
 * Respecte `env(titlebar-area-width)` pour les boutons natifs Windows/Linux et les feux tricolores macOS.
 */
export function TitleBar({ route }: { route: Route }) {
  const { store, controller } = useRuntime();
  const sessions = useChat((s) => s.sessions);
  const agentSessions = useAgentSessionIds();
  const lumySessions = useLumySessionIds();
  const lumyBadge = useLumyBadge();
  const pendingApprovals = usePendingApprovals();
  const pane = useMobilePane(route);
  const listName = MASTER_DETAIL[route];
  const back = listName && pane === 'detail';

  // Version web (navigateur / PWA) : pas de barre de titre (le navigateur a la sienne).
  if (isWeb() && !back) return null;
  const platform = window.lumio?.platform ?? 'linux';

  const list = Object.values(sessions);
  const chatAct = activityOf(list, 'chat', agentSessions, lumySessions);
  const codeAct = activityOf(list, 'code', agentSessions, lumySessions);
  const agentAct = activityOf(list, 'agents', agentSessions, lumySessions);
  const totalWaiting =
    chatAct.waiting + codeAct.waiting + agentAct.waiting + lumyBadge.waiting + pendingApprovals;
  const totalWorking =
    chatAct.working + codeAct.working + agentAct.working + (lumyBadge.working ? 1 : 0);

  const jumpToActivity = () => {
    if (lumyBadge.waiting > 0) return navigate('lumy');
    if (pendingApprovals > 0) return navigate('workflows');
    if (codeAct.waiting > 0 || codeAct.working > 0) return navigate('code');
    if (agentAct.waiting > 0 || agentAct.working > 0) return navigate('agents');
    if (chatAct.waiting > 0 || chatAct.working > 0) return navigate('chat');
    if (lumyBadge.working) return navigate('lumy');
  };

  const quickNew = () => {
    if (route === 'code') {
      const s = store.getState();
      const cur = s.selectedCodeId ? s.sessions[s.selectedCodeId] : undefined;
      const projectId = cur?.projectId ?? Object.values(s.projects)[0]?.id;
      if (projectId) void controller.newCodeSession(projectId);
      else
        store.actions.addNotice('request', 'Ajoute d’abord un dossier comme projet (onglet Code).');
      return;
    }
    navigate('chat');
    controller.newChat();
  };

  return (
    <header
      className={`flex h-11 shrink-0 items-center bg-panel-2 select-none max-md:box-content max-md:h-12 max-md:border-b max-md:border-line/80 max-md:pt-[env(safe-area-inset-top)] ${isWeb() ? 'md:hidden' : ''}`}
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div
        className="flex min-w-0 items-center gap-2 pr-3 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,26rem)_minmax(0,1fr)]"
        style={{
          width: 'env(titlebar-area-width, 100%)',
          paddingLeft: !isWeb() && platform === 'darwin' ? 80 : 14,
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          {back && (
            <button
              type="button"
              data-testid="mobile-back"
              onClick={() => setMobilePane(route, 'list')}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              className="-ml-1 flex min-h-11 items-center gap-1 rounded-lg pr-3 pl-1 text-[15px] font-medium text-accent active:bg-panel-3 md:hidden [&_svg]:size-5"
            >
              <IconArrowLeft />
              {listName}
            </button>
          )}
          <Logo size={19} className={back ? 'max-md:hidden' : undefined} />
          {!isWeb() && (
            <>
              <span aria-hidden className="hidden h-3.5 w-px bg-line-strong/70 md:inline-block" />
              <MachineSwitcher />
              <span
                aria-hidden
                className="hidden items-center truncate rounded-md bg-panel/80 px-2 py-0.5 text-[11px] font-medium text-fg-2 ring-1 ring-inset ring-line/80 lg:inline-flex"
              >
                {ROUTE_LABEL[route]}
              </span>
            </>
          )}
        </div>

        {!isWeb() && (
          <button
            type="button"
            onClick={() => store.actions.setOverlay('palette')}
            aria-label="Ouvrir la recherche et la palette de commandes"
            title="Rechercher ou lancer une commande (Ctrl+K)"
            data-testid="titlebar-search"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            className="hidden h-7.5 w-full items-center gap-2.5 rounded-[10px] border border-line/85 bg-panel/85 px-3 text-xs text-fg-2 transition hover:border-line-strong hover:bg-panel hover:text-fg md:flex [&_svg]:size-3.5"
          >
            <IconSearch />
            <span className="min-w-0 flex-1 truncate text-left">
              Rechercher, lancer une commande…
            </span>
            <Kbd className="h-4.5 border-line-strong/70 bg-panel-2 px-1.5 text-[10px]">
              {displayKeys('Ctrl+K', platform)}
            </Kbd>
          </button>
        )}

        {!isWeb() && (
          <div
            className="hidden shrink-0 items-center justify-end gap-1.5 md:flex"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            {(totalWaiting > 0 || totalWorking > 0) && (
              <button
                type="button"
                onClick={jumpToActivity}
                title={
                  totalWaiting > 0
                    ? `${totalWaiting} en attente de ta réponse`
                    : `${totalWorking} tâche${totalWorking > 1 ? 's' : ''} en cours`
                }
                className={`inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium tabular-nums transition ${
                  totalWaiting > 0
                    ? 'bg-warn/15 text-warn ring-1 ring-inset ring-warn/35 hover:bg-warn/20'
                    : 'bg-accent/14 text-accent ring-1 ring-inset ring-accent/30 hover:bg-accent/20'
                }`}
              >
                <span
                  aria-hidden
                  className={`size-1.5 rounded-full ${totalWaiting > 0 ? 'bg-warn' : 'thinking-dot bg-accent'}`}
                />
                {totalWaiting > 0
                  ? `${totalWaiting} à valider`
                  : `${totalWorking} en cours`}
              </button>
            )}
            <button
              type="button"
              onClick={quickNew}
              aria-label={route === 'code' ? 'Nouvelle session de code' : 'Nouvelle conversation'}
              title={`${route === 'code' ? 'Nouvelle session' : 'Nouveau chat'} (${displayKeys('Ctrl+N', platform)})`}
              className="flex size-7 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg [&_svg]:size-4"
            >
              <IconPlus />
            </button>
            <button
              type="button"
              onClick={() => store.actions.setOverlay('help')}
              aria-label="Raccourcis clavier"
              title={`Raccourcis clavier (${displayKeys('Ctrl+/', platform)})`}
              className="flex size-7 items-center justify-center rounded-lg font-mono text-xs font-medium text-fg-2 transition hover:bg-panel-3 hover:text-fg"
            >
              ?
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
