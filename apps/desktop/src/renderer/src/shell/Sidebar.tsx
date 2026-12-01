import { SidebarItem, Tooltip } from '@lumio/ui';
import type { KeyboardEvent } from 'react';
import { navigate, type Route } from '../router';
import { displayKeys, keysOfRoute } from '../shortcuts';
import {
  IconChat,
  IconCode,
  IconFlow,
  IconFolder,
  IconGauge,
  IconGlobe,
  IconPlug,
  IconServer,
  IconSettings,
  IconSparkles,
} from './icons';

const ACTIVE: Array<{ id: Route; label: string; icon: React.ReactNode }> = [
  { id: 'chat', label: 'Chat', icon: <IconChat /> },
  { id: 'projects', label: 'Projets', icon: <IconFolder /> },
  { id: 'code', label: 'Code', icon: <IconCode /> },
  { id: 'browser', label: 'Navigateur', icon: <IconGlobe /> },
  { id: 'mcp', label: 'MCP', icon: <IconPlug /> },
  { id: 'skills', label: 'Skills', icon: <IconSparkles /> },
  { id: 'usage', label: 'Quotas', icon: <IconGauge /> },
  { id: 'servers', label: 'Serveurs', icon: <IconServer /> },
  { id: 'settings', label: 'Réglages', icon: <IconSettings /> },
];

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
  const item = (it: (typeof ACTIVE)[number]) => (
    <Tooltip
      key={it.id}
      content={`${it.label}${keysOfRoute(it.id) ? ` · ${displayKeys(keysOfRoute(it.id)!, window.lumio.platform)}` : ''}`}
      side="right"
    >
      <SidebarItem
        compact
        icon={it.icon}
        label={it.label}
        active={route === it.id}
        onClick={() => navigate(it.id)}
      />
    </Tooltip>
  );
  return (
    <nav
      aria-label="Fonctionnalités"
      onKeyDown={onNavKey}
      className="flex w-[60px] shrink-0 flex-col items-center gap-1.5 border-r border-line bg-panel-2 px-2 py-3"
    >
      {ACTIVE.filter((it) => it.id !== 'settings').map(item)}
      <div className="mt-auto flex flex-col items-center gap-1.5">
        {import.meta.env.DEV && (
          <Tooltip content="Design (dev)" side="right">
            <SidebarItem
              compact
              icon={<IconFlow />}
              label="Design (dev)"
              active={route === 'design'}
              onClick={() => navigate('design')}
            />
          </Tooltip>
        )}
        {ACTIVE.filter((it) => it.id === 'settings').map(item)}
      </div>
    </nav>
  );
}
