import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from 'react';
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

/**
 * Focus automatique d'une zone de saisie. Ne fait rien sur écran tactile, ni quand le focus est dans un dialogue
 * ouvert : le chat se remonte à la fin de la vérification de Claude et le volerait à la palette (Ctrl+K).
 */
export function autoFocusField(el: HTMLElement | null): void {
  if (!el || touchKeyboard()) return;
  const dialog = document.activeElement?.closest('[aria-modal="true"]');
  if (dialog && !dialog.contains(el)) return;
  el.focus();
}

const MOBILE_QUERY = '(max-width: 767px)';

/** Vrai en mise en page mobile (pour les rares cas que les classes `max-md:` ne couvrent pas, ex. styles en ligne). */
export function useIsMobile(): boolean {
  return useSyncExternalStore(
    (cb) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => undefined;
      }
      const mq = window.matchMedia(MOBILE_QUERY);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    () =>
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(MOBILE_QUERY).matches
        : false,
  );
}

/** Seuils des gestes tactiles (px). */
const EDGE_START_PX = 28;
const EDGE_SWIPE_MIN_DX = 68;
const EDGE_SWIPE_MAX_DY = 48;
const SHEET_DISMISS_PX = 72;

const isNarrowViewport = (): boolean =>
  typeof window !== 'undefined' && (window.matchMedia?.(MOBILE_QUERY).matches ?? false);

const paneOf = (route: Route): MobilePane => panes.get(route) ?? 'list';

/**
 * Glissement depuis le bord gauche (≤ 28 px) vers la droite : revient à la liste d'une page en deux colonnes
 * (geste « retour » iOS). Ne se déclenche qu'en mobile tactile, et seulement quand le détail est affiché.
 */
export function useEdgeSwipeBack(route: Route): void {
  useEffect(() => {
    if (!MASTER_DETAIL[route]) return;
    let start: { x: number; y: number } | null = null;

    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      start =
        t && t.clientX <= EDGE_START_PX && isNarrowViewport() && paneOf(route) === 'detail'
          ? { x: t.clientX, y: t.clientY }
          : null;
    };
    const onEnd = (e: TouchEvent) => {
      const s = start;
      start = null;
      const t = e.changedTouches[0];
      if (!s || !t || !isNarrowViewport()) return;
      const dx = t.clientX - s.x;
      const dy = t.clientY - s.y;
      if (
        dx >= EDGE_SWIPE_MIN_DX &&
        Math.abs(dy) < EDGE_SWIPE_MAX_DY &&
        paneOf(route) === 'detail'
      ) {
        setMobilePane(route, 'list');
      }
    };
    const onCancel = () => {
      start = null;
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchend', onEnd, { passive: true });
    window.addEventListener('touchcancel', onCancel, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onCancel);
    };
  }, [route]);
}

/**
 * Glisser vers le bas pour fermer une feuille (bottom sheet). Appliquer `handlers` sur une poignée à
 * `touch-none` ; `dragY` est le décalage à appliquer (transform) pendant le geste, et revient à 0 sinon.
 */
export function useSwipeToDismiss(onDismiss: () => void): {
  dragY: number;
  dragging: boolean;
  handlers: {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => void;
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => void;
    onPointerCancel: () => void;
  };
} {
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; y: number } | null>(null);

  const reset = () => {
    drag.current = null;
    setDragging(false);
    setDragY(0);
  };

  return {
    dragY,
    dragging,
    handlers: {
      onPointerDown: (e) => {
        drag.current = { id: e.pointerId, y: e.clientY };
        setDragging(true);
        e.currentTarget.setPointerCapture?.(e.pointerId);
      },
      onPointerMove: (e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        setDragY(Math.max(0, e.clientY - d.y));
      },
      onPointerUp: (e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const dy = Math.max(0, e.clientY - d.y);
        reset();
        if (dy >= SHEET_DISMISS_PX) onDismiss();
      },
      onPointerCancel: reset,
    },
  };
}
