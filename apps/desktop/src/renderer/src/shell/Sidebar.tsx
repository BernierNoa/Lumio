import { isWeb } from '../host/web-host';
import { SidebarItem, Tooltip } from '@lumio/ui';
import type { KeyboardEvent } from 'react';
import { useChat } from '../chat/runtime';
import { useAgentSessionIds } from '../agents/hooks';
import { useLumyBadge, useLumySessionIds } from '../lumy/hooks';
import { usePendingApprovals } from '../workflows/hooks';
import { navigate, type Route } from '../router';
import { activityOf, toggleRail, useRailExpanded } from './rail-state';
import { displayKeys, keysOfRoute } from '../shortcuts';
import {
  IconBot,
  IconChat,
  IconChevron,
  IconCode,
  IconFlow,
  IconFileText,
  IconFolder,
  IconGauge,
  IconGlobe,
  IconKanban,
  IconLumy,
  IconPlug,
  IconServer,
  IconBrain,
  IconSettings,
} from './icons';

export const ACTIVE: Array<{ id: Route; label: string; icon: React.ReactNode }> = [
  { id: 'chat', label: 'Chat', icon: <IconChat /> },
  { id: 'projects', label: 'Projets', icon: <IconFolder /> },
  { id: 'code', label: 'Code', icon: <IconCode /> },
  { id: 'kanban', label: 'Kanban', icon: <IconKanban /> },
  { id: 'lumy', label: 'Lumy', icon: <IconLumy /> },
  { id: 'agents', label: 'Agents', icon: <IconBot /> },
  { id: 'workflows', label: 'Workflows', icon: <IconFlow /> },
  { id: 'artifacts', label: 'Artéfacts', icon: <IconFileText /> },
  { id: 'memory', label: 'Mémoire', icon: <IconBrain /> },
  { id: 'tools', label: 'MCP & Skills', icon: <IconPlug /> },
  { id: 'browser', label: 'Navigateur', icon: <IconGlobe /> },
  { id: 'usage', label: 'Quotas', icon: <IconGauge /> },
  { id: 'servers', label: 'Serveurs', icon: <IconServer /> },
  { id: 'settings', label: 'Réglages', icon: <IconSettings /> },
];

const WORKSPACE_IDS = new Set<Route>(['chat', 'code', 'projects']);
const AUTONOMY_IDS = new Set<Route>(['kanban', 'lumy', 'agents', 'workflows']);
const LIBRARY_IDS = new Set<Route>(['artifacts', 'memory', 'tools', 'browser']);
const SYSTEM_IDS = new Set<Route>(['usage', 'servers', 'settings']);

/** Interface web : pas de navigateur intégré (vue native d'Electron) ni de gestion de serveurs. */
export const WEB_HIDDEN = new Set<Route>(['browser', 'servers']);

/** Navigation au clavier : ↑/↓ entre les entrées actives, Début/Fin aux extrémités (Réglages en bas du rail). */
function onNavKey(e: KeyboardEvent<HTMLElement>): void {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  if (items.length === 0) return;
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? items.length - 1
        : e.key === 'ArrowDown'
          ? (i + 1) % items.length
          : (i - 1 + items.length) % items.length;
  e.preventDefault();
  items[next]?.focus();
}

export function Sidebar({ route }: { route: Route }) {
  const expanded = useRailExpanded();
  const sessions = useChat((s) => s.sessions);
  const list = Object.values(sessions);
  const agentSessions = useAgentSessionIds();
  const lumySessions = useLumySessionIds();
  const lumyBadge = useLumyBadge();
  const pendingApprovals = usePendingApprovals();

  const item = (it: (typeof ACTIVE)[number]) => {
    const keys = keysOfRoute(it.id);
    const hint = keys ? displayKeys(keys, window.lumio.platform) : '';
    const activity = activityOf(list, it.id, agentSessions, lumySessions);
    const waiting =
      it.id === 'lumy'
        ? lumyBadge.waiting
        : activity.waiting + (it.id === 'workflows' ? pendingApprovals : 0);
    const working = it.id === 'lumy' ? (lumyBadge.working ? 1 : 0) : activity.working;
    const badge =
      waiting > 0 ? (
        <span
          data-testid={`rail-waiting-${it.id}`}
          title={`${waiting} en attente de ta réponse`}
          className="grid min-w-4 place-items-center rounded-full bg-warn px-1 text-[10px] leading-4 font-semibold text-ink tabular-nums ring-2 ring-panel-2"
        >
          {waiting}
        </span>
      ) : working > 0 ? (
        <span
          data-testid={`rail-working-${it.id}`}
          title={`${working} en cours`}
          className="thinking-dot size-2 rounded-full bg-accent ring-2 ring-panel-2"
        />
      ) : null;

    const inner = (
      <div key={it.id} className="relative flex w-full items-center justify-center">
        <SidebarItem
          compact={!expanded}
          icon={it.icon}
          label={it.label}
          active={route === it.id}
          onClick={() => navigate(it.id)}
          className={expanded && (badge || hint) ? 'pr-12' : undefined}
        />
        {expanded && badge ? (
          <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2">
            {badge}
          </span>
        ) : expanded && hint ? (
          <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 font-mono text-[10px] text-fg-muted/75">
            {hint}
          </span>
        ) : !expanded && badge ? (
          <span className="pointer-events-none absolute top-0.5 right-0.5">{badge}</span>
        ) : null}
      </div>
    );
    return expanded ? (
      inner
    ) : (
      <Tooltip key={it.id} content={`${it.label}${hint ? ` · ${hint}` : ''}`} side="right">
        {inner}
      </Tooltip>
    );
  };

  const visible = ACTIVE.filter((it) => !(isWeb() && WEB_HIDDEN.has(it.id)));
  const workspaceItems = visible.filter((it) => WORKSPACE_IDS.has(it.id));
  const autonomyItems = visible.filter((it) => AUTONOMY_IDS.has(it.id));
  const libraryItems = visible.filter((it) => LIBRARY_IDS.has(it.id));
  const systemItems = visible.filter((it) => SYSTEM_IDS.has(it.id));

  const sectionLabel = (title: string) =>
    expanded ? (
      <div className="w-full px-2.5 pt-3 pb-1 text-[10px] font-semibold tracking-[0.06em] text-fg-muted uppercase select-none">
        {title}
      </div>
    ) : (
      <div aria-hidden className="my-1.5 h-px w-5 rounded-full bg-line/90" />
    );

  return (
    <nav
      aria-label="Fonctionnalités"
      onKeyDown={onNavKey}
      className={`flex shrink-0 flex-col items-center gap-0.5 bg-panel-2 px-2 pt-1 pb-2.5 transition-[width] duration-150 max-md:hidden ${expanded ? 'w-[212px]' : 'w-[58px]'}`}
    >
      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-0.5 overflow-y-auto no-scrollbar">
        {expanded && (
          <div className="w-full px-2.5 pt-1 pb-1 text-[10px] font-semibold tracking-[0.06em] text-fg-muted uppercase select-none">
            Espace
          </div>
        )}
        {workspaceItems.map(item)}
        {sectionLabel('Autonomie')}
        {autonomyItems.map(item)}
        {sectionLabel('Outils')}
        {libraryItems.map(item)}
      </div>

      <div className="mt-2 flex w-full shrink-0 flex-col items-center gap-0.5 border-t border-line/70 pt-2">
        {import.meta.env.DEV && (
          <Tooltip content="Design (dev)" side="right">
            <SidebarItem
              compact={!expanded}
              icon={<IconFlow />}
              label="Design (dev)"
              active={route === 'design'}
              onClick={() => navigate('design')}
            />
          </Tooltip>
        )}
        {systemItems.map(item)}
        <div className={`mt-1 flex w-full ${expanded ? 'justify-between px-1.5' : 'justify-center'}`}>
          {expanded && (
            <span className="self-center font-mono text-[10px] text-fg-muted">
              {displayKeys('Ctrl+B', window.lumio.platform)}
            </span>
          )}
          <Tooltip
            content={`${expanded ? 'Réduire' : 'Déplier'} le menu · ${displayKeys('Ctrl+B', window.lumio.platform)}`}
            side="right"
          >
            <button
              type="button"
              data-testid="rail-toggle"
              aria-label={expanded ? 'Réduire le menu' : 'Déplier le menu'}
              aria-pressed={expanded}
              onClick={toggleRail}
              className="grid size-8 place-items-center rounded-[10px] text-fg-2 transition hover:bg-panel-3/80 hover:text-fg"
            >
              <span className={`transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}>
                <IconChevron />
              </span>
            </button>
          </Tooltip>
        </div>
      </div>
    </nav>
  );
}
