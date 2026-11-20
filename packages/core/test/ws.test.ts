import type { AgentEvent, ServerMessage } from '@lumio/protocol';
import { decodeServerMessage } from '@lumio/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { FakeAdapter } from '../src/adapters/fake';
import { startCore, type CoreHandle } from '../src/server';
import { silentLogger } from '../src/logger';
import { fixture, waitFor } from './helpers';

const TOKEN = 'test-token-0123456789abcdef';
let core: CoreHandle | undefined;
const sockets: WebSocket[] = [];

async function boot() {
  core = await startCore({
    token: TOKEN,
    dataDir: ':memory:',
    logger: silentLogger,
    adapters: { fake: new FakeAdapter({ fixture: fixture('fake-permission.jsonl') }) },
  });
  return core;
}

afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await core?.close();
  core = undefined;
});

/** Résultat d'une tentative de connexion : ouverte, ou code HTTP renvoyé à l'upgrade. */
function tryConnect(
  url: string,
  headers?: Record<string, string>,
): Promise<{ ok: true; ws: WebSocket } | { ok: false; status: number }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    sockets.push(ws);
    ws.once('open', () => resolve({ ok: true, ws }));
    ws.once('unexpected-response', (_req, res) =>
      resolve({ ok: false, status: res.statusCode ?? 0 }),
    );
    ws.once('error', () => undefined);
  });
}

async function client(c: CoreHandle) {
  const r = await tryConnect(`${c.url}/?token=${TOKEN}`);
  if (!r.ok) throw new Error(`connexion refusée (${r.status})`);
  const messages: ServerMessage[] = [];
  const raw: string[] = [];
  r.ws.on('message', (d) => {
    raw.push(d.toString());
    messages.push(decodeServerMessage(d.toString()));
  });
  let n = 0;
  return {
    ws: r.ws,
    messages,
    raw,
    send: (obj: unknown) => r.ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)),
    cmd: (type: string, params: Record<string, unknown> = {}) => {
      const id = `c${++n}`;
      r.ws.send(JSON.stringify({ id, type, ...params }));
      return id;
    },
    reply: (id: string) =>
      waitFor(
        () => messages.find((m) => (m.type === 'reply' || m.type === 'error') && m.id === id),
        3000,
        `réponse ${id}`,
      ),
    events: () =>
      messages
        .filter((m): m is { type: 'event'; event: AgentEvent } => m.type === 'event')
        .map((m) => m.event),
  };
}

describe('serveur WebSocket — authentification', () => {
  it('écoute sur 127.0.0.1', async () => {
    const c = await boot();
    expect(c.host).toBe('127.0.0.1');
    expect(c.url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+$/);
  });

  it('refuse la connexion sans jeton (401)', async () => {
    const c = await boot();
    expect(await tryConnect(c.url)).toEqual({ ok: false, status: 401 });
  });

  it('refuse un jeton invalide (401)', async () => {
    const c = await boot();
    expect(await tryConnect(`${c.url}/?token=mauvais`)).toEqual({ ok: false, status: 401 });
    expect(await tryConnect(c.url, { authorization: 'Bearer mauvais' })).toEqual({
      ok: false,
      status: 401,
    });
    expect(await tryConnect(`${c.url}/?token=${TOKEN}x`)).toEqual({ ok: false, status: 401 });
  });

  it('accepte le bon jeton (query ou Bearer) et annonce `ready`', async () => {
    const c = await boot();
    for (const [url, headers] of [
      [`${c.url}/?token=${TOKEN}`, undefined],
      [c.url, { authorization: `Bearer ${TOKEN}` }],
    ] as const) {
      const ws = new WebSocket(url, { headers });
      sockets.push(ws);
      const first = await new Promise<string>((res, rej) => {
        ws.once('message', (d) => res(d.toString()));
        ws.once('unexpected-response', () => rej(new Error('refusé')));
      });
      expect(JSON.parse(first)).toEqual({ type: 'ready', protocol: 1 });
    }
  });

  it('refuse de démarrer sur un hôte non local ou avec un jeton trop court', async () => {
    await expect(
      startCore({
        token: TOKEN,
        dataDir: ':memory:',
        host: '0.0.0.0',
        adapters: {},
        logger: silentLogger,
      }),
    ).rejects.toThrow(/non local/);
    await expect(
      startCore({ token: 'court', dataDir: ':memory:', adapters: {}, logger: silentLogger }),
    ).rejects.toThrow(/trop court/);
  });
});

describe('serveur WebSocket — validation des messages', () => {
  it('rejette un message invalide avec une erreur typée, jamais en silence', async () => {
    const c = await client(await boot());
    c.send('{pas du json');
    c.send({ id: 'x1', type: 'session.explode' });
    c.send({ type: 'session.list' }); // sans id
    c.send({ id: 'x2', type: 'session.setMode', sessionId: 's', mode: 'bypassPermissions' });
    await waitFor(
      () => c.messages.filter((m) => m.type === 'error').length === 4,
      3000,
      '4 erreurs',
    );

    const errors = c.messages.filter(
      (m): m is Extract<ServerMessage, { type: 'error' }> => m.type === 'error',
    );
    expect(errors.map((e) => e.error.code)).toEqual([
      'invalid_json',
      'invalid_message',
      'invalid_message',
      'invalid_message',
    ]);
    expect(errors[2]?.error.details).toBeDefined();
  });

  it('une erreur métier est typée et corrélée à l’id de la commande', async () => {
    const c = await client(await boot());
    const r1 = await c.reply(c.cmd('session.send', { sessionId: 'inconnue', text: 'x' }));
    expect(r1).toMatchObject({ type: 'error', error: { code: 'unknown_session' } });
    const r2 = await c.reply(c.cmd('mcp.test', { serverId: 'inconnu' }));
    expect(r2).toMatchObject({ type: 'error', error: { code: 'unknown_mcp' } });
  });

  it('toute sortie est valide : chaque message reçu se décode avec le schéma serveur', async () => {
    const c = await client(await boot());
    const id = c.cmd('session.create', { kind: 'code', engine: 'fake', cwd: '/tmp/x' });
    const rep = await c.reply(id);
    expect(rep).toMatchObject({ type: 'reply', command: 'session.create' });
    expect(c.raw.length).toBeGreaterThan(0);
    for (const line of c.raw) expect(() => decodeServerMessage(line)).not.toThrow();
  });
});

describe('serveur WebSocket — tour complet', () => {
  it('crée une session, envoie, reçoit les événements, répond à la permission, rejoue le journal', async () => {
    const c = await client(await boot());
    const created = await c.reply(
      c.cmd('session.create', { kind: 'code', engine: 'fake', cwd: '/tmp/x' }),
    );
    if (created.type !== 'reply' || created.command !== 'session.create')
      throw new Error('reply attendu');
    const sessionId = created.data.session.id;

    c.cmd('session.send', { sessionId, text: 'crée hello.txt' });
    const req = await waitFor(
      () => c.events().find((e) => e.type === 'permission.request'),
      3000,
      'permission.request',
    );
    if (req.type !== 'permission.request') throw new Error('x');
    await c.reply(
      c.cmd('permission.respond', { sessionId, requestId: req.requestId, decision: 'allow' }),
    );
    await waitFor(
      () => c.events().find((e) => e.type === 'turn.completed'),
      3000,
      'turn.completed',
    );

    const got = await c.reply(c.cmd('session.get', { sessionId }));
    if (got.type !== 'reply' || got.command !== 'session.get') throw new Error('reply attendu');
    expect(got.data.events.map((e) => e.type)).toEqual(c.events().map((e) => e.type));
    expect(got.data.session.status).toBe('idle');

    const part = await c.reply(c.cmd('session.get', { sessionId, afterSeq: 5 }));
    if (part.type !== 'reply' || part.command !== 'session.get') throw new Error('reply attendu');
    expect(part.data.events[0]?.seq).toBe(6);
  });
});
