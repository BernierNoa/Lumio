import {
  SECRET_REPLY,
  SECRET_REQUEST,
  type SecretReply,
  type SecretRequest,
} from '@lumio/protocol';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';

/**
 * Stockage de secrets injectable. L'implémentation `safeStorage` (chiffrement par l'OS) viendra avec
 * Electron ; le core ne voit que cette interface. Les secrets ne sont jamais écrits en base ni loggés.
 */
export interface SecretStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** Noms des clés seulement. */
  keys(): Promise<string[]>;
}

/** Implémentation en mémoire (tests, CLI) : rien n'est persisté. */
export class MemorySecretStore implements SecretStore {
  private readonly map = new Map<string, string>();
  get(key: string) {
    return Promise.resolve(this.map.get(key));
  }
  set(key: string, value: string) {
    this.map.set(key, value);
    return Promise.resolve();
  }
  delete(key: string) {
    this.map.delete(key);
    return Promise.resolve();
  }
  keys() {
    return Promise.resolve([...this.map.keys()]);
  }
}

/**
 * Fichier JSON en 0600 (cœur distant sur un serveur, sans safeStorage) : même protection que `~/.ssh`.
 */
export class FileSecretStore implements SecretStore {
  constructor(private readonly file: string) {}
  private read(): Record<string, string> {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, string>;
    } catch {
      return {};
    }
  }
  private write(map: Record<string, string>): void {
    writeFileSync(this.file, JSON.stringify(map), { mode: 0o600 });
    try {
      chmodSync(this.file, 0o600);
    } catch {
      /* Windows : ACL du profil */
    }
  }
  get(key: string) {
    return Promise.resolve(this.read()[key]);
  }
  set(key: string, value: string) {
    this.write({ ...this.read(), [key]: value });
    return Promise.resolve();
  }
  delete(key: string) {
    const map = this.read();
    delete map[key];
    this.write(map);
    return Promise.resolve();
  }
  keys() {
    return Promise.resolve(Object.keys(this.read()));
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Canal privé parent ↔ enfant d'un `utilityProcess` (`process.parentPort`) ; duck-typé : le core n'importe jamais Electron. */
export interface ParentPortLike {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): unknown;
}

/**
 * SecretStore distant : les secrets vivent dans le processus principal (safeStorage) ; le core les demande
 * par le canal privé du processus parent, au moment d'en avoir besoin. Aucune valeur n'est mise en cache ici.
 */
export class RemoteSecretStore implements SecretStore {
  private counter = 0;
  private readonly pending = new Map<
    number,
    { resolve: (r: SecretReply) => void; timer: ReturnType<typeof setTimeout> }
  >();

  constructor(
    private readonly port: ParentPortLike,
    private readonly timeoutMs = 10_000,
  ) {
    port.on('message', (e) => {
      const m = e.data as Partial<SecretReply> | null;
      if (!m || m.type !== SECRET_REPLY || typeof m.id !== 'number') return;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      p.resolve(m as SecretReply);
    });
  }

  private call(req: DistributiveOmit<SecretRequest, 'type' | 'id'>): Promise<SecretReply> {
    const id = ++this.counter;
    return new Promise<SecretReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Le stockage des secrets ne répond pas'));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.port.postMessage({ type: SECRET_REQUEST, id, ...req });
    }).then((r) => {
      if (!r.ok) throw new Error(r.error ?? 'Stockage des secrets indisponible');
      return r;
    });
  }

  async get(key: string) {
    return (await this.call({ op: 'get', key })).value;
  }
  async set(key: string, value: string) {
    await this.call({ op: 'set', key, value });
  }
  async delete(key: string) {
    await this.call({ op: 'delete', key });
  }
  async keys() {
    return (await this.call({ op: 'keys' })).keys ?? [];
  }
}
