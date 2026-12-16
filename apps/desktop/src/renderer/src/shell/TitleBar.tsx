import { Kbd, Logo } from '@lumio/ui';
import { useRuntime } from '../chat/runtime';
import { isWeb } from '../host/web-host';
import { MachineSwitcher } from '../remote/MachineSwitcher';
import type { Route } from '../router';
import { displayKeys } from '../shortcuts';
import { IconArrowLeft, IconSearch } from './icons';
import { MASTER_DETAIL, setMobilePane, useMobilePane } from './mobile';

/**
 * Barre de titre dessinée par le renderer (fenêtre sans cadre, PLAN §4) : logo, machine affichée (ce PC ou un
 * serveur distant) et accès rapide à la palette de commandes (Ctrl+K) ; la version est dans Réglages.
 * `env(titlebar-area-width)` réserve la place des boutons natifs sous Windows/Linux.
 * En mobile, quand une page en deux colonnes montre son détail, le logo laisse place au retour vers la liste.
 */
export function TitleBar({ route }: { route: Route }) {
  const { store } = useRuntime();
  const pane = useMobilePane(route);
  const listName = MASTER_DETAIL[route];
  const back = listName && pane === 'detail';
  // Version web (navigateur / PWA) : pas de barre de titre (le navigateur a la sienne). Seul le retour vers la
  // liste, indispensable en mobile pour les pages à deux colonnes, garde une fine barre.
  if (isWeb() && !back) return null;
  const platform = window.lumio?.platform ?? 'linux';
  return (
    <header
      className={`flex h-10 shrink-0 items-center border-b border-line/80 bg-panel-2 select-none max-md:box-content max-md:h-12 max-md:pt-[env(safe-area-inset-top)] ${isWeb() ? 'md:hidden' : ''}`}
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div
        className="flex min-w-0 items-center gap-2 pr-3"
        style={{
          width: 'env(titlebar-area-width, 100%)',
          paddingLeft: !isWeb() && platform === 'darwin' ? 80 : 14,
        }}
      >
        {back && (
          <button
            type="button"
            data-testid="mobile-back"
            onClick={() => setMobilePane(route, 'list')}
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            className="-ml-1 flex min-h-11 items-center gap-1 rounded-lg pr-3 pl-1 text-[15px] font-medium text-accent active:bg-panel-3 md:hidden [&_svg]:size-5"
          >
            <IconArrowLeft />
            {listName}
          </button>
        )}
        <Logo size={18} className={back ? 'max-md:hidden' : undefined} />
        {!isWeb() && <MachineSwitcher />}
        {!isWeb() && (
          <button
            type="button"
            onClick={() => store.actions.setOverlay('palette')}
            aria-label="Ouvrir la recherche et la palette de commandes"
            title="Rechercher ou lancer une commande (Ctrl+K)"
            data-testid="titlebar-search"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            className="mx-auto hidden h-7 w-full max-w-xs items-center gap-2 rounded-lg border border-line/80 bg-panel/80 px-2.5 text-xs text-fg-2 transition hover:border-line-strong hover:bg-panel-3/70 hover:text-fg md:flex [&_svg]:size-3.5"
          >
            <IconSearch />
            <span className="min-w-0 flex-1 truncate text-left">Rechercher ou commande…</span>
            <Kbd className="h-4.5 border-line/70 bg-panel-2 px-1 text-[10px]">
              {displayKeys('Ctrl+K', platform)}
            </Kbd>
          </button>
        )}
      </div>
    </header>
  );
}
