import type { ServerMessage } from '@lumio/protocol';
import { decodeServerMessage } from '@lumio/protocol';
import { createECDH, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { FakeAdapter } from '../src/adapters/fake';
import { silentLogger } from '../src/logger';
import { decryptPayload, generateVapidKeys } from '../src/push-crypto';
import { startCore, type CoreHandle } from '../src/server';
import { writeWebPassword } from '../src/web';
import { fixture, waitFor } from './helpers';

const TOKEN = 'test-token-0123456789abcdef';
const PASSWORD = 'correct horse battery staple';
const ORIGIN = 'http://lumio.test';
const ecdh = createECDH('prime256v1');
ecdh.generateKeys();
const auth = randomBytes(16);

let dir: string;
let core: CoreHandle;
let ws: WebSocket;
let cookie: string;
let payloads: { title: string; body: string; action?: { token: string; canApprove: boolean } }[];
let messages: ServerMessage[];
const realFetch = globalThis.fetch;

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  realFetch(`${core.url.replace(/^ws/, 'http')}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });

let n = 0;
async function cmd<T>(type: string, params: Record<string, unknown>): Promise<T> {
  const id = `c${++n}`;
  ws.send(JSON.stringify({ id, type, ...params }));
  const m = await waitFor(
    () => messages.find((x) => (x.type === 'reply' || x.type === 'error') && x.id === id),
    3000,
    type,
  );
  if (m.type !== 'reply') throw new Error(JSON.stringify(m));
  return m.data as T;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lumio-push-'));
  mkdirSync(join(dir, 'web'));
  writeFileSync(join(dir, 'web', 'index.html'), '<title>Lumio</title>');
  writeWebPassword(dir, PASSWORD);
  const keys = generateVapidKeys('mailto:test@example.org');
  vi.stubEnv('LUMIO_VAPID_PUBLIC_KEY', keys.publicKey);
  vi.stubEnv('LUMIO_VAPID_PRIVATE_KEY', keys.privateKey);
  vi.stubEnv('LUMIO_VAPID_SUBJECT', keys.subject);
  payloads = [];
  messages = [];
  vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
    if (!String(url).startsWith('https://push.example/')) return realFetch(url, init);
    const clear = decryptPayload(Buffer.from(init!.body as Uint8Array), ecdh.getPrivateKey(), auth);
    payloads.push(JSON.parse(clear.toString('utf8')) as (typeof payloads)[number]);
    return new Response('', { status: 201 });
  });
  core = await startCore({
    token: TOKEN,
    dataDir: dir,
    logger: silentLogger,
    adapters: { fake: new FakeAdapter({ fixture: fixture('fake-permission.jsonl') }) },
    disableAgentScheduler: true,
    web: { root: join(dir, 'web'), publicOrigin: ORIGIN, engine: 'fake', version: '9.9.9' },
  });
  ws = new WebSocket(`${core.url}/?token=${TOKEN}`);
  ws.on('message', (d) => messages.push(decodeServerMessage(d.toString())));
  await new Promise((r) => ws.once('open', r));
  const login = await post('/api/web/login', { password: PASSWORD });
  cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const sub = await post(
    '/api/push/subscribe',
    {
      endpoint: 'https://push.example/1',
      keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') },
      deviceLabel: 'Test',
    },
    { cookie },
  );
  expect(sub.status).toBe(201);
});

afterEach(async () => {
  ws.terminate();
  await core.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it('workflow : chaque validation a son propre jeton, et le run continue depuis le téléphone', async () => {
  const { workflow } = await cmd<{ workflow: { id: string } }>('workflow.create', {
    draft: {
      name: 'Valid',
      trigger: { type: 'manual' },
      steps: [
        { type: 'approval', id: 'un', prompt: 'Première ?', content: 'court' },
        { type: 'approval', id: 'deux', prompt: 'Seconde ?', content: 'x'.repeat(500) },
        { type: 'transform', id: 'fin', template: 'FAIT' },
      ],
    },
  });
  await cmd('workflow.run', { workflowId: workflow.id });
  await waitFor(() => payloads.length === 1, 3000, 'première notification');
  const first = payloads[0]!;
  expect(first).toMatchObject({ body: 'Première ?\ncourt', action: { canApprove: true } });

  const body = { token: first.action!.token, decision: 'approve' };
  expect((await post('/api/push/action', body)).status).toBe(401);
  expect((await post('/api/push/action', body, { cookie })).status).toBe(200);

  await waitFor(() => payloads.length === 2, 3000, 'seconde notification');
  const second = payloads[1]!;
  // Contenu trop long pour la notification : pas d'accord à distance.
  expect(second).toMatchObject({ body: 'Seconde ?', action: { canApprove: false } });
  expect((await post('/api/push/action', body, { cookie })).status).toBe(409);
  const token = second.action!.token;
  expect((await post('/api/push/action', { token, decision: 'approve' }, { cookie })).status).toBe(
    403,
  );
  expect((await post('/api/push/action', { token, decision: 'reject' }, { cookie })).status).toBe(
    200,
  );
  const { runs } = await cmd<{ runs: { status: string }[] }>('workflow.runs', {
    workflowId: workflow.id,
  });
  expect(runs[0]!.status).toBe('cancelled');
});
