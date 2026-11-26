import { describe, expect, it } from 'vitest';
import { ClientMessageSchema, RemoteHostInput, serverPackageName } from '../src';

describe('protocole — serveurs distants', () => {
  it('valide un serveur (port par défaut 22) et refuse hôte/utilisateur dangereux', () => {
    expect(
      RemoteHostInput.parse({
        name: 'VPS',
        host: 'vps.exemple.fr',
        username: 'noa',
        auth: 'agent',
      }),
    ).toMatchObject({ port: 22 });
    for (const bad of [
      { host: 'a b' },
      { host: '$(id)' },
      { username: 'noa;rm' },
      { auth: 'key' }, // sans chemin de clé
      { port: 70000 },
    ])
      expect(
        RemoteHostInput.safeParse({ name: 'x', host: 'h', username: 'u', auth: 'agent', ...bad })
          .success,
      ).toBe(false);
  });

  it('commandes remote.* et fs.listDirs', () => {
    expect(
      ClientMessageSchema.safeParse({
        id: '1',
        type: 'remote.connect',
        remoteId: 'r',
        trustFingerprint: 'SHA256:x',
      }).success,
    ).toBe(true);
    expect(ClientMessageSchema.safeParse({ id: '1', type: 'fs.listDirs' }).success).toBe(true);
    expect(ClientMessageSchema.safeParse({ id: '1', type: 'remote.connect' }).success).toBe(false);
    expect(serverPackageName('1.2.3')).toBe('lumio-server-linux-x64-1.2.3.tar.gz');
  });
});

describe('pont de secrets — clés des serveurs distants', () => {
  it('accepte remote:<id>, refuse le reste', async () => {
    const { SecretKey } = await import('../src');
    expect(SecretKey.safeParse('remote:7b0c1f2e-1234-4abc-9def-0123456789ab').success).toBe(true);
    expect(SecretKey.safeParse('remote:../x').success).toBe(false);
    expect(SecretKey.safeParse('autre:x').success).toBe(false);
  });
});
