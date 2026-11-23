import { SidebarItem } from '@lumio/ui';
import type { KeyboardEvent } from 'react';
import { navigate, type Route } from '../router';
import {
  IconBot,
  IconChat,
  IconCode,
  IconFlow,
  IconFolder,
  IconGlobe,
  IconPlug,
  IconSettings,
  IconTerminal,
} from './icons';

const ACTIVE: Array<{ id: Route; label: string; icon: React.ReactNode }> = [
  { id: 'chat', label: 'Chat', icon: <IconChat /> },
  { id: 'code', label: 'Code', icon: <IconCode /> },
  { id: 'mcp', label: 'MCP', icon: <IconPlug /> },
  { id: 'settings', label: 'Réglages', icon: <IconSettings /> },
];

const SOON = [
  { label: 'Projets', icon: <IconFolder /> },
  { label: 'Agents', icon: <IconBot /> },
  { label: 'Workflows', icon: <IconFlow /> },
  { label: 'Navigateur', icon: <IconGlobe /> },
  { label: 'Terminal', icon: <IconTerminal /> },
];

/** Navigation au clavier : ↑/↓ entre les entrées actives, Début/Fin aux extrémités (les « bientôt » sont ignorées). */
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
  return (
    <nav
      aria-label="Fonctionnalités"
      onKeyDown={onNavKey}
      className="flex w-[208px] shrink-0 flex-col gap-1 border-r border-line bg-panel-2 p-3"
    >
      {ACTIVE.map((it) => (
        <SidebarItem
          key={it.id}
          icon={it.icon}
          label={it.label}
          active={route === it.id}
          onClick={() => navigate(it.id)}
        />
      ))}
      <details className="group mt-3 border-t border-line pt-3">
        <summary className="flex h-8 cursor-pointer list-none items-center justify-between rounded-lg px-3 text-[11px] font-medium tracking-wider text-fg-2 uppercase select-none hover:text-fg [&::-webkit-details-marker]:hidden">
          À venir
          <span aria-hidden className="transition group-open:rotate-90">
            ›
          </span>
        </summary>
        <div className="mt-1 flex flex-col gap-1">
          {SOON.map((it) => (
            <SidebarItem key={it.label} icon={it.icon} label={it.label} soon />
          ))}
        </div>
      </details>
      {import.meta.env.DEV && (
        <div className="mt-auto">
          <SidebarItem
            label="Design (dev)"
            active={route === 'design'}
            onClick={() => navigate('design')}
          />
        </div>
      )}
    </nav>
  );
}
