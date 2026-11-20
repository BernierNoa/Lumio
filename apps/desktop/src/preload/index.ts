import { contextBridge } from 'electron';

// Preload minimal : aucune API métier (le renderer parle au core par WebSocket, Phase 2).
contextBridge.exposeInMainWorld('lumio', {
  platform: process.platform,
  electron: process.versions.electron,
});
