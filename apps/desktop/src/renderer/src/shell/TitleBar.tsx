import { Logo } from '@lumio/ui';

/**
 * Barre de titre dessinée par le renderer (fenêtre sans cadre, PLAN §4) : logo seul, la version est dans Réglages.
 * `env(titlebar-area-width)` réserve la place des boutons natifs sous Windows/Linux.
 */
export function TitleBar() {
  return (
    <header
      className="flex h-10 shrink-0 items-center border-b border-line bg-panel-2 select-none"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div
        className="flex items-center"
        style={{
          width: 'env(titlebar-area-width, 100%)',
          paddingLeft: window.lumio?.platform === 'darwin' ? 80 : 18,
        }}
      >
        <Logo size={18} className="text-sm" />
      </div>
    </header>
  );
}
