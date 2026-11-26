import type { ServerMessage } from '@lumio/protocol';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SERVER_FEED_URL } from '../src/main/server-feed';
import { CoreError, type CoreClient } from '../src/renderer/src/core/client';
import { RemoteController } from '../src/renderer/src/remote/remote-controller';

const remoteInfo = {
  id: 'r1',
  name: 'VPS',
  host: 'h',
  port: 22,
  username: 'u',
  auth: 'agent' as const,
  hasSecret: false,
};

function fakeClient(handler: (cmd: Record<string, unknown>) => unknown) {
  const listeners = new Set<(m: ServerMessage) => void>();
  const calls: Array<Record<string, unknown>> = [];
  const client = {
    request: vi.fn((cmd: Record<string, unknown>, opts?: { timeoutMs?: number }) => {
      calls.push({ ...cmd, ...(opts?.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) });
      try {
        return Promise.resolve({
          type: 'reply',
          id: 'x',
          command: cmd['type'],
          data: handler(cmd),
        });
      } catch (e) {
        return Promise.reject(e);
      }
    }),
    subscribe: (l: (m: ServerMessage) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  } as unknown as CoreClient;
  return { client, calls, push: (m: ServerMessage) => listeners.forEach((l) => l(m)) };
}

describe('RemoteController (interface)', () => {
  it('clé d’hôte inconnue : demande de confirmation, puis connexion avec l’empreinte et bascule', async () => {
    let trusted = false;
    const local = fakeClient((cmd) => {
      if (cmd['type'] === 'remote.list') return { remotes: [remoteInfo], statuses: [] };
      if (cmd['type'] === 'remote.connect') {
        if (!cmd['trustFingerprint'])
          throw new CoreError('host_key_unknown', 'inconnue', { fingerprint: 'SHA256:abc' });
        trusted = true;
        return {};
      }
      return {};
    });
    const reload = vi.fn();
    const c = new RemoteController(local.client, local.client, null, reload);
    expect(await c.use('r1')).toBe(false);
    expect(c.store.getState().hostKey).toEqual({ remoteId: 'r1', fingerprint: 'SHA256:abc' });
    expect(reload).not.toHaveBeenCalled();

    expect(await c.trustAndUse(true)).toBe(true);
    expect(trusted).toBe(true);
    const connect = local.calls.filter((x) => x['type'] === 'remote.connect').at(-1);
    expect(connect).toMatchObject({ trustFingerprint: 'SHA256:abc' });
    expect(connect?.['timeoutMs']).toBeGreaterThan(60_000); // installation possible : délai long
    expect(c.store.getState().active).toBe('r1');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('suit les états diffusés ; les erreurs sont affichées ; supprimer le serveur affiché revient sur ce PC', async () => {
    const local = fakeClient((cmd) => {
      if (cmd['type'] === 'remote.connect')
        throw new CoreError('unknown_remote', 'Serveur inconnu');
      if (cmd['type'] === 'remote.list') return { remotes: [], statuses: [] };
      return {};
    });
    const reload = vi.fn();
    const c = new RemoteController(local.client, local.client, 'r1', reload);
    const stop = c.start();
    local.push({
      type: 'remote.status',
      status: { id: 'r1', state: 'installing', message: 'Envoi…' },
    });
    expect(c.store.getState().statuses['r1']?.state).toBe('installing');
    expect(await c.connect('r1')).toBe(false);
    expect(c.store.getState().error).toBe('Serveur inconnu');
    await c.remove('r1');
    expect(c.store.getState().active).toBeNull();
    expect(reload).toHaveBeenCalledOnce();
    stop();
  });

  it('le sélecteur de dossier interroge la machine affichée et résout avec le choix', async () => {
    const local = fakeClient(() => ({}));
    const active = fakeClient(() => ({ path: '/srv', parent: '/', home: '/root', dirs: ['app'] }));
    const c = new RemoteController(local.client, active.client, 'r1', () => undefined);
    const picked = c.pickFolder();
    expect(c.store.getState().picker).toBe(true);
    expect((await c.listDirs('/srv')).dirs).toEqual(['app']);
    expect(active.calls[0]).toEqual({ type: 'fs.listDirs', path: '/srv' });
    expect(local.calls).toHaveLength(0);
    c.finishPick('/srv/app');
    expect(await picked).toBe('/srv/app');
    expect(c.store.getState().picker).toBe(false);
  });
});

describe('flux du paquet serveur', () => {
  it('identique à publish.url d’electron-builder.yml', () => {
    const yml = readFileSync(join(__dirname, '..', 'electron-builder.yml'), 'utf8');
    expect(yml).toContain(`url: ${SERVER_FEED_URL}`);
  });
});
