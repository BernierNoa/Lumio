import {
  encodeServerMessage,
  type AgentEvent,
  type ServerMessage,
  type SessionInfo,
} from '@lumio/protocol';
import { describe, expect, it, vi } from 'vitest';
import { CoreClient, type SocketLike } from '../src/renderer/src/core/client';
import { createChatStore, mergeEvents } from '../src/renderer/src/store';

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  kind: 'chat',
  projectId: null,
  chatProjectId: null,
  title: 'Nouveau chat',
  provider: 'claude',
  engine: 'fake',
  model: null,
  effort: null,
  permissionMode: 'default',
  cwd: '/x',
  branch: null,
  engineSessionId: null,
  preview: null,
  archivedAt: null,
  status: 'idle',
  createdAt: 1,
  updatedAt: 1,
  ...over,
});
const event = (seq: number, sessionId = 's1', text = 't'): AgentEvent => ({
  type: 'message.user',
  sessionId,
  seq,
  ts: seq,
  text,
});

describe('store du chat', () => {
  it('reçoit les sessions et les met à jour / supprime', () => {
    const store = createChatStore();
    store.actions.setSessions([session('a'), session('b')]);
    expect(store.getState().listLoaded).toBe(true);
    store.actions.applyServerMessage({
      type: 'session.updated',
      session: session('a', { title: 'Renommé' }),
    });
    store.actions.select('a');
    store.actions.applyServerMessage({ type: 'session.removed', sessionId: 'a' });
    expect(Object.keys(store.getState().sessions)).toEqual(['b']);
    expect(store.getState().selectedId).toBeNull();
  });

  it('reçoit des événements en direct dans l’ordre, ignore les doublons et ceux d’une session non chargée', () => {
    const store = createChatStore();
    store.actions.setHistory(session('s1'), [event(0), event(1)]);
    store.actions.pushEvent(event(2));
    store.actions.pushEvent(event(2)); // doublon
    store.actions.pushEvent(event(1)); // ancien
    store.actions.pushEvent(event(0, 's2')); // session non chargée
    expect(store.getState().events['s1']!.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(store.getState().events['s2']).toBeUndefined();
    expect(store.getState().stale['s1']).toBeUndefined();
  });

  it('signale un trou de séquence à resynchroniser, puis le comble', () => {
    const store = createChatStore();
    store.actions.setHistory(session('s1'), [event(0)]);
    store.actions.pushEvent(event(3));
    expect(store.getState().stale['s1']).toBe(true);
    expect(store.getState().events['s1']!.map((e) => e.seq)).toEqual([0]); // l'ordre strict prime
    store.actions.setHistory(session('s1'), [event(1), event(2), event(3)]);
    expect(store.getState().events['s1']!.map((e) => e.seq)).toEqual([0, 1, 2, 3]);
    expect(store.getState().stale['s1']).toBeUndefined();
  });

  it('mergeEvents garde l’ordre strict', () => {
    expect(
      mergeEvents([event(0), event(1)], [event(3), event(1), event(2)]).map((e) => e.seq),
    ).toEqual([0, 1, 2, 3]);
  });
});

/** Faux WebSocket piloté par le test. */
class FakeSocket implements SocketLike {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
  push(m: ServerMessage) {
    this.onmessage?.({ data: encodeServerMessage(m) });
  }
  pushRaw(raw: string) {
    this.onmessage?.({ data: raw });
  }
  /** Répond à la dernière commande envoyée d'un type donné. */
  replyTo(type: string, build: (id: string) => ServerMessage) {
    const cmd = [...this.sent].reverse().find((c) => c['type'] === type);
    this.push(build(cmd!['id'] as string));
  }
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function makeClient() {
  FakeSocket.all = [];
  const store = createChatStore();
  const client = new CoreClient({
    store,
    getConnection: () =>
      Promise.resolve({
        url: 'ws://127.0.0.1:4000',
        token: 'tok-0123456789abcdef',
        provider: 'claude',
        engine: 'fake',
      }),
    createSocket: (url) => new FakeSocket(url),
    backoffMs: () => 5,
    requestTimeoutMs: 200,
  });
  return { store, client };
}

describe('CoreClient', () => {
  it('se connecte avec le jeton, charge la liste puis reçoit des événements poussés', async () => {
    const { store, client } = makeClient();
    client.connect();
    await tick();
    const sock = FakeSocket.all[0]!;
    expect(sock.url).toBe('ws://127.0.0.1:4000/?token=tok-0123456789abcdef');
    sock.open();
    expect(store.getState().link).toBe('open');
    sock.replyTo('session.list', (id) => ({
      type: 'reply',
      id,
      command: 'session.list',
      data: { sessions: [session('s1')] },
    }));
    await tick();
    expect(Object.keys(store.getState().sessions)).toEqual(['s1']);

    const history = client.loadHistory('s1');
    sock.replyTo('session.get', (id) => ({
      type: 'reply',
      id,
      command: 'session.get',
      data: { session: session('s1'), events: [event(0), event(1)] },
    }));
    await history;
    sock.push({ type: 'event', event: event(2) });
    expect(store.getState().events['s1']!.map((e) => e.seq)).toEqual([0, 1, 2]);
    client.close();
  });

  it('se reconnecte automatiquement après une coupure et rattrape les événements manqués', async () => {
    const { store, client } = makeClient();
    client.connect();
    await tick();
    const first = FakeSocket.all[0]!;
    first.open();
    first.replyTo('session.list', (id) => ({
      type: 'reply',
      id,
      command: 'session.list',
      data: { sessions: [session('s1')] },
    }));
    await tick();
    store.actions.setHistory(session('s1'), [event(0), event(1)]);

    first.drop();
    expect(store.getState().link).toBe('closed');
    await tick(30);
    expect(FakeSocket.all).toHaveLength(2); // reconnexion
    const second = FakeSocket.all[1]!;
    second.open();
    expect(store.getState().link).toBe('open');
    second.replyTo('session.list', (id) => ({
      type: 'reply',
      id,
      command: 'session.list',
      data: { sessions: [session('s1')] },
    }));
    await tick();
    second.replyTo('project.list', (id) => ({
      type: 'reply',
      id,
      command: 'project.list',
      data: { projects: [] },
    }));
    await tick();
    // rattrapage depuis le dernier seq connu
    const get = second.sent.find((c) => c['type'] === 'session.get');
    expect(get).toMatchObject({ sessionId: 's1', afterSeq: 1 });
    second.replyTo('session.get', (id) => ({
      type: 'reply',
      id,
      command: 'session.get',
      data: { session: session('s1'), events: [event(2), event(3)] },
    }));
    await tick();
    expect(store.getState().events['s1']!.map((e) => e.seq)).toEqual([0, 1, 2, 3]);
    client.close();
  });

  it('un trou de séquence déclenche automatiquement une resynchronisation depuis le dernier seq', async () => {
    const { store, client } = makeClient();
    client.connect();
    await tick();
    const sock = FakeSocket.all[0]!;
    sock.open();
    sock.replyTo('session.list', (id) => ({
      type: 'reply',
      id,
      command: 'session.list',
      data: { sessions: [session('s1')] },
    }));
    await tick();
    store.actions.setHistory(session('s1'), [event(0)]);
    sock.push({ type: 'event', event: event(2) }); // l'événement 1 a été manqué
    await tick();
    expect(sock.sent.find((c) => c['type'] === 'session.get')).toMatchObject({
      sessionId: 's1',
      afterSeq: 0,
    });
    sock.replyTo('session.get', (id) => ({
      type: 'reply',
      id,
      command: 'session.get',
      data: { session: session('s1'), events: [event(1), event(2)] },
    }));
    await tick();
    expect(store.getState().events['s1']!.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(store.getState().stale['s1']).toBeUndefined();
    client.close();
  });

  it('les requêtes en cours échouent proprement quand le lien tombe', async () => {
    const { client } = makeClient();
    client.connect();
    await tick();
    const sock = FakeSocket.all[0]!;
    sock.open();
    const p = client.request({ type: 'session.list' });
    sock.drop();
    await expect(p).rejects.toThrow(/injoignable/);
    client.close();
  });

  it('une requête sans lien est refusée immédiatement', async () => {
    const { client } = makeClient();
    await expect(client.request({ type: 'session.list' })).rejects.toMatchObject({
      code: 'unavailable',
    });
  });

  it('valide chaque message reçu : un message invalide est signalé, jamais ignoré', async () => {
    const { store, client } = makeClient();
    client.connect();
    await tick();
    const sock = FakeSocket.all[0]!;
    sock.open();
    sock.pushRaw('{pas du json');
    sock.pushRaw(JSON.stringify({ type: 'event', event: { type: 'nope' } }));
    const notices = store.getState().notices;
    expect(notices).toHaveLength(2);
    expect(notices.every((n) => n.kind === 'protocol')).toBe(true);
    client.close();
  });

  it('corrèle une erreur typée du core à la requête', async () => {
    const { client } = makeClient();
    client.connect();
    await tick();
    const sock = FakeSocket.all[0]!;
    sock.open();
    const p = client.request({ type: 'session.send', sessionId: 'x', text: 'a' });
    sock.replyTo('session.send', (id) => ({
      type: 'error',
      id,
      error: { code: 'unknown_session', message: 'Session inconnue' },
    }));
    await expect(p).rejects.toMatchObject({ code: 'unknown_session' });
    client.close();
  });

  it('close() arrête la reconnexion', async () => {
    const { client } = makeClient();
    const spy = vi.fn();
    client.connect();
    await tick();
    FakeSocket.all[0]!.open();
    client.close();
    spy();
    await tick(30);
    expect(FakeSocket.all).toHaveLength(1);
  });
});
