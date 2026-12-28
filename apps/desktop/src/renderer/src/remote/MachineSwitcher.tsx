import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { useChat, useRuntime } from '../chat/runtime';
import { navigate } from '../router';
import { IconCheck, IconChevron, IconMonitor, IconServer } from '../shell/icons';
import { HostKeyDialog } from './HostKeyDialog';
import { StatusDot } from './ServersView';

/**
 * Machine affichée (barre de titre) : « Ce PC » ou un serveur distant, avec son état. Toujours visible, pour qu'on
 * sache où s'exécutent les actions de l'agent.
 */
export function MachineSwitcher() {
  const { remote } = useRuntime();
  const { remotes, statuses, active } = useStore(remote.store);
  const link = useChat((s) => s.link);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = remotes.find((r) => r.id === active);
  const status = active
    ? link === 'open'
      ? { id: active, state: 'connected' as const }
      : (statuses[active] ?? { id: active, state: 'connecting' as const })
    : undefined;
  const label = active ? (current?.name ?? 'Serveur') : 'Ce PC';

  const choose = (id: string | null) => {
    setOpen(false);
    if (id === active) return;
    if (id === null) remote.switchTo(null);
    else void remote.use(id);
  };

  return (
    <div
      ref={root}
      className="relative ml-1.5"
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (!open) void remote.refresh();
          setOpen(!open);
        }}
        className={`flex h-7 items-center gap-1.5 rounded-[9px] border px-2.5 text-xs font-medium transition hover:bg-panel-3/80 ${active ? 'border-accent/45 bg-accent/12 text-fg' : 'border-line/75 bg-panel/60 text-fg-2 hover:border-line-strong hover:text-fg'} [&_svg]:size-3.5`}
        data-testid="machine-switcher"
        data-link={link}
      >
        {active ? <IconServer /> : <IconMonitor />}
        <span className="max-w-40 truncate">{label}</span>
        {status && <StatusDot status={status} />}
        <span aria-hidden className="flex rotate-90 text-fg-2">
          <IconChevron />
        </span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute top-9 left-0 z-50 w-64 rounded-xl border border-line-strong bg-panel p-1 shadow-[var(--shadow-pop)] lumio-pop"
        >
          <MenuItem
            icon={<IconMonitor />}
            label="Ce PC"
            checked={active === null}
            onClick={() => choose(null)}
          />
          {remotes.map((r) => (
            <MenuItem
              key={r.id}
              icon={<IconServer />}
              label={r.name}
              hint={statuses[r.id]?.state === 'connected' ? 'connecté' : r.host}
              checked={active === r.id}
              onClick={() => choose(r.id)}
            />
          ))}
          <div className="my-1 h-px bg-line" />
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              navigate('servers');
            }}
            className="flex h-8 w-full items-center rounded-lg px-2.5 text-left text-xs text-fg-2 transition hover:bg-panel-3 hover:text-fg"
          >
            Gérer les serveurs…
          </button>
        </div>
      )}
      <HostKeyDialog />
    </div>
  );
}

function MenuItem({
  icon,
  label,
  hint,
  checked,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  checked: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={onClick}
      className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm transition hover:bg-panel-3 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-2"
      data-testid="machine-option"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="max-w-24 truncate text-[11px] text-fg-2">{hint}</span>}
      {checked && <IconCheck />}
    </button>
  );
}
