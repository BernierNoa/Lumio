import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { FakeAdapter } from '../src/adapters/fake';
import { silentLogger } from '../src/logger';
import { startCore, type CoreHandle } from '../src/server';
import { hashPassword, verifyPassword, writeWebPassword, WEB_SESSION_COOKIE } from '../src/web';
import { fixture } from './helpers';

const TOKEN = 'test-token-0123456789abcdef';
const PASSWORD = 'correct horse battery staple';
let dir: string;
let root: string;
let core: CoreHandle | undefined;
const sockets: WebSocket[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lumio-web-'));
  root = join(dir, 'web');
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>Lumio</title>');
  writeFileSync(join(root, 'assets', 'app-1.js'), 'console.log(1)');
  writeFileSync(join(dir, 'secret.txt'), 'NE PAS SERVIR');
});

afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await core?.close();
  core = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const PROXY_SECRET = 'p'.repeat(40);

async function boot(opts: { password?: boolean; maxFailures?: number; proxy?: boolean } = {}) {
  if (opts.password !== false) writeWebPassword(dir, PASSWORD);
  core = await startCore({
    token: TOKEN,
    dataDir: dir,
    logger: silentLogger,
    adapters: { fake: new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }) },
    disableAgentScheduler: true,
    web: {
      root,
      publicOrigin: 'http://lumio.test',
      engine: 'fake',
      version: '9.9.9',
      failureDelayMs: 0,
      ...(opts.maxFailures ? { maxFailures: opts.maxFailures } : {}),
      ...(opts.proxy ? { proxySecret: PROXY_SECRET } : {}),
    },
  });
  return core;
}

const base = () => core!.url.replace(/^ws/, 'http');
const ORIGIN = { origin: 'http://lumio.test' };

async function login(password = PASSWORD, headers: Record<string, string> = ORIGIN) {
  return fetch(`${base()}/api/web/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ password }),
  });
}

async function cookieOf(): Promise<string> {
  const r = await login();
  expect(r.status).toBe(200);
  const set = r.headers.get('set-cookie')!;
  expect(set).toMatch(/HttpOnly/);
  expect(set).toMatch(/SameSite=Strict/);
  return set.split(';')[0]!;
}

function tryConnect(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    sockets.push(ws);
    ws.once('open', () => resolve(101));
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.once('error', () => undefined);
  });
}

describe('mot de passe', () => {
  it('hache avec scrypt et vérifie', () => {
    const h = hashPassword('abc');
    expect(h).toMatch(/^scrypt\$/);
    expect(verifyPassword('abc', h)).toBe(true);
    expect(verifyPassword('abd', h)).toBe(false);
    expect(verifyPassword('abc', 'n’importe quoi')).toBe(false);
  });

  it('refuse un mot de passe trop court', () => {
    expect(() => writeWebPassword(dir, 'court')).toThrow(/12 caractères/);
  });
});

describe('interface web', () => {
  it('sert index.html avec CSP, le repli SPA et les assets ; refuse la traversée', async () => {
    await boot();
    const home = await fetch(`${base()}/`);
    expect(home.status).toBe(200);
    expect(home.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(await home.text()).toContain('<title>Lumio</title>');
    expect((await fetch(`${base()}/code/projet`)).status).toBe(200);
    const asset = await fetch(`${base()}/assets/app-1.js`);
    expect(asset.headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${base()}/absent.js`)).status).toBe(404);
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt']) {
      const r = await fetch(`${base()}${p}`);
      expect(await r.text()).not.toContain('NE PAS SERVIR');
    }
  });

  it('connexion : bootstrap exige le cookie, ne renvoie jamais le jeton maître', async () => {
    await boot();
    expect((await fetch(`${base()}/api/web/bootstrap`)).status).toBe(401);
    expect((await login('mauvais')).status).toBe(401);
    expect((await login(PASSWORD, { origin: 'https://evil.test' })).status).toBe(403);
    const cookie = await cookieOf();
    const r = await fetch(`${base()}/api/web/bootstrap`, { headers: { cookie } });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { token: string; engine: string; version: string };
    expect(body).toMatchObject({ engine: 'fake', version: '9.9.9' });
    expect(body.token).not.toBe(TOKEN);
  });

  it('WebSocket : cookie + jeton dérivé + bonne origine ; jeton maître toujours accepté', async () => {
    await boot();
    const cookie = await cookieOf();
    const { token } = (await (
      await fetch(`${base()}/api/web/bootstrap`, { headers: { cookie } })
    ).json()) as { token: string };
    const url = `${core!.url}/?token=${token}`;
    expect(await tryConnect(url, { cookie, ...ORIGIN })).toBe(101);
    expect(await tryConnect(url, { cookie, origin: 'https://evil.test' })).toBe(401);
    expect(await tryConnect(url, ORIGIN)).toBe(401);
    expect(await tryConnect(`${core!.url}/?token=${'0'.repeat(64)}`, { cookie, ...ORIGIN })).toBe(
      401,
    );
    expect(await tryConnect(`${core!.url}/?token=${TOKEN}`, {})).toBe(101);
  });

  it('proxy authentifiant : session sans mot de passe, valable seulement avec le secret', async () => {
    await boot({ password: false, proxy: true });
    const bootstrap = (headers: Record<string, string>) =>
      fetch(`${base()}/api/web/bootstrap`, { headers });
    expect((await bootstrap({ 'x-lumio-proxy-auth': 'faux' })).status).toBe(401);
    const r = await bootstrap({ 'x-lumio-proxy-auth': PROXY_SECRET });
    expect(r.status).toBe(200);
    const cookie = r.headers.get('set-cookie')!.split(';')[0]!;
    const { token } = (await r.json()) as { token: string };
    const proxied = { cookie, 'x-lumio-proxy-auth': PROXY_SECRET };
    expect((await bootstrap(proxied)).headers.get('set-cookie')).toBeNull();
    const url = `${core!.url}/?token=${token}`;
    expect(await tryConnect(url, { ...proxied, ...ORIGIN })).toBe(101);
    // Cookie volé, hors du proxy : refusé (et la session est oubliée)
    expect(await tryConnect(url, { cookie, ...ORIGIN })).toBe(401);
    expect((await bootstrap({ cookie })).status).toBe(401);
  });

  it('déconnexion et changement de mot de passe invalident la session', async () => {
    await boot();
    const c1 = await cookieOf();
    await fetch(`${base()}/api/web/logout`, { method: 'POST', headers: { cookie: c1, ...ORIGIN } });
    expect((await fetch(`${base()}/api/web/bootstrap`, { headers: { cookie: c1 } })).status).toBe(
      401,
    );
    const c2 = await cookieOf();
    await new Promise((r) => setTimeout(r, 20));
    writeWebPassword(dir, 'un autre mot de passe');
    expect((await fetch(`${base()}/api/web/bootstrap`, { headers: { cookie: c2 } })).status).toBe(
      401,
    );
  });

  it('limite les tentatives et signale l’absence de mot de passe', async () => {
    await boot({ maxFailures: 2 });
    expect((await login('a')).status).toBe(401);
    expect((await login('b')).status).toBe(401);
    expect((await login(PASSWORD)).status).toBe(429);
    await core!.close();
    core = undefined;
    rmSync(join(dir, 'web-auth.json'));
    await boot({ password: false });
    expect((await login()).status).toBe(503);
    expect(WEB_SESSION_COOKIE).toBe('lumio_session');
  });
});
