/// <reference types="vite/client" />

import type { CoreConnection, CoreStatus } from '@lumio/protocol';

export interface AppInfo {
  version: string;
  electron: string;
  dataDir: string;
  packaged: boolean;
}

declare global {
  interface Window {
    /** API exposée par le preload : amorçage du core uniquement. */
    lumio: {
      platform: NodeJS.Platform;
      electron: string;
      pickFolder(): Promise<string | null>;
      appInfo(): Promise<AppInfo>;
      openDataDir(): Promise<string | null>;
      notify(title: string, body: string, sessionId: string): void;
      onNotificationClick(cb: (sessionId: string) => void): () => void;
      core: {
        connection(): Promise<{ connection: CoreConnection; status: CoreStatus }>;
        onStatus(cb: (status: CoreStatus) => void): () => void;
      };
    };
  }
}
