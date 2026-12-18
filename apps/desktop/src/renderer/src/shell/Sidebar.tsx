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
const TOOLS_IDS = new Set<Route>([
  'lumy',
  'agents',
  'workflows',
  'artifacts',
  'memory',
  'tools',
  'browser',
]);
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
    // Workflows : les validations humaines en attente comptent comme des « en attente de ta réponse ».
    // Lumy : approbations en attente + éléments non lus, et indicateur d'activité en cours.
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
          className="grid min-w-4 place-items-center rounded-full bg-warn px-1 text-[10px] leading-4 font-semibold text-bg"
        >
          {waiting}
        </span>
      ) : working > 0 ? (
        <span
          data-testid={`rail-working-${it.id}`}
          title={`${working} en cours`}
          className="size-2 animate-pulse rounded-full bg-accent"
        />
      ) : null;
    const inner = (
      <div key={it.id} className="relative w-full">
        <SidebarItem
          compact={!expanded}
          icon={it.icon}
          label={it.label}
          active={route === it.id}
          onClick={() => navigate(it.id)}
          className={expanded ? 'pr-12' : undefined}
        />
        {expanded && hint && (
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[10px] text-fg-2">
            {hint}
          </span>
        )}
        {badge && (
          <span
            className={`pointer-events-none absolute ${expanded ? 'top-1 left-7' : 'top-0.5 right-0.5'}`}
          >
            {badge}
          </span>
        )}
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
  const toolItems = visible.filter((it) => TOOLS_IDS.has(it.id));
  const systemItems = visible.filter((it) => SYSTEM_IDS.has(it.id));

  const sectionLabel = (title: string) =>
    expanded ? (
      <div className="w-full px-2.5 pt-2.5 pb-0.5 text-[10px] font-medium tracking-wider text-fg-muted uppercase select-none">
        {title}
      </div>
    ) : (
      <div aria-hidden className="my-1.5 h-px w-6 bg-line/80" />
    );

  return (
    <nav
      aria-label="Fonctionnalités"
      onKeyDown={onNavKey}
      className={`flex shrink-0 flex-col items-center gap-1 border-r border-line/80 bg-panel-2 px-2 py-2.5 transition-[width] duration-150 max-md:hidden ${expanded ? 'w-[204px]' : 'w-[56px]'}`}
    >
      {expanded && (
        <div className="w-full px-2.5 pt-0.5 pb-0.5 text-[10px] font-medium tracking-wider text-fg-muted uppercase select-none">
          Espace
        </div>
      )}
      {workspaceItems.map(item)}
      {sectionLabel('Autonomie & Outils')}
      {toolItems.map(item)}
      <div className="mt-auto flex w-full flex-col items-center gap-1 pt-2">
        {sectionLabel('Système')}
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
        <div className={`mt-1 flex w-full ${expanded ? 'justify-end px-1' : 'justify-center'}`}>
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
              className="grid size-8 place-items-center rounded-lg text-fg-2 transition hover:bg-panel-3/70 hover:text-fg"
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
