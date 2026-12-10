import { createECDH, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  decryptPayload,
  encryptPayload,
  generateVapidKeys,
  vapidAuthorization,
  vapidPublicKeyFromPrivate,
  verifyVapidJwt,
} from '../src/push-crypto';
import { PushService } from '../src/push';
import { openStorage, type Storage } from '../src/storage/db';
import { pushSubscriptions } from '../src/storage/schema';
import { eq } from 'drizzle-orm';
import { waitFor } from './helpers';

let storage: Storage;
let clock: number;
let sent: Array<{ url: string; headers: Headers; body: Uint8Array }>;
let status: number;

const ua = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    privateKey: ecdh.getPrivateKey(),
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: randomBytes(16),
  };
};

const makeService = (prefs?: { runFinished: boolean; approvalPending: boolean; cronError: boolean }) =>
  new PushService(storage.db, {
    now: () => clock,
    vapid: generateVapidKeys('mailto:test@example.org'),
    ...(prefs ? { preferences: () => prefs } : {}),
    fetch: (async (url: URL | string, init?: RequestInit) => {
      sent.push({
        url: String(url),
        headers: new Headers(init?.headers),
        body: init?.body as Uint8Array,
      });
      return new Response('', { status });
    }) as typeof fetch,
  });

const event = (dedupKey = 'run_finished:wf:success') => ({
  type: 'run_finished' as const,
  title: '« Brief du matin » terminé',
  body: 'ok',
  url: '#/workflows',
  dedupKey,
});

beforeEach(() => {
  storage = openStorage(':memory:');
  clock = 1_800_000_000_000;
  sent = [];
  status = 201;
});

afterEach(() => storage.close());

describe('Web Push (VAPID + aes128gcm)', () => {
  it('signe un jeton VAPID vérifiable avec la clé publique', () => {
    const keys = generateVapidKeys('mailto:test@example.org');
    expect(vapidPublicKeyFromPrivate(keys.privateKey)).toBe(keys.publicKey);
    const auth = vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', keys, clock);
    const token = /t=([^,]+)/.exec(auth)![1]!;
    expect(auth).toContain(`k=${keys.publicKey}`);
    expect(verifyVapidJwt(token, keys.publicKey)).toBe(true);
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as {
      aud: string;
      sub: string;
    };
    expect(payload).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'mailto:test@example.org' });
  });

  it('chiffre un payload déchiffrable par le navigateur', () => {
    const browser = ua();
    const payload = Buffer.from(JSON.stringify({ title: 'Lumio', body: 'Bonjour' }), 'utf8');
    const { body } = encryptPayload(
      { p256dh: browser.p256dh, auth: browser.auth.toString('base64url') },
      payload,
    );
    expect(body.readUInt32BE(16)).toBe(4096);
    expect(body.readUInt8(20)).toBe(65);
    expect(decryptPayload(body, browser.privateKey, browser.auth)).toEqual(payload);
  });

  it('refuse des clés de navigateur invalides', () => {
    expect(() => encryptPayload({ p256dh: 'court', auth: 'x' }, Buffer.from('a'))).toThrow();
  });
});

describe('abonnements', () => {
  it('ajoute, liste et supprime un abonnement', () => {
    const push = makeService();
    const browser = ua();
    const info = push.add({
      endpoint: 'https://push.example/1',
      keys: { p256dh: browser.p256dh, auth: browser.auth.toString('base64url') },
      deviceLabel: 'Firefox · Linux',
    });
    expect(info).toMatchObject({ active: true, deviceLabel: 'Firefox · Linux' });
    expect(push.list()).toHaveLength(1);
    expect(push.countActive()).toBe(1);
    expect(push.remove('https://push.example/1')).toBe(true);
    expect(push.list()).toHaveLength(0);
  });

  it('réabonne le même endpoint sans doublon (nouvelles clés)', () => {
    const push = makeService();
    const first = ua();
    const second = ua();
    push.add({
      endpoint: 'https://push.example/1',
      keys: { p256dh: first.p256dh, auth: first.auth.toString('base64url') },
      deviceLabel: 'A',
    });
    clock += 1_000;
    push.add({
      endpoint: 'https://push.example/1',
      keys: { p256dh: second.p256dh, auth: second.auth.toString('base64url') },
      deviceLabel: 'B',
    });
    expect(push.list()).toHaveLength(1);
    const row = storage.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, 'https://push.example/1'))
      .get();
    expect(row).toMatchObject({ p256dh: second.p256dh, deviceLabel: 'B', active: true });
  });
});

describe('notifications', () => {
  it('respecte les préférences par type d’événement', () => {
    const push = makeService({ runFinished: false, approvalPending: true, cronError: true });
    expect(push.notify(event())).toBeNull();
    expect(
      push.notify({ ...event('approval_pending:wf'), type: 'approval_pending' }),
    ).toMatchObject({ count: 1 });
  });

  it('regroupe les notifications identiques dans une fenêtre de 60 s (un seul envoi)', async () => {
    const push = makeService();
    const browser = ua();
    push.add({
      endpoint: 'https://push.example/1',
      keys: { p256dh: browser.p256dh, auth: browser.auth.toString('base64url') },
      deviceLabel: 'Test',
    });
    const seen: number[] = [];
    push.subscribe((n) => seen.push(n.count));
    expect(push.notify(event())!.count).toBe(1);
    clock += 10_000;
    expect(push.notify(event())!.count).toBe(2);
    clock += 20_000;
    expect(push.notify(event())!.count).toBe(3);
    await waitFor(() => sent.length === 1, 2000, 'un seul envoi push');
    expect(seen).toEqual([1, 2, 3]);
    expect(sent[0]!.headers.get('content-encoding')).toBe('aes128gcm');
    expect(sent[0]!.headers.get('authorization')).toMatch(/^vapid t=/);
    const payload = decryptPayload(
      Buffer.from(sent[0]!.body),
      browser.privateKey,
      browser.auth,
    ).toString('utf8');
    expect(JSON.parse(payload)).toMatchObject({ title: '« Brief du matin » terminé' });

    clock += 61_000;
    expect(push.notify(event())!.count).toBe(1);
    await waitFor(() => sent.length === 2, 2000, 'nouvel envoi après la fenêtre');
  });

  it('désactive un abonnement refusé par le service de push (410)', async () => {
    const push = makeService();
    const browser = ua();
    push.add({
      endpoint: 'https://push.example/1',
      keys: { p256dh: browser.p256dh, auth: browser.auth.toString('base64url') },
      deviceLabel: 'Test',
    });
    status = 410;
    push.notify(event());
    await waitFor(() => push.countActive() === 0, 2000, 'abonnement désactivé');
  });

  it('n’envoie rien sans clé VAPID ni abonnement', async () => {
    const push = new PushService(storage.db, { now: () => clock });
    expect(push.notify(event())).toMatchObject({ count: 1 });
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toHaveLength(0);
  });
});

describe('migration 0015', () => {
  const folder = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');

  it('crée les tables push_subscriptions et notifications', () => {
    const names = storage.raw
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    expect(names.map((n) => n.name)).toEqual(
      expect.arrayContaining(['push_subscriptions', 'notifications']),
    );
  });

  it('est réversible : le fichier .down.sql supprime les tables', () => {
    const down = join(folder, '0015_push_notifications.down.sql');
    expect(existsSync(down)).toBe(true);
    for (const statement of readFileSync(down, 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean))
      storage.raw.exec(statement);
    const names = storage.raw
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    expect(names.map((n) => n.name)).not.toContain('push_subscriptions');
    expect(names.map((n) => n.name)).not.toContain('notifications');
  });
});
