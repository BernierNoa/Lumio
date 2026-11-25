import {
  BROWSER_REPLY,
  BROWSER_REQUEST,
  BROWSER_UNAVAILABLE,
  BrowserStateMessageSchema,
  ProtocolError,
  type BrowserReply,
  type BrowserRequestInput,
  type BrowserState,
} from '@lumio/protocol';
import type { ParentPortLike } from '../secrets';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type BrowserCall = DistributiveOmit<BrowserRequestInput, 'type' | 'id' | 'source'>;
export type BrowserSource = 'user' | 'agent';

/** Navigateur intégré vu du core : exécuté ailleurs (processus principal d'Electron), ou absent. */
export interface BrowserBackend {
  readonly available: boolean;
  state(): BrowserState;
  subscribe(listener: (state: BrowserState) => void): () => void;
  /** Lève une `ProtocolError` (`browser_unavailable`, `browser_error`) avec un message lisible. */
  call(req: BrowserCall, source: BrowserSource): Promise<BrowserReply>;
}

/** Core lancé seul (CLI, VPS, tests) : pas de navigateur. */
export class NoBrowser implements BrowserBackend {
  readonly available = false;
  state(): BrowserState {
    return BROWSER_UNAVAILABLE;
  }
  subscribe(): () => void {
    return () => undefined;
  }
  call(): Promise<BrowserReply> {
    return Promise.reject(
      new ProtocolError(
        'browser_unavailable',
        'Navigateur intégré indisponible (Lumio lancé sans interface)',
      ),
    );
  }
}

/**
 * Navigateur piloté par le canal privé du processus parent, comme `RemoteSecretStore`. L'état est poussé par le
 * processus principal à chaque changement et rediffusé aux abonnés (interface en WebSocket).
 */
export class RemoteBrowser implements BrowserBackend {
  readonly available = true;
  private counter = 0;
  private current: BrowserState = { ...BROWSER_UNAVAILABLE, available: true };
  private readonly listeners = new Set<(state: BrowserState) => void>();
  private readonly pending = new Map<
    number,
    { resolve: (r: BrowserReply) => void; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(
    private readonly port: ParentPortLike,
    private readonly timeoutMs = 45_000,
  ) {
    port.on('message', (e) => {
      const state = BrowserStateMessageSchema.safeParse(e.data);
      if (state.success) {
        this.current = state.data.state;
        for (const l of this.listeners) l(this.current);
        return;
      }
      const m = e.data as Partial<BrowserReply> | null;
      if (!m || m.type !== BROWSER_REPLY || typeof m.id !== 'number') return;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      p.resolve(m as BrowserReply);
    });
  }

  state(): BrowserState {
    return this.current;
  }

  subscribe(listener: (state: BrowserState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  call(req: BrowserCall, source: BrowserSource): Promise<BrowserReply> {
    const id = ++this.counter;
    return new Promise<BrowserReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ProtocolError('browser_error', 'Le navigateur intégré ne répond pas'));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.port.postMessage({ type: BROWSER_REQUEST, id, source, ...req });
    }).then((r) => {
      if (!r.ok) throw new ProtocolError('browser_error', r.error ?? 'Erreur du navigateur');
      if (r.state) this.current = r.state;
      return r;
    });
  }
}
