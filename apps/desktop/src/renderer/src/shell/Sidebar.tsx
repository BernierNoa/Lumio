import { SidebarItem } from '@lumio/ui';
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

export function Sidebar({ route }: { route: Route }) {
  return (
    <nav
      aria-label="Fonctionnalités"
      className="flex w-[216px] shrink-0 flex-col gap-1 border-r border-line bg-panel-2 p-3"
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
      <div className="mt-4 mb-1 px-3 text-[11px] tracking-wider text-fg-2 uppercase">Bientôt</div>
      {SOON.map((it) => (
        <SidebarItem key={it.label} icon={it.icon} label={it.label} soon />
      ))}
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
