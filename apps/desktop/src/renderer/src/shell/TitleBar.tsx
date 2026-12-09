import { isWeb } from '../host/web-host';
import { Logo } from '@lumio/ui';
import { MachineSwitcher } from '../remote/MachineSwitcher';
import type { Route } from '../router';
import { IconArrowLeft } from './icons';
import { MASTER_DETAIL, setMobilePane, useMobilePane } from './mobile';

/**
 * Barre de titre dessinée par le renderer (fenêtre sans cadre, PLAN §4) : logo et machine affichée (ce PC ou un
 * serveur distant) ; la version est dans Réglages.
 * `env(titlebar-area-width)` réserve la place des boutons natifs sous Windows/Linux.
 * En mobile, quand une page en deux colonnes montre son détail, le logo laisse place au retour vers la liste.
 */
export function TitleBar({ route }: { route: Route }) {
  const pane = useMobilePane(route);
  const listName = MASTER_DETAIL[route];
  const back = listName && pane === 'detail';
  // Version web (navigateur / PWA) : pas de barre de titre (le navigateur a la sienne). Seul le retour vers la
  // liste, indispensable en mobile pour les pages à deux colonnes, garde une fine barre.
  if (isWeb() && !back) return null;
  return (
    <header
      className={`flex h-10 shrink-0 items-center border-b border-line bg-panel-2 select-none max-md:box-content max-md:h-12 max-md:pt-[env(safe-area-inset-top)] ${isWeb() ? 'md:hidden' : ''}`}
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div
        className="flex min-w-0 items-center max-md:pr-3"
        style={{
          width: 'env(titlebar-area-width, 100%)',
          paddingLeft: !isWeb() && window.lumio?.platform === 'darwin' ? 80 : 18,
        }}
      >
        {back && (
          <button
            type="button"
            data-testid="mobile-back"
            onClick={() => setMobilePane(route, 'list')}
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            className="-ml-2 flex min-h-11 items-center gap-1 rounded-lg pr-3 pl-1 text-[15px] font-medium text-accent active:bg-panel-3 md:hidden [&_svg]:size-5"
          >
            <IconArrowLeft />
            {listName}
          </button>
        )}
        <Logo size={18} className={back ? 'max-md:hidden' : undefined} />
        {!isWeb() && <MachineSwitcher />}
      </div>
    </header>
  );
}
