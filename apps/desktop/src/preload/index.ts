import { contextBridge, ipcRenderer } from 'electron';
import type { CoreConnection, CoreStatus } from '@lumio/protocol';

// Preload minimal : seulement l'amorçage (adresse + jeton du core, état du core).
// Le renderer parle ensuite au core par WebSocket ; aucune API métier ici.
contextBridge.exposeInMainWorld('lumio', {
  platform: process.platform,
  electron: process.versions.electron,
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
