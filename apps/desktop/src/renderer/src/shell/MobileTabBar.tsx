import { useEffect, useState } from 'react';
import { useAgentSessionIds } from '../agents/hooks';
import { useLumyBadge, useLumySessionIds } from '../lumy/hooks';
import { useChat } from '../chat/runtime';
import { isWeb } from '../host/web-host';
import { navigate, type Route } from '../router';
import { IconMore } from './icons';
import { activityOf } from './rail-state';
import { ACTIVE, WEB_HIDDEN } from './Sidebar';

/** Entrées toujours visibles dans la barre du bas ; les autres passent dans « Plus ». */
const PRIMARY: Route[] = ['chat', 'code', 'projects', 'agents'];

function Badge({ route }: { route: Route }) {
  const sessions = useChat((s) => s.sessions);
  const agentSessions = useAgentSessionIds();
  const lumySessions = useLumySessionIds();
  const lumyBadge = useLumyBadge();
  const activity = activityOf(Object.values(sessions), route, agentSessions, lumySessions);
  const waiting = route === 'lumy' ? lumyBadge.waiting : activity.waiting;
  const working = route === 'lumy' ? (lumyBadge.working ? 1 : 0) : activity.working;
  if (waiting > 0)
    return (
      <span
        title={`${waiting} en attente de ta réponse`}
        className="grid min-w-4 place-items-center rounded-full bg-warn px-1 text-[10px] leading-4 font-semibold text-bg"
      >
        {waiting}
      </span>
    );
  if (working > 0) return <span className="size-2 animate-pulse rounded-full bg-accent" />;
  return null;
}

/**
 * Navigation mobile (< 768 px) : barre d'onglets en bas de l'écran, à portée de pouce, qui remplace le rail latéral.
 * Respecte la zone sûre des téléphones à encoche / barre de geste (`env(safe-area-inset-bottom)`).
 */
export function MobileTabBar({ route }: { route: Route }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const visible = ACTIVE.filter((it) => !(isWeb() && WEB_HIDDEN.has(it.id)));
  const primary = visible.filter((it) => PRIMARY.includes(it.id));
  const more = visible.filter((it) => !PRIMARY.includes(it.id));
  const moreActive = more.some((it) => it.id === route);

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
  ) => (
    <button
      key={id}
      type="button"
      data-testid={`mobile-tab-${id}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium transition [&_svg]:size-[22px] ${
        active ? 'text-accent' : 'text-fg-2 active:text-fg'
      }`}
    >
      {active && (
        <span
          aria-hidden
          className="absolute top-0 h-0.5 w-8 rounded-full bg-accent shadow-accent"
        />
      )}
      {icon}
      <span>{label}</span>
      <span className="pointer-events-none absolute top-1.5 left-1/2 ml-2">
        {id !== 'more' && <Badge route={id} />}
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
            aria-label="Plus de pages"
            onClick={(e) => e.stopPropagation()}
            className="lumio-pop absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-line-strong bg-panel px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+4.5rem)] shadow-[var(--shadow-pop)]"
          >
            <div aria-hidden className="mx-auto mb-2 h-1 w-10 rounded-full bg-line-strong" />
            <ul className="grid grid-cols-1 gap-1">
              {more.map((it) => (
                <li key={it.id}>
                  <button
                    type="button"
                    data-testid={`mobile-tab-${it.id}`}
                    aria-current={route === it.id ? 'page' : undefined}
                    onClick={() => go(it.id)}
                    className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition [&_svg]:size-5 ${
                      route === it.id ? 'bg-panel-3 text-fg' : 'text-fg-2 active:bg-panel-3'
                    }`}
                  >
                    <span className={route === it.id ? 'text-accent' : ''}>{it.icon}</span>
                    <span className="flex-1">{it.label}</span>
                    <Badge route={it.id} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <nav
        aria-label="Fonctionnalités"
        data-testid="mobile-tabbar"
        className="relative z-50 flex shrink-0 border-t border-line bg-panel-2 pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {primary.map((it) =>
          tab(it.id, it.label, it.icon, route === it.id && !moreOpen, () => go(it.id)),
        )}
        {more.length > 0 &&
          tab('more', 'Plus', <IconMore />, moreActive || moreOpen, () => setMoreOpen((o) => !o))}
      </nav>
    </>
  );
}
