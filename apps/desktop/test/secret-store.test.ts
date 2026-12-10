import { SECRET_REPLY, SECRET_REQUEST } from '@lumio/protocol';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  attachSecretBridge,
  MemorySecretStoreLike,
  SafeStorageSecretStore,
  type BridgeChild,
  type SafeStorageLike,
} from '../src/main/secret-store';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lumio-secrets-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** safeStorage simulé : « chiffre » par inversion + préfixe (jamais le clair), indisponibilité simulable. */
function fakeSafe(over: Partial<SafeStorageLike> = {}): SafeStorageLike & { available: boolean } {
  const state = { available: true };
  const self: SafeStorageLike & { available: boolean } = {
    get available() {
      return state.available;
    },
    set available(v: boolean) {
      state.available = v;
    },
    isEncryptionAvailable: () => state.available,
    encryptString: (p: string) => Buffer.from(`ENC:${[...p].reverse().join('')}`),
    decryptString: (b: Buffer) => [...b.toString().slice(4)].reverse().join(''),
    ...over,
  };
  return self;
}
const KEY = 'mcp:abc-123:env:API_KEY';

describe('SafeStorageSecretStore', () => {
  it('chiffre avant d’écrire : la valeur n’est jamais en clair sur disque', async () => {
    const file = join(dir, 'secrets.json');
    const store = new SafeStorageSecretStore(file, fakeSafe());
    await store.set(KEY, 'sk-valeur-tres-secrete');
    const onDisk = readFileSync(file, 'utf8');
    expect(onDisk).not.toContain('sk-valeur-tres-secrete');
    expect(onDisk).not.toContain(Buffer.from('sk-valeur-tres-secrete').toString('base64'));
    expect(JSON.parse(onDisk).entries[KEY]).toBeTruthy();
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o077).toBe(0);
    expect(await store.get(KEY)).toBe('sk-valeur-tres-secrete');
    // relecture par une nouvelle instance (redémarrage de l'app)
    expect(await new SafeStorageSecretStore(file, fakeSafe()).get(KEY)).toBe(
      'sk-valeur-tres-secrete',
    );
    expect(await store.keys()).toEqual([KEY]);
    await store.delete(KEY);
    expect(await store.get(KEY)).toBeUndefined();
    expect(readFileSync(file, 'utf8')).not.toContain(KEY);
  });

  it('chiffrement indisponible (ou trousseau de façade) : refus clair, rien d’écrit', async () => {
    const file = join(dir, 'secrets.json');
    const safe = fakeSafe();
    safe.available = false;
    const store = new SafeStorageSecretStore(file, safe);
    await expect(store.set(KEY, 'x-secret-value')).rejects.toThrow(/indisponible/);
    expect(() => readFileSync(file)).toThrow();
    const weak = new SafeStorageSecretStore(
      file,
      fakeSafe({ getSelectedStorageBackend: () => 'basic_text' }),
    );
    await expect(weak.set(KEY, 'x-secret-value')).rejects.toThrow(/indisponible/);
  });

  it('fichier corrompu : erreur, pas de perte silencieuse', async () => {
    const file = join(dir, 'secrets.json');
    await new SafeStorageSecretStore(file, fakeSafe()).set(KEY, 'valeur-1234');
    await import('node:fs').then((fs) => fs.writeFileSync(file, '{ pas du json'));
    await expect(new SafeStorageSecretStore(file, fakeSafe()).get(KEY)).rejects.toThrow(
      /illisible/,
    );
  });
});

describe('pont de secrets (processus principal ↔ core)', () => {
  function child() {
    const emitter = new EventEmitter();
    const replies: Array<Record<string, unknown>> = [];
    const c: BridgeChild = {
      on: (_e, cb) => emitter.on('message', cb),
      postMessage: (m) => replies.push(m as Record<string, unknown>),
    };
    return { c, replies, send: (m: unknown) => emitter.emit('message', m) };
  }
  const flush = () => new Promise((r) => setTimeout(r, 10));

  it('répond aux demandes valides, refuse les clés hors espace mcp:, ignore le reste', async () => {
    const store = new MemorySecretStoreLike();
    const { c, replies, send } = child();
    attachSecretBridge(c, store);
    send({ type: SECRET_REQUEST, id: 1, op: 'set', key: KEY, value: 'v-secret-1' });
    send({ type: SECRET_REQUEST, id: 2, op: 'get', key: KEY });
    send({ type: SECRET_REQUEST, id: 3, op: 'keys' });
    send({ type: SECRET_REQUEST, id: 4, op: 'get', key: '../../etc/passwd' }); // clé invalide
    send({ type: SECRET_REQUEST, id: 5, op: 'set', key: 'autre:cle', value: 'x' });
    send({ type: 'autre-chose', id: 6 });
    send('pas un objet');
    await flush();
    expect(replies).toEqual([
      { type: SECRET_REPLY, id: 1, ok: true },
      { type: SECRET_REPLY, id: 2, ok: true, value: 'v-secret-1' },
      { type: SECRET_REPLY, id: 3, ok: true, keys: [KEY] },
    ]);
  });

  it('accepte les clés API de fournisseurs (provider:opencode:apiKey, provider:deepseek:apiKey)', async () => {
    const store = new MemorySecretStoreLike();
    const { c, replies, send } = child();
    attachSecretBridge(c, store);
    send({
      type: SECRET_REQUEST,
      id: 1,
      op: 'set',
      key: 'provider:opencode:apiKey',
      value: 'sk-oc-local',
    });
    send({ type: SECRET_REQUEST, id: 2, op: 'get', key: 'provider:opencode:apiKey' });
    send({
      type: SECRET_REQUEST,
      id: 3,
      op: 'set',
      key: 'provider:deepseek:apiKey',
      value: 'sk-ds-local',
    });
    send({ type: SECRET_REQUEST, id: 4, op: 'delete', key: 'provider:opencode:apiKey' });
    send({ type: SECRET_REQUEST, id: 5, op: 'set', key: 'provider:../bad:apiKey', value: 'x' });
    await flush();
    expect(replies).toEqual([
      { type: SECRET_REPLY, id: 1, ok: true },
      { type: SECRET_REPLY, id: 2, ok: true, value: 'sk-oc-local' },
      { type: SECRET_REPLY, id: 3, ok: true },
      { type: SECRET_REPLY, id: 4, ok: true },
    ]);
  });

  it('erreur du stockage : réponse ok:false avec un message, sans la valeur', async () => {
    const { c, replies, send } = child();
    const failing = new SafeStorageSecretStore(
      join(dir, 's.json'),
      fakeSafe({ isEncryptionAvailable: () => false }),
    );
    attachSecretBridge(c, failing);
    send({ type: SECRET_REQUEST, id: 1, op: 'set', key: KEY, value: 'valeur-confidentielle' });
    await flush();
    expect(replies[0]).toMatchObject({
      id: 1,
      ok: false,
      error: expect.stringContaining('indisponible'),
    });
    expect(JSON.stringify(replies)).not.toContain('valeur-confidentielle');
  });
});
