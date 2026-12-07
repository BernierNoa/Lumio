import { decodeServerMessage, type RemoteStatus, type ServerMessage } from '@lumio/protocol';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, connect, type AddressInfo, type Server as NetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Server as SshServer, utils as sshUtils } from 'ssh2';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { listDirs } from '../src/fs-list';
import { createLogger } from '../src/logger';
import {
  RemoteManager,
  friendlyError,
  parseProbe,
  probeScript,
  shq,
  type RemoteManagerOptions,
} from '../src/remote/manager';
import { defaultPackageSource } from '../src/remote/server-package';
import {
  HostKeyError,
  connectSsh,
  fingerprintOf,
  type ExecResult,
  type SshConnector,
} from '../src/remote/ssh';
import { MemorySecretStore, FileSecretStore } from '../src/secrets';
import { startCore, type CoreHandle } from '../src/server';

const FP = 'SHA256:serveur-de-test';
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** Petit serveur TCP qui renvoie ce qu'il reçoit (tient lieu de cœur distant). */
async function echoServer(): Promise<NetServer> {
  const s = createServer((sock) => sock.pipe(sock));
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  cleanups.push(() => new Promise((r) => s.close(r)));
  return s;
}

/** Faux SSH : scripts reconnus par leur contenu, compteurs d'appels. */
function fakeSsh(opts: {
  fingerprint?: string;
  probe?: string;
  remotePort: number;
  token?: string;
  downloadFails?: boolean;
}) {
  const calls = { connect: 0, upload: 0, exec: [] as string[] };
  const connector: SshConnector = (_t, verify) => {
    calls.connect++;
    const fp = opts.fingerprint ?? FP;
    if (!verify(fp)) return Promise.reject(new HostKeyError(fp, undefined));
    const exec = (cmd: string): Promise<ExecResult> => {
      calls.exec.push(cmd);
      const ok = (stdout: string) => Promise.resolve({ code: 0, stdout, stderr: '' });
      if (cmd.includes('uname'))
        return ok(opts.probe ?? 'os=Linux arch=x86_64\nnode=/usr/bin/node\n');
      if (cmd.includes('createHash') && opts.downloadFails)
        return Promise.resolve({ code: 1, stdout: '', stderr: 'fetch failed\n' });
      if (cmd.includes('start.sh')) return ok(`{"pid":42,"port":${opts.remotePort}}\n`);
      if (cmd.includes('/data/token')) return ok(`${opts.token ?? 'x'.repeat(64)}\n`);
      return ok('ok\n');
    };
    return Promise.resolve({
      fingerprint: fp,
      exec,
      upload: () => {
        calls.upload++;
        return Promise.resolve();
      },
      forward: (port: number) => Promise.resolve(connect(port, '127.0.0.1')),
      onClose: () => undefined,
      close: () => undefined,
    });
  };
  return { connector, calls };
}

function manager(
  connector: SshConnector,
  dataDir = ':memory:',
  remotePackage?: RemoteManagerOptions['remotePackage'],
) {
  const m = new RemoteManager({
    dataDir,
    secrets: new MemorySecretStore(),
    version: '9.9.9',
    packageSource: () => Promise.resolve('/chemin/paquet.tar.gz'),
    ...(remotePackage ? { remotePackage } : {}),
    connector,
  });
  cleanups.push(() => m.dispose());
  const statuses: RemoteStatus[] = [];
  m.subscribe((s) => statuses.push(s));
  return { m, statuses };
}

describe('serveurs distants — enregistrement', () => {
  it('ne renvoie jamais le secret, ne l’écrit pas dans remotes.json ; changer d’hôte oublie l’empreinte', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-remotes-'));
    const { m } = manager(fakeSsh({ remotePort: 1 }).connector, dir);
    const r = await m.add({
      name: 'VPS',
      host: 'vps.exemple.fr',
      username: 'noa',
      auth: 'password',
      secret: 'mot-de-passe-secret',
    });
    expect(r).toMatchObject({ port: 22, hasSecret: true });
    expect(JSON.stringify(r)).not.toContain('mot-de-passe-secret');
    expect(readFileSync(join(dir, 'remotes.json'), 'utf8')).not.toContain('mot-de-passe-secret');

    m.store.trust(r.id, FP);
    expect((await m.update(r.id, { name: 'Prod' })).fingerprint).toBe(FP);
    expect((await m.update(r.id, { host: 'autre.exemple.fr' })).fingerprint).toBeUndefined();
    expect((await m.update(r.id, { secret: null })).hasSecret).toBe(false);

    // Relu depuis le disque.
    const again = manager(fakeSsh({ remotePort: 1 }).connector, dir).m;
    expect((await again.list()).remotes.map((x) => x.name)).toEqual(['Prod']);
    await again.remove(r.id);
    expect((await again.list()).remotes).toEqual([]);
  });

  it('refuse une clé sans chemin et un hôte invalide', async () => {
    const { m } = manager(fakeSsh({ remotePort: 1 }).connector);
    await expect(m.add({ name: 'x', host: 'h', username: 'u', auth: 'key' })).rejects.toThrow();
    await expect(
      m.add({ name: 'x', host: 'h; rm -rf /', username: 'u', auth: 'agent' }),
    ).rejects.toThrow();
  });
});

describe('serveurs distants — connexion', () => {
  it('première connexion : empreinte à confirmer, puis installation, démarrage et tunnel', async () => {
    const echo = await echoServer();
    const { connector, calls } = fakeSsh({ remotePort: (echo.address() as AddressInfo).port });
    const { m, statuses } = manager(connector);
    const r = await m.add({ name: 'VPS', host: 'h', username: 'u', auth: 'agent' });

    const err = await m.connect(r.id).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'host_key_unknown', details: { fingerprint: FP } });

    const { connection } = await m.connect(r.id, FP);
    expect(connection.url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+$/);
    expect(connection.token).toHaveLength(64);
    expect(calls.upload).toBe(1); // pas encore installé : paquet envoyé
    expect(calls.exec.some((c) => c.includes('install.sh'))).toBe(true);
    expect((await m.list()).remotes[0]?.fingerprint).toBe(FP);
    expect(statuses.map((s) => s.state)).toEqual([
      'connecting',
      'error',
      'connecting',
      'installing',
      'installing',
      'starting',
      'connected',
    ]);

    // Le tunnel mène bien au « cœur distant ».
    const port = Number(connection.url.split(':').at(-1));
    const sock = connect(port, '127.0.0.1');
    const echoed = await new Promise<string>((resolve) => {
      sock.once('data', (d) => resolve(d.toString()));
      sock.write('ping');
    });
    sock.destroy();
    expect(echoed).toBe('ping');

    // Idempotent : même connexion, aucune nouvelle session SSH.
    expect((await m.connect(r.id)).connection).toEqual(connection);
    expect(calls.connect).toBe(2);
  });

  it('le serveur télécharge lui-même le paquet (SHA-256 vérifié) ; repli sur l’envoi SFTP s’il échoue', async () => {
    const pkg = { base: 'https://flux.test/', name: 'lumio-server-linux-x64-9.9.9.tar.gz' };
    const echo = await echoServer();
    const port = (echo.address() as AddressInfo).port;

    const ok = fakeSsh({ remotePort: port });
    const a = manager(ok.connector, ':memory:', () => Promise.resolve(pkg));
    const ra = await a.m.add({ name: 'VPS', host: 'h', username: 'u', auth: 'agent' });
    await a.m.connect(ra.id, FP);
    expect(ok.calls.upload).toBe(0);
    const dl = ok.calls.exec.find((c) => c.includes('createHash'));
    expect(dl).toContain(pkg.base);
    expect(dl).toContain(pkg.name);
    expect(ok.calls.exec.some((c) => c.includes('install.sh'))).toBe(true);

    const ko = fakeSsh({ remotePort: port, downloadFails: true });
    const b = manager(ko.connector, ':memory:', () => Promise.resolve(pkg));
    const rb = await b.m.add({ name: 'VPS', host: 'h', username: 'u', auth: 'agent' });
    await b.m.connect(rb.id, FP);
    expect(ko.calls.upload).toBe(1);
  });

  it('clé d’hôte changée : refus explicite avec les deux empreintes', async () => {
    const { m } = manager(fakeSsh({ remotePort: 1, fingerprint: 'SHA256:pirate' }).connector);
    const r = await m.add({ name: 'VPS', host: 'h', username: 'u', auth: 'agent' });
    m.store.trust(r.id, FP);
    await expect(m.connect(r.id)).rejects.toMatchObject({
      code: 'host_key_changed',
      details: { fingerprint: 'SHA256:pirate', expected: FP },
    });
  });

  it('déjà installé : rien n’est envoyé ; système ou Node incompatibles : erreur claire', async () => {
    const echo = await echoServer();
    const port = (echo.address() as AddressInfo).port;
    const installed = fakeSsh({
      remotePort: port,
      probe: 'os=Linux arch=x86_64\nnode=/usr/bin/node\ninstalled=0.1.5\n',
    });
    const a = manager(installed.connector).m;
    const r = await a.add({ name: 'VPS', host: 'h', username: 'u', auth: 'agent' });
    await a.connect(r.id, FP);
    expect(installed.calls.upload).toBe(0);

    const mac = manager(fakeSsh({ remotePort: port, probe: 'os=Darwin arch=arm64\n' }).connector).m;
    const r2 = await mac.add({ name: 'Mac', host: 'h', username: 'u', auth: 'agent' });
    await expect(mac.connect(r2.id, FP)).rejects.toMatchObject({
      code: 'remote_error',
      message: expect.stringMatching(/Linux x86_64 requis/),
    });

    const nonode = manager(
      fakeSsh({ remotePort: port, probe: 'os=Linux arch=x86_64\n' }).connector,
    ).m;
    const r3 = await nonode.add({ name: 'Sans node', host: 'h', username: 'u', auth: 'agent' });
    await expect(nonode.connect(r3.id, FP)).rejects.toThrow(/Node\.js 22/);
  });

  it('sonde : analyse de la sortie et citation des arguments', () => {
    expect(parseProbe('os=Linux arch=x86_64\nnode=/home/a b/node\ninstalled=0.1.5\n')).toEqual({
      os: 'Linux',
      arch: 'x86_64',
      node: '/home/a b/node',
      installed: '0.1.5',
    });
    expect(probeScript('1.2.3')).toContain('.lumio-server/1.2.3/.installed');
    expect(probeScript('1.2.3')).not.toContain('1.2".*/');
    expect(shq("a'b")).toBe(`'a'\\''b'`);
  });
});

describe('serveurs distants — transport SSH réel (ssh2)', () => {
  it('vérifie la clé d’hôte, s’authentifie, exécute et redirige un port', async () => {
    const hostKey = sshUtils.generateKeyPairSync('ed25519');
    const pub = sshUtils.parseKey(hostKey.public);
    if (pub instanceof Error) throw pub;
    const expected = fingerprintOf(pub.getPublicSSH());
    const echo = await echoServer();
    const server = new SshServer({ hostKeys: [hostKey.private] }, (client) => {
      client.on('authentication', (ctx) => {
        if (ctx.method === 'password' && ctx.password === 'bon') ctx.accept();
        else ctx.reject(['password']);
      });
      client.on('ready', () => {
        client.on('session', (accept) => {
          accept().on('exec', (acc, _rej, info) => {
            const ch = acc();
            ch.write(`exec:${info.command}`);
            ch.exit(0);
            ch.end();
          });
        });
        client.on('tcpip', (accept, _rej, info) => {
          const ch = accept();
          const sock = connect(info.destPort, '127.0.0.1');
          ch.pipe(sock).pipe(ch);
        });
      });
      client.on('error', () => undefined);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    cleanups.push(() => new Promise((r) => server.close(r)));
    const port = (server.address() as AddressInfo).port;
    const target = { host: '127.0.0.1', port, username: 'u', auth: 'password' as const };

    // Empreinte refusée : HostKeyError porte l'empreinte présentée.
    const refused = await connectSsh({ ...target, secret: 'bon' }, () => false).catch(
      (e: unknown) => e,
    );
    expect(refused).toBeInstanceOf(HostKeyError);
    expect((refused as HostKeyError).fingerprint).toBe(expected);

    await expect(connectSsh({ ...target, secret: 'mauvais' }, () => true)).rejects.toThrow();

    const s = await connectSsh({ ...target, secret: 'bon' }, (fp) => fp === expected);
    cleanups.push(() => s.close());
    expect(s.fingerprint).toBe(expected);
    expect((await s.exec('uname')).stdout).toBe('exec:uname');
    const stream = await s.forward((echo.address() as AddressInfo).port);
    const echoed = await new Promise<string>((resolve) => {
      stream.once('data', (d: Buffer) => resolve(d.toString()));
      stream.write('via ssh');
    });
    expect(echoed).toBe('via ssh');
  });

  it('format d’empreinte OpenSSH', () => {
    const key = Buffer.from('cle');
    const b64 = createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
    expect(fingerprintOf(key)).toBe(`SHA256:${b64}`);
  });
});

describe('paquet serveur', () => {
  const name = 'lumio-server-linux-x64-1.0.0.tar.gz';
  const body = Buffer.from('contenu du paquet');
  const sum = createHash('sha256').update(body).digest('hex');
  const fakeFetch = (sums: string) =>
    ((url: string) =>
      Promise.resolve(
        url.endsWith('SHA256SUMS.txt')
          ? new Response(sums)
          : url.endsWith(name)
            ? new Response(body)
            : new Response('', { status: 404 }),
      )) as unknown as typeof fetch;

  it('télécharge, vérifie le SHA-256 et met en cache', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'lumio-pkg-'));
    const src = defaultPackageSource({
      cacheDir,
      feedUrl: 'https://maj.exemple.fr/x',
      fetchImpl: fakeFetch(`${sum}  ${name}\nabc  autre.exe\n`),
    });
    const p = await src('1.0.0');
    expect(readFileSync(p)).toEqual(body);
    // En cache : plus aucun accès réseau.
    const offline = defaultPackageSource({
      cacheDir,
      feedUrl: 'https://maj.exemple.fr/x',
      fetchImpl: (() => Promise.reject(new Error('réseau'))) as unknown as typeof fetch,
    });
    expect(await offline('1.0.0')).toBe(p);
  });

  it('refuse un paquet corrompu ou absent du flux', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'lumio-pkg-'));
    const bad = defaultPackageSource({
      cacheDir,
      feedUrl: 'https://maj.exemple.fr/x/',
      fetchImpl: fakeFetch(`${'0'.repeat(64)}  ${name}\n`),
    });
    await expect(bad('1.0.0')).rejects.toThrow(/corrompu/);
    const missing = defaultPackageSource({
      cacheDir,
      feedUrl: 'https://maj.exemple.fr/x/',
      fetchImpl: fakeFetch('abc  autre.exe\n'),
    });
    await expect(missing('1.0.0')).rejects.toThrow(/non publié/);
    await expect(defaultPackageSource({ cacheDir })('1.0.0')).rejects.toThrow(/flux/);
  });
});

describe('cœur : fs.listDirs, remote.* et secrets en fichier', () => {
  it('liste les dossiers (sans fichiers ni dossiers cachés), refuse les chemins relatifs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-ls-'));
    mkdirSync(join(dir, 'b-projet'));
    mkdirSync(join(dir, 'a-projet'));
    mkdirSync(join(dir, '.cache'));
    writeFileSync(join(dir, 'fichier.txt'), '');
    expect(listDirs(dir, '/home/x')).toMatchObject({ path: dir, dirs: ['a-projet', 'b-projet'] });
    expect(listDirs(undefined, dir).path).toBe(dir);
    expect(() => listDirs('relatif', dir)).toThrow(/absolu/);
    expect(() => listDirs(join(dir, 'fichier.txt'), dir)).toThrow(/illisible/);
  });

  it('WS : remote.list et diffusion d’état sur le cœur local ; refus sur un cœur sans gestionnaire', async () => {
    const TOKEN = 't'.repeat(32);
    const logger = createLogger({ level: 'error', secrets: [TOKEN] });
    const run = async (remote?: RemoteManager) => {
      const core: CoreHandle = await startCore({
        token: TOKEN,
        dataDir: ':memory:',
        logger,
        adapters: {},
        ...(remote ? { remote } : {}),
      });
      cleanups.push(() => core.close());
      const ws = new WebSocket(`${core.url}/?token=${TOKEN}`);
      cleanups.push(() => ws.close());
      const messages: ServerMessage[] = [];
      ws.on('message', (d) => messages.push(decodeServerMessage(d.toString())));
      await new Promise((r) => ws.once('open', r));
      const call = async (id: string, msg: Record<string, unknown>) => {
        ws.send(JSON.stringify({ id, ...msg }));
        for (let i = 0; i < 200; i++) {
          const m = messages.find((x) => 'id' in x && x.id === id);
          if (m) return m;
          await new Promise((r) => setTimeout(r, 10));
        }
        throw new Error('pas de réponse');
      };
      return { call, messages };
    };

    const { m } = manager(fakeSsh({ remotePort: 1 }).connector);
    const local = await run(m);
    const added = await local.call('1', {
      type: 'remote.add',
      remote: { name: 'VPS', host: 'h', username: 'u', auth: 'agent' },
    });
    expect(added).toMatchObject({ type: 'reply', data: { remote: { name: 'VPS' } } });
    expect(await local.call('2', { type: 'remote.list' })).toMatchObject({
      data: { statuses: [{ state: 'disconnected' }] },
    });
    const id = (added as { data: { remote: { id: string } } }).data.remote.id;
    await local.call('3', { type: 'remote.connect', remoteId: id });
    expect(local.messages.some((x) => x.type === 'remote.status')).toBe(true);

    const distant = await run();
    expect(await distant.call('1', { type: 'remote.list' })).toMatchObject({
      type: 'error',
      error: { code: 'not_implemented' },
    });
  });

  it('FileSecretStore : persiste en 0600', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'lumio-sec-')), 'secrets.json');
    const s = new FileSecretStore(file);
    await s.set('a', '1');
    await s.set('b', '2');
    await s.delete('a');
    expect(await new FileSecretStore(file).keys()).toEqual(['b']);
    if (process.platform !== 'win32') {
      const { statSync } = await import('node:fs');
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
  });
});

describe('serveurs distants — réseau filtré', () => {
  it('message actionnable pour un délai de poignée de main, erreurs métier inchangées', () => {
    const t = new Error('Timed out while waiting for handshake');
    expect(friendlyError(t, 22, [])).toContain('Port 22 injoignable');
    expect(friendlyError(t, 22, [443])).toContain('22, 443');
    expect(friendlyError(new Error('Authentification refusée'), 22, [])).toBe(
      'Authentification refusée',
    );
  });
});
