import {
  SECRET_REPLY,
  SecretRequestSchema,
  type SecretReply,
  type SecretRequest,
} from '@lumio/protocol';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Sous-ensemble d'`electron.safeStorage` (simulé en test). */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
  /** Linux : `basic_text` = pas de trousseau, chiffrement de façade (refusé). */
  getSelectedStorageBackend?(): string;
}

/** Même contrat que `SecretStore` du core (dupliqué : le processus principal n'importe pas le core). */
export interface SecretStoreLike {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

const MAX_ENTRIES = 5000;

/**
 * Secrets chiffrés par `safeStorage` (DPAPI sous Windows, trousseau macOS/Linux), écrits UNIQUEMENT par le
 * processus principal dans `secrets.json` (valeurs en base64 de données chiffrées). Jamais de clair sur disque :
 * si le chiffrement n'est pas disponible, les écritures échouent avec un message clair.
 */
export class SafeStorageSecretStore implements SecretStoreLike {
  private entries: Record<string, string> | undefined;

  constructor(
    private readonly file: string,
    private readonly safe: SafeStorageLike,
  ) {}

  private assertAvailable(): void {
    if (
      !this.safe.isEncryptionAvailable() ||
      this.safe.getSelectedStorageBackend?.() === 'basic_text'
    )
      throw new Error(
        "Chiffrement des secrets indisponible sur cette machine (trousseau du système introuvable) : aucun secret n'a été enregistré.",
      );
  }

  private load(): Record<string, string> {
    if (this.entries) return this.entries;
    let data: Record<string, string> = {};
    if (existsSync(this.file)) {
      try {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as {
          entries?: Record<string, string>;
        };
        data = parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {};
      } catch {
        throw new Error('Fichier de secrets illisible');
      }
    }
    this.entries = data;
    return data;
  }

  private save(entries: Record<string, string>): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, entries }), { mode: 0o600 });
    renameSync(tmp, this.file); // écriture atomique
    try {
      chmodSync(this.file, 0o600);
    } catch {
      /* Windows : les droits viennent du profil utilisateur */
    }
  }

  get(key: string): Promise<string | undefined> {
    try {
      const raw = this.load()[key];
      if (raw === undefined) return Promise.resolve(undefined);
      this.assertAvailable();
      return Promise.resolve(this.safe.decryptString(Buffer.from(raw, 'base64')));
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
  }

  set(key: string, value: string): Promise<void> {
    try {
      this.assertAvailable();
      const entries = { ...this.load() };
      if (!(key in entries) && Object.keys(entries).length >= MAX_ENTRIES)
        throw new Error('Trop de secrets enregistrés');
      entries[key] = this.safe.encryptString(value).toString('base64');
      this.save(entries);
      this.entries = entries;
      return Promise.resolve();
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
  }

  delete(key: string): Promise<void> {
    try {
      const entries = { ...this.load() };
      if (!(key in entries)) return Promise.resolve();
      delete entries[key];
      this.save(entries);
      this.entries = entries;
      return Promise.resolve();
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
  }

  keys(): Promise<string[]> {
    try {
      return Promise.resolve(Object.keys(this.load()));
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
  }
}

/** Stockage en mémoire : tests de bout en bout seulement (`LUMIO_E2E_SECRET_STORE=memory`), jamais en production. */
export class MemorySecretStoreLike implements SecretStoreLike {
  private readonly map = new Map<string, string>();
  get = (k: string) => Promise.resolve(this.map.get(k));
  set = (k: string, v: string) => (this.map.set(k, v), Promise.resolve());
  delete = (k: string) => (this.map.delete(k), Promise.resolve());
  keys = () => Promise.resolve([...this.map.keys()]);
}

export interface BridgeChild {
  on(event: 'message', cb: (message: unknown) => void): unknown;
  postMessage?(message: unknown): void;
}

/**
 * Répond aux demandes de secrets du core par le canal privé du processus enfant. Chaque demande est validée
 * (zod) : seules les clés `mcp:*`, `remote:*` et `provider:*:apiKey` bien formées passent. Les valeurs ne
 * sont jamais journalisées.
 */
export function attachSecretBridge(child: BridgeChild, store: SecretStoreLike): void {
  child.on('message', (message) => {
    const parsed = SecretRequestSchema.safeParse(message);
    if (!parsed.success) return; // autre type de message : ignoré
    const req: SecretRequest = parsed.data;
    const reply = (r: Omit<SecretReply, 'type' | 'id'>) =>
      child.postMessage?.({ type: SECRET_REPLY, id: req.id, ...r } satisfies SecretReply);
    const run = async (): Promise<Omit<SecretReply, 'type' | 'id'>> => {
      switch (req.op) {
        case 'get': {
          const value = await store.get(req.key);
          return { ok: true, ...(value === undefined ? {} : { value }) };
        }
        case 'set':
          await store.set(req.key, req.value);
          return { ok: true };
        case 'delete':
          await store.delete(req.key);
          return { ok: true };
        case 'keys':
          return { ok: true, keys: await store.keys() };
      }
    };
    run().then(reply, (e: unknown) =>
      reply({
        ok: false,
        error: e instanceof Error ? e.message : 'Erreur du stockage des secrets',
      }),
    );
  });
}
