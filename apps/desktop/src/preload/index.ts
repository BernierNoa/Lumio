import { contextBridge, ipcRenderer } from 'electron';
import type { CoreConnection, CoreStatus, UpdateState } from '@lumio/protocol';

// Preload minimal : seulement l'amorçage (adresse + jeton du core, état du core).
// Le renderer parle ensuite au core par WebSocket ; aucune API métier ici.
contextBridge.exposeInMainWorld('lumio', {
  platform: process.platform,
  electron: process.versions.electron,
  /** Sélecteur de dossier natif : renvoie le chemin choisi (validé ensuite par le core) ou null. */
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke('lumio:pick-folder'),
  /** Version, dossier de données, mode empaqueté (affichés dans Réglages). */
  appInfo: (): Promise<{ version: string; electron: string; dataDir: string; packaged: boolean }> =>
    ipcRenderer.invoke('lumio:app-info'),
  /** Ouvre le dossier de données dans l'explorateur (le chemin est connu du processus principal seul). */
  openDataDir: (): Promise<string | null> => ipcRenderer.invoke('lumio:open-data-dir'),
  /** Ouvre une nouvelle fenêtre partageant le même cœur (aucune relance de l'application). */
  newWindow: (): void => ipcRenderer.send('lumio:new-window'),
  /** Mise à jour automatique : état, recherche manuelle, redémarrage pour installer. */
  update: {
    state: (): Promise<UpdateState> => ipcRenderer.invoke('lumio:update-state'),
    check: (): Promise<void> => ipcRenderer.invoke('lumio:update-check'),
    install: (): Promise<void> => ipcRenderer.invoke('lumio:update-install'),
    onState: (cb: (state: UpdateState) => void): (() => void) => {
      const handler = (_e: unknown, state: UpdateState) => cb(state);
      ipcRenderer.on('lumio:update-state', handler);
      return () => {
        ipcRenderer.removeListener('lumio:update-state', handler);
      };
    },
  },
  notify: (title: string, body: string, sessionId: string): void =>
    ipcRenderer.send('lumio:notify', { title, body, sessionId }),
  setWindowTheme: (colors: {
    backgroundColor: string;
    titleBarColor: string;
    symbolColor: string;
    titleBarHeight?: number;
  }): void => ipcRenderer.send('lumio:window-theme', colors),
  onNotificationClick: (cb: (sessionId: string) => void): (() => void) => {
    const handler = (_e: unknown, sessionId: string) => cb(sessionId);
    ipcRenderer.on('lumio:notification-click', handler);
    return () => {
      ipcRenderer.removeListener('lumio:notification-click', handler);
    };
  },
  /** Navigateur intégré : mise en page de la vue native seulement (ses actions passent par le core). */
  browser: {
    /** Zone d'affichage en pixels de la fenêtre, ou `null` pour masquer la vue. */
    setBounds: (rect: { x: number; y: number; width: number; height: number } | null): void =>
      ipcRenderer.send('lumio:browser-bounds', rect),
    /** Ouvre la page courante dans le navigateur du système. */
    openExternal: (): void => ipcRenderer.send('lumio:browser-open-external'),
  },
  core: {
    connection: (): Promise<{ connection: CoreConnection; status: CoreStatus }> =>
      ipcRenderer.invoke('lumio:core-connection'),
    onStatus: (cb: (status: CoreStatus) => void): (() => void) => {
      const handler = (_e: unknown, status: CoreStatus) => cb(status);
      ipcRenderer.on('lumio:core-status', handler);
      return () => {
        ipcRenderer.removeListener('lumio:core-status', handler);
      };
    },
  },
});
