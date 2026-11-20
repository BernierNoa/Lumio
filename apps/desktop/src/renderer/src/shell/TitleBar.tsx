import { Logo } from '@lumio/ui';

/**
 * Barre de titre dessinée par le renderer (fenêtre sans cadre, PLAN §4).
 * `env(titlebar-area-width)` réserve la place des boutons natifs sous Windows/Linux.
 */
export function TitleBar() {
  return (
    <header
      className="flex h-10 shrink-0 items-center border-b border-line bg-panel-2 select-none"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div
        className="flex items-center px-4"
        style={{
          width: 'env(titlebar-area-width, 100%)',
          paddingLeft: window.lumio?.platform === 'darwin' ? 80 : 16,
        }}
      >
        <Logo size={18} className="text-sm" />
        <span className="ml-3 rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-fg-2">
          v0.0.0 · phase 1
        </span>
      </div>
    </header>
  );
}
