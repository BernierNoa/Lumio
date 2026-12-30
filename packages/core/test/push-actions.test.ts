import type { AgentEvent, SessionInfo } from '@lumio/protocol';
import { createECDH, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silentLogger } from '../src/logger';
import { PushService, type PushEvent } from '../src/push';
import { PermissionPush, PushActionRegistry, type PushDecision } from '../src/push-actions';
import { decryptPayload, generateVapidKeys } from '../src/push-crypto';
import { createPushHttpHandler } from '../src/push-http';
import { openStorage, type Storage } from '../src/storage/db';
import { notifications } from '../src/storage/schema';
import { waitFor } from './helpers';

describe('jetons de décision', () => {
  it('ne sert qu’une fois', () => {
    const got: PushDecision[] = [];
    const reg = new PushActionRegistry();
    const token = reg.issue({ canApprove: true, decide: (d) => void got.push(d) });
    expect(reg.consume(token, 'approve')).toBe('ok');
    expect(reg.consume(token, 'reject')).toBe('gone');
    expect(reg.consume('inconnu', 'approve')).toBe('gone');
    expect(got).toEqual(['approve']);
  });

  it('expire après 24 h', () => {
    let now = 0;
    const decide = vi.fn();
    const reg = new PushActionRegistry(() => now);
    const token = reg.issue({ canApprove: true, decide });
    now = 24 * 3600_000;
    expect(reg.consume(token, 'approve')).toBe('gone');
    expect(decide).not.toHaveBeenCalled();
  });

  it('refuse l’accord d’une demande non montrée en entier, mais laisse la refuser', () => {
    const decide = vi.fn();
    const reg = new PushActionRegistry();
    const token = reg.issue({ canApprove: false, decide });
    expect(reg.consume(token, 'approve')).toBe('forbidden');
    expect(decide).not.toHaveBeenCalled();
    expect(reg.consume(token, 'reject')).toBe('ok');
  });

  it('signale une demande déjà traitée ailleurs', () => {
    const reg = new PushActionRegistry();
    const token = reg.issue({
      canApprove: true,
      decide: () => {
        throw new Error('déjà traitée');
      },
    });
    expect(reg.consume(token, 'approve')).toBe('gone');
  });
});

describe('route /api/push/action', () => {
  let storage: Storage;
  let server: Server;
  let push: PushService;
  let sent: Uint8Array[];
  let authorized: boolean;
  const ecdh = createECDH('prime256v1');
  const auth = randomBytes(16);

  beforeEach(async () => {
    storage = openStorage(':memory:');
    sent = [];
    authorized = true;
    ecdh.generateKeys();
    push = new PushService(storage.db, {
      vapid: generateVapidKeys('mailto:test@example.org'),
      fetch: (async (_url: unknown, init?: RequestInit) => {
        sent.push(init?.body as Uint8Array);
        return new Response('', { status: 201 });
      }) as typeof fetch,
    });
    push.add({
      endpoint: 'https://push.example/1',
      keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') },
      deviceLabel: 'Test',
    });
    const handler = createPushHttpHandler({
      push,
      logger: silentLogger,
      authorized: () => authorized,
    });
    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  });

  afterEach(async () => {
    await new Promise((r) => server.close(r));
    storage.close();
  });

  const post = async (body: unknown) =>
    (
      await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/push/action`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
    ).status;

  const send = async (decide: (d: PushDecision) => void, over: Partial<PushEvent> = {}) => {
    push.notify({
      type: 'approval_pending',
      title: 'Demande',
      body: 'x',
      url: '#/code',
      dedupKey: 'k',
      action: { canApprove: true, decide },
      ...over,
    });
    await waitFor(() => sent.length === 1, 2000, 'envoi');
    return JSON.parse(
      decryptPayload(Buffer.from(sent[0]!), ecdh.getPrivateKey(), auth).toString('utf8'),
    ) as { action: { token: string; canApprove: boolean } };
  };

  it('exige la session ET le jeton, puis applique la décision une seule fois', async () => {
    const got: PushDecision[] = [];
    const { action } = await send((d) => void got.push(d));
    expect(action.canApprove).toBe(true);
    authorized = false;
    expect(await post({ token: action.token, decision: 'approve' })).toBe(401);
    authorized = true;
    expect(await post({ token: 'faux', decision: 'approve' })).toBe(409);
    expect(await post({ token: action.token, decision: 'autre' })).toBe(400);
    expect(await post(null)).toBe(400);
    expect(got).toEqual([]);
    expect(await post({ token: action.token, decision: 'approve' })).toBe(200);
    expect(await post({ token: action.token, decision: 'approve' })).toBe(409);
    expect(got).toEqual(['approve']);
  });

  it('403 si l’accord doit se donner à l’écran', async () => {
    const { action } = await send(() => undefined, {
      action: { canApprove: false, decide: () => undefined },
    });
    expect(await post({ token: action.token, decision: 'approve' })).toBe(403);
  });

  it('ne laisse le jeton ni en base ni dans l’interface ; `pushOnly` n’affiche rien dans l’interface', async () => {
    const seen: unknown[] = [];
    push.subscribe((n) => seen.push(n));
    const { action } = await send(() => undefined);
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(seen)).not.toContain(action.token);
    expect(JSON.stringify(storage.db.select().from(notifications).all())).not.toContain(
      action.token,
    );
    push.notify({
      type: 'approval_pending',
      title: 't',
      body: 'b',
      url: '#/code',
      dedupKey: 'autre',
      pushOnly: true,
    });
    expect(seen).toHaveLength(1);
  });
});

describe('demandes de permission restées sans réponse', () => {
  const make = (over: { enabled?: boolean; skip?: boolean; status?: string } = {}) => {
    const events: PushEvent[] = [];
    const respond = vi.fn();
    const pp = new PermissionPush({
      session: () =>
        ({ id: 's', title: 'Ma session', status: over.status ?? 'waiting' }) as SessionInfo,
      enabled: () => over.enabled ?? true,
      skip: () => over.skip ?? false,
      respond,
      notify: (e) => void events.push(e),
      urlOf: () => '#/code',
    });
    return { pp, events, respond };
  };
  const ask = (tool = 'Bash', input: Record<string, unknown> = { command: 'git status' }) =>
    ({ type: 'permission.request', sessionId: 's', requestId: 'r', tool, input }) as AgentEvent;

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('prévient après 10 s et transmet la décision', () => {
    const { pp, events, respond } = make();
    pp.onEvent(ask());
    vi.advanceTimersByTime(9_999);
    expect(events).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(events).toHaveLength(1);
    expect(events[0]!.body).toContain('git status');
    expect(events[0]!.action!.canApprove).toBe(true);
    events[0]!.action!.decide('approve');
    expect(respond).toHaveBeenLastCalledWith('s', 'r', 'allow');
    events[0]!.action!.decide('reject');
    expect(respond).toHaveBeenLastCalledWith('s', 'r', 'deny');
  });

  it('se tait si la réponse est donnée, le tour fini, ou la session hors attente', () => {
    for (const end of [
      { type: 'permission.response', sessionId: 's', requestId: 'r', decision: 'allow' },
      { type: 'turn.completed', sessionId: 's' },
    ]) {
      const { pp, events } = make();
      pp.onEvent(ask());
      pp.onEvent(end as AgentEvent);
      vi.advanceTimersByTime(20_000);
      expect(events).toHaveLength(0);
    }
    for (const over of [{ status: 'idle' }, { enabled: false }, { skip: true }]) {
      const { pp, events } = make(over);
      pp.onEvent(ask());
      vi.advanceTimersByTime(20_000);
      expect(events).toHaveLength(0);
    }
  });

  it('pas d’accord à distance pour une commande longue, un outil MCP ou un fichier sensible', () => {
    for (const e of [
      ask('Bash', { command: `echo ${'x'.repeat(400)}` }),
      ask('mcp__git__push', { force: true }),
      ask('Write', { file_path: '/home/u/.ssh/authorized_keys', content: 'x' }),
    ]) {
      const { pp, events } = make();
      pp.onEvent(e);
      vi.advanceTimersByTime(10_000);
      expect(events[0]!.action!.canApprove).toBe(false);
    }
  });

  it('une question ou un plan s’ouvre dans Lumio, sans bouton', () => {
    for (const tool of ['AskUserQuestion', 'ExitPlanMode']) {
      const { pp, events } = make();
      pp.onEvent(ask(tool, {}));
      vi.advanceTimersByTime(10_000);
      expect(events).toHaveLength(1);
      expect(events[0]!.action).toBeUndefined();
    }
  });
});
