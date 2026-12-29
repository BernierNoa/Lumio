import { useEffect, useState } from 'react';
import { useAgentSessionIds } from '../agents/hooks';
import { useLumyBadge, useLumySessionIds } from '../lumy/hooks';
import { useChat, useRuntime } from '../chat/runtime';
import { isWeb } from '../host/web-host';
import { usePendingApprovals } from '../workflows/hooks';
import { navigate, type Route } from '../router';
import { IconMore, IconSearch } from './icons';
import { MASTER_DETAIL, setMobilePane, useSwipeToDismiss } from './mobile';
import { activityOf } from './rail-state';
import { ACTIVE, WEB_HIDDEN } from './Sidebar';

/** Entrées toujours visibles dans la barre du bas ; les autres passent dans « Plus ». */
const PRIMARY: Route[] = ['chat', 'lumy', 'code', 'agents'];

/** Hauteur approximative de la barre d'onglets, au-delà de laquelle un écart de viewport signale le clavier. */
const KEYBOARD_THRESHOLD_PX = 150;

type Activity = { waiting: number; working: number };

/**
 * Activité d'une page : validations en attente (prioritaires) et travail en cours. Les workflows comptent
 * leurs validations humaines ; Lumy utilise son propre compteur.
 */
function routeActivity(
  route: Route,
  sessions: ReadonlyArray<{ id?: string; kind: string; status: string }>,
  agentSessions: ReadonlySet<string>,
  lumySessions: ReadonlySet<string>,
  lumyBadge: { waiting: number; working: boolean },
  pendingApprovals: number,
): Activity {
  if (route === 'lumy') return { waiting: lumyBadge.waiting, working: lumyBadge.working ? 1 : 0 };
  const activity = activityOf(sessions, route, agentSessions, lumySessions);
  return {
    waiting: activity.waiting + (route === 'workflows' ? pendingApprovals : 0),
    working: activity.working,
  };
}

function BadgeCount({ waiting, working }: Activity) {
  if (waiting > 0)
    return (
      <span
        title={`${waiting} en attente de ta réponse`}
        className="grid min-w-4 place-items-center rounded-full bg-warn px-1 text-[10px] leading-4 font-semibold text-ink"
      >
        {waiting}
      </span>
    );
  if (working > 0) return <span className="size-2 animate-pulse rounded-full bg-accent" />;
  return null;
}

/**
 * `true` quand le clavier virtuel semble ouvert : le viewport visuel est nettement plus court que la fenêtre
 * ET le focus est dans un champ éditable. Sans `visualViewport` (jsdom, anciens navigateurs), reste `false`.
 */
function useVirtualKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return;
    const isEditable = (el: Element | null): boolean =>
      !!el &&
      (el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        (el as HTMLElement).isContentEditable ||
        el.getAttribute('contenteditable') === 'true');
    const update = () =>
      setOpen(
        window.innerHeight - vv.height > KEYBOARD_THRESHOLD_PX && isEditable(document.activeElement),
      );
    update();
    vv.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      vv.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
    };
  }, []);
  return open;
}

/**
 * Navigation mobile (< 768 px) : barre d'onglets en bas de l'écran, à portée de pouce, qui remplace le rail latéral.
 * Respecte la zone sûre des téléphones à encoche / barre de geste (`env(safe-area-inset-bottom)`).
 */
export function MobileTabBar({ route }: { route: Route }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const keyboardOpen = useVirtualKeyboardOpen();
  const { store } = useRuntime();
  const sheet = useSwipeToDismiss(() => setMoreOpen(false));
  const sessions = useChat((s) => s.sessions);
  const list = Object.values(sessions);
  const agentSessions = useAgentSessionIds();
  const lumySessions = useLumySessionIds();
  const lumyBadge = useLumyBadge();
  const pendingApprovals = usePendingApprovals();

  const visible = ACTIVE.filter((it) => !(isWeb() && WEB_HIDDEN.has(it.id)));
  const primary = visible.filter((it) => PRIMARY.includes(it.id));
  const more = visible.filter((it) => !PRIMARY.includes(it.id));
  const moreActive = more.some((it) => it.id === route);
  const activityOfRoute = (id: Route) =>
    routeActivity(id, list, agentSessions, lumySessions, lumyBadge, pendingApprovals);

  // Badge agrégé sur « Plus » : somme des pages secondaires.
  const moreActivity = more.reduce<Activity>(
    (acc, it) => {
      const a = activityOfRoute(it.id);
      return { waiting: acc.waiting + a.waiting, working: acc.working + a.working };
    },
    { waiting: 0, working: 0 },
  );

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMoreOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moreOpen]);

  const go = (id: Route) => {
    setMoreOpen(false);
    navigate(id);
  };

  const tab = (
    id: Route | 'more',
    label: string,
    icon: React.ReactNode,
    active: boolean,
    onClick: () => void,
    activity: Activity,
  ) => (
    <button
      key={id}
      type="button"
      data-testid={`mobile-tab-${id}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium transition active:scale-[0.95] [&_svg]:size-[22px] ${
        active ? 'text-accent' : 'text-fg-2 active:text-fg'
      }`}
    >
      {active && (
        <span aria-hidden className="absolute top-0 h-0.5 w-8 rounded-full bg-accent" />
      )}
      {icon}
      <span>{label}</span>
      <span className="pointer-events-none absolute top-1.5 left-1/2 ml-2">
        <BadgeCount {...activity} />
      </span>
    </button>
  );

  return (
    <>
      {moreOpen && (
        <div
          className="lumio-fade fixed inset-0 z-40 bg-bg/70 backdrop-blur-[2px] md:hidden"
          onClick={() => setMoreOpen(false)}
          data-testid="mobile-more-sheet"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Plus de pages"
            onClick={(e) => e.stopPropagation()}
            className="mobile-sheet-in absolute inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto rounded-t-2xl border-t border-line-strong bg-panel px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+4.5rem)] shadow-[var(--shadow-pop)]"
          >
            {/* Le décalage du glisser est appliqué à un wrapper : l'animation d'entrée du sheet le verrouillerait. */}
            <div
              style={{
                transform: sheet.dragY ? `translateY(${sheet.dragY}px)` : undefined,
                transition: sheet.dragging ? 'none' : 'transform 180ms var(--ease-out)',
              }}
            >
              <div
                role="button"
                tabIndex={0}
                aria-label="Fermer le menu"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setMoreOpen(false);
                  }
                }}
                {...sheet.handlers}
                className="touch-none mx-auto mb-2 flex h-6 w-16 items-center justify-center"
              >
                <span aria-hidden className="h-1 w-10 rounded-full bg-line-strong" />
              </div>
              <button
                type="button"
                data-testid="mobile-more-search"
                onClick={() => {
                  setMoreOpen(false);
                  store.actions.setOverlay('palette');
                }}
                className="mb-2 flex min-h-11 w-full items-center gap-3 rounded-xl border border-line/80 bg-panel-2/60 px-3 text-left text-[15px] text-fg-2 transition active:scale-[0.98] active:bg-panel-3 [&_svg]:size-5"
              >
                <IconSearch />
                <span className="flex-1">Rechercher ou commande…</span>
              </button>
              <ul className="grid grid-cols-2 gap-2">
                {more.map((it) => {
                  const current = route === it.id;
                  return (
                    <li key={it.id}>
                      <button
                        type="button"
                        data-testid={`mobile-tab-${it.id}`}
                        aria-current={current ? 'page' : undefined}
                        onClick={() => go(it.id)}
                        className={`relative flex min-h-12 w-full items-center gap-2.5 rounded-xl border px-2.5 text-left text-[14px] font-medium transition active:scale-[0.95] ${
                          current
                            ? 'border-accent/40 bg-accent/12 text-fg'
                            : 'border-line/70 bg-panel-2/55 text-fg-2 active:bg-panel-3'
                        }`}
                      >
                        <span
                          aria-hidden
                          className={`grid size-9 shrink-0 place-items-center rounded-xl [&_svg]:size-[18px] ${
                            current ? 'bg-accent/18 text-accent' : 'bg-panel-3/80 text-fg-2'
                          }`}
                        >
                          {it.icon}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{it.label}</span>
                        <BadgeCount {...activityOfRoute(it.id)} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      )}
      <nav
        aria-label="Fonctionnalités"
        data-testid="mobile-tabbar"
        hidden={keyboardOpen && !moreOpen}
        className="relative z-50 flex shrink-0 border-t border-line bg-panel-2/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      >
        {primary.map((it) =>
          tab(
            it.id,
            it.label,
            it.icon,
            route === it.id && !moreOpen,
            () => {
              // Second appui sur l'onglet actif : retour à la liste racine (comportement iOS).
              if (route === it.id && MASTER_DETAIL[it.id]) setMobilePane(it.id, 'list');
              go(it.id);
            },
            activityOfRoute(it.id),
          ),
        )}
        {more.length > 0 &&
          tab(
            'more',
            'Plus',
            <IconMore />,
            moreActive || moreOpen,
            () => setMoreOpen((o) => !o),
            moreActivity,
          )}
      </nav>
    </>
  );
}
