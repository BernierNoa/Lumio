/// <reference types="vite/client" />

import type { CoreConnection, CoreStatus, UpdateState } from '@lumio/protocol';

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
      /** Interface web (`host/web-host.ts`) : absent sous Electron. */
      web?: true;
      platform: NodeJS.Platform;
      electron: string;
      pickFolder(): Promise<string | null>;
      browser: {
        setBounds(rect: { x: number; y: number; width: number; height: number } | null): void;
        openExternal(): void;
      };
      appInfo(): Promise<AppInfo>;
      openDataDir(): Promise<string | null>;
      newWindow?(): void;
      update: {
        state(): Promise<UpdateState>;
        check(): Promise<void>;
        install(): Promise<void>;
        onState(cb: (state: UpdateState) => void): () => void;
      };
      notify(title: string, body: string, sessionId: string): void;
      onNotificationClick(cb: (sessionId: string) => void): () => void;
      /** Adapte le fond et les boutons natifs de la barre de titre Electron au thème actif. */
      setWindowTheme?: (colors: {
        backgroundColor: string;
        titleBarColor: string;
        symbolColor: string;
        titleBarHeight?: number;
      }) => void;
      core: {
        connection(): Promise<{ connection: CoreConnection; status: CoreStatus }>;
        onStatus(cb: (status: CoreStatus) => void): () => void;
      };
    };
  }
}
