import type { BrowserWindowConstructorOptions } from 'electron';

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

export function windowOptions(preload: string, icon?: string): BrowserWindowConstructorOptions {
  return {
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: '#07070B',
    title: 'Lumio',
    ...(icon ? { icon } : {}),
    // Sans cadre natif : la barre de titre est dessinée par le renderer ; sous Windows/Linux
    // `titleBarOverlay` conserve les boutons natifs (réduire/agrandir/fermer).
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#07070B', symbolColor: '#9898B0', height: 40 },
    trafficLightPosition: { x: 14, y: 13 },
    webPreferences: webPreferences(preload),
  };
}
