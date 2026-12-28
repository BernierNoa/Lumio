import type { BrowserWindowConstructorOptions } from 'electron';
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  type SavedWindowState,
} from './window-state';

export const TITLE_BAR_HEIGHT = 44;
export const DEFAULT_WINDOW_BG = '#0B0D12';
export const DEFAULT_TITLEBAR_SYMBOL = '#A4B0C4';

/** Préférences web imposées par PLAN §2 : renderer isolé, aucune API Node. */
export function webPreferences(
  preload: string,
): NonNullable<BrowserWindowConstructorOptions['webPreferences']> {
  return {
    preload,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    spellcheck: false,
  };
}

export function windowOptions(
  preload: string,
  icon?: string,
  savedState?: SavedWindowState | null,
): BrowserWindowConstructorOptions {
  return {
    width: savedState?.width ?? DEFAULT_WINDOW_WIDTH,
    height: savedState?.height ?? DEFAULT_WINDOW_HEIGHT,
    ...(savedState?.x !== undefined && savedState?.y !== undefined
      ? { x: savedState.x, y: savedState.y }
      : {}),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    backgroundColor: DEFAULT_WINDOW_BG,
    title: 'Lumio',
    ...(icon ? { icon } : {}),
    // Sans cadre natif : la barre de titre est dessinée par le renderer ; sous Windows/Linux
    // `titleBarOverlay` conserve les boutons natifs (réduire/agrandir/fermer).
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: DEFAULT_WINDOW_BG,
      symbolColor: DEFAULT_TITLEBAR_SYMBOL,
      height: TITLE_BAR_HEIGHT,
    },
    trafficLightPosition: { x: 16, y: 14 },
    webPreferences: webPreferences(preload),
  };
}
