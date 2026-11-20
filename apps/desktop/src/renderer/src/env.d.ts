/// <reference types="vite/client" />

import type { CoreConnection, CoreStatus } from '@lumio/protocol';

declare global {
  interface Window {
    /** API exposée par le preload : amorçage du core uniquement. */
    lumio: {
      platform: NodeJS.Platform;
      electron: string;
      core: {
        connection(): Promise<{ connection: CoreConnection; status: CoreStatus }>;
        onStatus(cb: (status: CoreStatus) => void): () => void;
      };
    };
  }
}
