import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { Route } from '../router';

/**
 * Mise en page mobile (largeur < 768 px, variante Tailwind `max-md:`) : les pages en deux colonnes (liste + détail)
 * n'en affichent qu'une à la fois. Cet état ne sert qu'en mobile : sur grand écran, les classes `max-md:` qui en
 * dépendent n'ont aucun effet, et les deux colonnes restent montées (un streaming en cours n'est pas interrompu).
 */
export type MobilePane = 'list' | 'detail';

/** Pages en deux colonnes et nom de leur liste (bouton retour de la barre du haut). */
export const MASTER_DETAIL: Partial<Record<Route, string>> = {
  chat: 'Conversations',
  code: 'Projets',
  agents: 'Agents',
  workflows: 'Workflows',
  artifacts: 'Artéfacts',
  tools: 'Serveurs MCP',
  settings: 'Réglages',
};

const panes = new Map<Route, MobilePane>();
const listeners = new Set<() => void>();

export function setMobilePane(route: Route, pane: MobilePane): void {
  if ((panes.get(route) ?? 'list') === pane) return;
  panes.set(route, pane);
  for (const l of listeners) l();
}

/** Ouvre le détail d'une page (sans effet visible sur grand écran). */
export const openMobileDetail = (route: Route) => setMobilePane(route, 'detail');

export function useMobilePane(route: Route): MobilePane {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => panes.get(route) ?? 'list',
  );
}

/** Ouvre le détail quand la sélection change vers une valeur (sélection venue d'ailleurs : palette, recherche…). */
export function useOpenDetailOn(route: Route, key: string | null | undefined): void {
  const prev = useRef(key);
  useEffect(() => {
    if (key && key !== prev.current) openMobileDetail(route);
    prev.current = key;
  }, [route, key]);
}

/** Classes des deux colonnes : en mobile, une seule est visible et la liste prend toute la largeur. */
export function paneClasses(pane: MobilePane): { list: string; detail: string } {
  return {
    list: `max-md:w-full max-md:border-r-0 ${pane === 'detail' ? 'max-md:hidden' : ''}`,
    detail: pane === 'list' ? 'max-md:hidden' : '',
  };
}

/** Écran tactile (clavier virtuel) : Entrée va à la ligne, on envoie avec le bouton ; pas de focus automatique. */
export const touchKeyboard = (): boolean =>
  typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);

const MOBILE_QUERY = '(max-width: 767px)';

/** Vrai en mise en page mobile (pour les rares cas que les classes `max-md:` ne couvrent pas, ex. styles en ligne). */
export function useIsMobile(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(MOBILE_QUERY);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    () => window.matchMedia(MOBILE_QUERY).matches,
  );
}
