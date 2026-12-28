import { Kbd, Logo } from '@lumio/ui';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useAgentSessionIds } from '../agents/hooks';
import { useChat, useRuntime } from '../chat/runtime';
import { isWeb } from '../host/web-host';
import { useLumyBadge, useLumySessionIds } from '../lumy/hooks';
import { MachineSwitcher } from '../remote/MachineSwitcher';
import { navigate, type Route } from '../router';
import { displayKeys, keysOfRoute } from '../shortcuts';
import { usePendingApprovals } from '../workflows/hooks';
import {
  IconArrowLeft,
  IconChevron,
  IconGrid,
  IconSearch,
  IconSettings,
} from './icons';
import { MASTER_DETAIL, setMobilePane, useMobilePane } from './mobile';
import { activityOf } from './rail-state';
import { ACTIVE, WEB_HIDDEN } from './Sidebar';

/** Les 5 espaces principaux directement accessibles dans le dock de navigation supérieur. */
const PRIMARY_ROUTES: Route[] = ['chat', 'projects', 'code', 'lumy', 'agents'];

/** Outils et vues secondaires accessibles depuis le lanceur Bento « Outils ». */
const TOOL_META: Partial<Record<Route, string>> = {
  workflows: 'Automatisations, cron & validations',
  artifacts: 'Pages HTML, SVG et Markdown',
  memory: 'Souvenirs, contexte & simulateur',
  tools: 'Serveurs MCP et skills Claude',
  browser: 'Navigateur pilotable par l’agent',
  usage: 'Quotas CLI et consommation tokens',
  servers: 'Connexions SSH & VPS distants',
};

function onNavKey(e: KeyboardEvent<HTMLElement>): void {
  const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const items = [
    ...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-nav-item]:not(:disabled)'),
  ];
  if (items.length === 0) return;
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? items.length - 1
        : e.key === 'ArrowRight' || e.key === 'ArrowDown'
          ? (i + 1) % items.length
          : (i - 1 + items.length) % items.length;
  e.preventDefault();
  items[next]?.focus();
}

/**
 * Barre de commande supérieure unifiée (52 px) : remplace l'ancien rail latéral de 13 icônes.
 * Gauche : marque + sélecteur de machine.
 * Centre : dock segmenté des 5 espaces principaux + lanceur Bento « Outils ».
 * Droite : recherche Spotlight (Ctrl+K), activité globale en direct et Réglages (Ctrl+,).
 */
export function TitleBar({ route }: { route: Route }) {
  const { store } = useRuntime();
  const sessions = useChat((s) => s.sessions);
  const agentSessions = useAgentSessionIds();
  const lumySessions = useLumySessionIds();
  const lumyBadge = useLumyBadge();
  const pendingApprovals = usePendingApprovals();
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement>(null);

  const pane = useMobilePane(route);
  const listName = MASTER_DETAIL[route];
  const back = listName && pane === 'detail';
  const web = isWeb();
  const platform = window.lumio?.platform ?? 'linux';

  useEffect(() => {
    if (!toolsOpen) return;
    const away = (e: MouseEvent) => {
      if (!toolsRef.current?.contains(e.target as Node)) setToolsOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setToolsOpen(false);
    };
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', onKey);
    };
  }, [toolsOpen]);

  const list = Object.values(sessions);
  const visible = ACTIVE.filter((it) => !(web && WEB_HIDDEN.has(it.id)));
  const primary = visible.filter((it) => PRIMARY_ROUTES.includes(it.id));
  const secondary = visible.filter((it) => !PRIMARY_ROUTES.includes(it.id) && it.id !== 'settings');
  const activeSecondary = secondary.find((it) => it.id === route);

  const routeBadge = (id: Route) => {
    const act = activityOf(list, id, agentSessions, lumySessions);
    const waiting =
      id === 'lumy' ? lumyBadge.waiting : act.waiting + (id === 'workflows' ? pendingApprovals : 0);
    const working = id === 'lumy' ? (lumyBadge.working ? 1 : 0) : act.working;
    return { waiting, working };
  };

  const secondaryWaiting = secondary.reduce((acc, it) => acc + routeBadge(it.id).waiting, 0);
  const secondaryWorking = secondary.reduce((acc, it) => acc + routeBadge(it.id).working, 0);

  const chatAct = routeBadge('chat');
  const codeAct = routeBadge('code');
  const agentAct = routeBadge('agents');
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

  // En web mobile sans bouton retour, on laisse la MobileTabBar seule.
  if (web && !back) {
    // Sur grand écran web (>= md), on affiche tout de même la barre de navigation supérieure.
  }

  return (
    <header
      className={`relative z-30 flex h-[52px] shrink-0 items-center select-none max-md:box-content max-md:h-12 max-md:border-b max-md:border-line/80 max-md:bg-panel-2 max-md:pt-[env(safe-area-inset-top)] ${web && !back ? 'max-md:hidden' : ''}`}
      style={!web ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties) : undefined}
    >
      <div
        className="flex min-w-0 items-center gap-2 pr-3 md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
        style={{
          width: !web ? 'env(titlebar-area-width, 100%)' : '100%',
          paddingLeft: !web && platform === 'darwin' ? 82 : 16,
        }}
      >
        {/* Gauche : retour mobile, marque Lumio, sélecteur de machine */}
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
          <Logo size={21} className={back ? 'max-md:hidden' : undefined} />
          {!web && (
            <>
              <span aria-hidden className="hidden h-4 w-px bg-line-strong/60 md:inline-block" />
              <MachineSwitcher />
            </>
          )}
        </div>

        {/* Centre : Dock segmenté des 5 espaces + lanceur Bento « Outils » */}
        <nav
          aria-label="Fonctionnalités"
          data-testid="desktop-nav"
          onKeyDown={onNavKey}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className="hidden items-center gap-0.5 rounded-full border border-line/85 bg-panel/80 p-1 shadow-[var(--shadow-card)] backdrop-blur-md md:flex"
        >
          {primary.map((it) => {
            const active = route === it.id;
            const { waiting, working } = routeBadge(it.id);
            const keys = keysOfRoute(it.id);
            const hint = keys ? displayKeys(keys, platform) : '';
            return (
              <button
                key={it.id}
                type="button"
                data-nav-item="true"
                aria-current={active ? 'page' : undefined}
                title={`${it.label}${hint ? ` · ${hint}` : ''}`}
                onClick={() => {
                  setToolsOpen(false);
                  navigate(it.id);
                }}
                className={`relative inline-flex h-7.5 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition-all [&_svg]:size-[15px] ${
                  active
                    ? 'bg-accent/18 text-fg ring-1 ring-inset ring-accent/35'
                    : 'text-fg-2 hover:bg-panel-3/70 hover:text-fg'
                }`}
              >
                <span aria-hidden className={active ? 'text-accent' : 'text-fg-2'}>
                  {it.icon}
                </span>
                <span>{it.label}</span>
                {waiting > 0 ? (
                  <span
                    data-testid={`rail-waiting-${it.id}`}
                    className="grid min-w-4 place-items-center rounded-full bg-warn px-1 text-[10px] leading-4 font-semibold text-ink tabular-nums"
                  >
                    {waiting}
                  </span>
                ) : working > 0 ? (
                  <span
                    data-testid={`rail-working-${it.id}`}
                    className="thinking-dot size-1.5 rounded-full bg-accent"
                  />
                ) : null}
              </button>
            );
          })}

          <span aria-hidden className="mx-0.5 h-4 w-px bg-line/85" />

          {/* Lanceur Bento « Outils » pour les vues secondaires */}
          <div ref={toolsRef} className="relative">
            <button
              type="button"
              data-nav-item="true"
              data-testid="tools-launcher"
              aria-haspopup="menu"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen((o) => !o)}
              className={`inline-flex h-7.5 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition-all [&_svg]:size-[14px] ${
                activeSecondary || toolsOpen
                  ? 'bg-accent/18 text-fg ring-1 ring-inset ring-accent/35'
                  : 'text-fg-2 hover:bg-panel-3/70 hover:text-fg'
              }`}
            >
              <span aria-hidden className={activeSecondary ? 'text-accent' : 'text-fg-2'}>
                {activeSecondary ? activeSecondary.icon : <IconGrid />}
              </span>
              <span>{activeSecondary ? activeSecondary.label : 'Outils'}</span>
              {secondaryWaiting > 0 ? (
                <span className="grid min-w-4 place-items-center rounded-full bg-warn px-1 text-[10px] leading-4 font-semibold text-ink tabular-nums">
                  {secondaryWaiting}
                </span>
              ) : secondaryWorking > 0 ? (
                <span className="thinking-dot size-1.5 rounded-full bg-accent" />
              ) : null}
              <span
                aria-hidden
                className={`flex text-fg-2 transition-transform ${toolsOpen ? '-rotate-90' : 'rotate-90'}`}
              >
                <IconChevron />
              </span>
            </button>

            {toolsOpen && (
              <div
                role="menu"
                aria-label="Outils et modules"
                data-testid="tools-popover"
                className="lumio-pop absolute top-11 left-1/2 z-50 w-[440px] -translate-x-1/2 rounded-2xl border border-line-strong bg-panel p-2.5 shadow-[var(--shadow-pop)]"
              >
                <div className="mb-2 flex items-center justify-between px-2 pt-0.5">
                  <span className="text-[11px] font-semibold tracking-[0.06em] text-fg-muted uppercase">
                    Modules &amp; Outils
                  </span>
                  <span className="font-mono text-[10px] text-fg-muted">
                    {displayKeys('Ctrl+K', platform)} pour tout ouvrir
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {secondary.map((it) => {
                    const active = route === it.id;
                    const { waiting, working } = routeBadge(it.id);
                    const keys = keysOfRoute(it.id);
                    return (
                      <button
                        key={it.id}
                        type="button"
                        role="menuitem"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => {
                          setToolsOpen(false);
                          navigate(it.id);
                        }}
                        className={`group flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition ${
                          active
                            ? 'border-accent/40 bg-accent/12 text-fg'
                            : 'border-line/70 bg-panel-2/55 text-fg-2 hover:border-line-strong hover:bg-panel-3/70 hover:text-fg'
                        }`}
                      >
                        <span
                          aria-hidden
                          className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4 ${
                            active
                              ? 'bg-accent/18 text-accent'
                              : 'bg-panel-3/80 text-fg-2 group-hover:text-accent'
                          }`}
                        >
                          {it.icon}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-fg">
                              {it.label}
                            </span>
                            {waiting > 0 ? (
                              <span
                                data-testid={`rail-waiting-${it.id}`}
                                className="grid min-w-4 place-items-center rounded-full bg-warn px-1 text-[10px] leading-4 font-semibold text-ink tabular-nums"
                              >
                                {waiting}
                              </span>
                            ) : working > 0 ? (
                              <span
                                data-testid={`rail-working-${it.id}`}
                                className="thinking-dot size-1.5 rounded-full bg-accent"
                              />
                            ) : keys ? (
                              <Kbd className="h-4 border-line bg-panel px-1 text-[9px]">
                                {displayKeys(keys, platform)}
                              </Kbd>
                            ) : null}
                          </span>
                          <span className="mt-0.5 line-clamp-1 block text-[11px] text-fg-2">
                            {TOOL_META[it.id] ?? ''}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </nav>

        {/* Droite : Spotlight (Ctrl+K), activité globale en direct, Réglages */}
        <div
          className="ml-auto hidden shrink-0 items-center justify-end gap-1.5 md:flex"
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
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold tabular-nums transition ${
                totalWaiting > 0
                  ? 'bg-warn/18 text-warn ring-1 ring-inset ring-warn/35 hover:bg-warn/25'
                  : 'bg-accent/15 text-accent ring-1 ring-inset ring-accent/30 hover:bg-accent/22'
              }`}
            >
              <span
                aria-hidden
                className={`size-1.5 rounded-full ${totalWaiting > 0 ? 'bg-warn' : 'thinking-dot bg-accent'}`}
              />
              {totalWaiting > 0 ? `${totalWaiting} à valider` : `${totalWorking} en cours`}
            </button>
          )}
          <button
            type="button"
            onClick={() => store.actions.setOverlay('palette')}
            aria-label="Ouvrir la recherche et la palette de commandes"
            title={`Rechercher ou lancer une commande (${displayKeys('Ctrl+K', platform)})`}
            data-testid="titlebar-search"
            className="inline-flex h-8 items-center gap-2 rounded-full border border-line/85 bg-panel/80 px-3 text-xs text-fg-2 transition hover:border-line-strong hover:bg-panel-3 hover:text-fg [&_svg]:size-3.5"
          >
            <IconSearch />
            <span className="hidden xl:inline">Rechercher…</span>
            <Kbd className="h-4.5 border-line-strong/70 bg-panel-2 px-1.5 text-[10px]">
              {displayKeys('Ctrl+K', platform)}
            </Kbd>
          </button>
          <button
            type="button"
            onClick={() => {
              setToolsOpen(false);
              navigate('settings');
            }}
            aria-label="Réglages"
            aria-current={route === 'settings' ? 'page' : undefined}
            title={`Réglages (${displayKeys('Ctrl+,', platform)})`}
            data-testid="titlebar-settings"
            className={`flex size-8 items-center justify-center rounded-full border transition [&_svg]:size-4 ${
              route === 'settings'
                ? 'border-accent/45 bg-accent/18 text-accent'
                : 'border-line/85 bg-panel/80 text-fg-2 hover:border-line-strong hover:bg-panel-3 hover:text-fg'
            }`}
          >
            <IconSettings />
          </button>
        </div>
      </div>
    </header>
  );
}
