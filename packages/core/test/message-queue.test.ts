import { decodeServerMessage, type AgentEvent, type ServerMessage } from '@lumio/protocol';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { CodexAdapter } from '../src/adapters/codex';
import { FakeAdapter } from '../src/adapters/fake';
import { silentLogger } from '../src/logger';
import { MediaStore } from '../src/media';
import { MessageQueue } from '../src/message-queue';
import { startCore, type CoreHandle } from '../src/server';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture, record, waitFor } from './helpers';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'lumio-queue-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const params = { kind: 'chat', engine: 'fake', permissionMode: 'default' } as const;
const codeParams = { ...params, kind: 'code' } as const;

function setup(opts: { routes?: Record<string, string>; delayMs?: number } = {}) {
  const storage: Storage = openStorage(':memory:');
  const repo = new Repo(storage.db);
  const onDrained = vi.fn();
  /** Fins de tour que la file n'a pas prises en charge. */
  const settled: string[] = [];
  const manager: SessionManager = new SessionManager(
    repo,
    {
      fake: new FakeAdapter({
        fixture: fixture('fake-permission.jsonl'),
        delayMs: opts.delayMs ?? 0,
        routes: opts.routes ?? {},
      }),
    },
    silentLogger,
    {
      onTurnCompleted: (s, reason) => {
        if (!queue.handleTurnCompleted(s, reason)) settled.push(reason);
      },
    },
  );
  const deliver = vi.fn(async (id: string, m: { text: string; attachments: string[] }) => {
    await Promise.resolve();
    manager.send(id, m.text, m.attachments);
  });
  const queue: MessageQueue = new MessageQueue({
    manager,
    media: new MediaStore(':memory:'),
    logger: silentLogger,
    deliver,
    onDrained,
  });
  cleanups.push(async () => {
    queue.dispose();
    await manager.shutdown();
    storage.close();
  });
  const rec = record(manager);
  const sent = (id: string) =>
    rec.of(id).flatMap((e) => (e.type === 'message.user' ? [e.text] : []));
  const texts = (id: string) => (manager.find(id)?.queue ?? []).map((m) => m.text);
  /** Attend la demande de permission du tour n (le tour reste ouvert tant qu'on n'y répond pas). */
  const permission = (id: string, n: number) =>
    waitFor(
      () => rec.of(id).filter((e) => e.type === 'permission.request')[n - 1],
      3000,
      `permission ${n}`,
    ) as Promise<Extract<AgentEvent, { type: 'permission.request' }>>;
  const finish = async (id: string, n: number) =>
    manager.respondPermission(id, (await permission(id, n)).requestId, 'allow');
  const pause = () => new Promise((r) => setTimeout(r, 40));
  return {
    manager,
    queue,
    deliver,
    onDrained,
    settled,
    rec,
    sent,
    texts,
    permission,
    finish,
    pause,
  };
}

describe('MessageQueue', () => {
  it('envoie un message par tour, dans l’ordre, puis rend la main une seule fois', async () => {
    const t = setup();
    const s = t.manager.create(params);
    t.manager.send(s.id, 'un');
    t.queue.add(s.id, 'deux');
    t.queue.add(s.id, ' trois ');
    expect(t.texts(s.id)).toEqual(['deux', 'trois']);

    await t.finish(s.id, 1);
    await t.permission(s.id, 2);
    expect(t.sent(s.id)).toEqual(['un', 'deux']);
    expect(t.texts(s.id)).toEqual(['trois']);
    expect(t.settled).toEqual([]);

    await t.finish(s.id, 2);
    await t.finish(s.id, 3);
    await waitFor(() => t.settled.length > 0);
    expect(t.sent(s.id)).toEqual(['un', 'deux', 'trois']);
    expect(t.texts(s.id)).toEqual([]);
    expect(t.settled).toEqual(['completed']);
    expect(t.onDrained).not.toHaveBeenCalled();
  });

  it('une interruption met la file en pause ; `run` la reprend', async () => {
    const t = setup();
    const s = t.manager.create(params);
    t.manager.send(s.id, 'un');
    await t.permission(s.id, 1);
    t.queue.add(s.id, 'deux');
    await t.manager.interrupt(s.id);
    await waitFor(() => t.settled.includes('interrupted'));
    await t.pause();
    expect(t.sent(s.id)).toEqual(['un']);
    expect(t.texts(s.id)).toEqual(['deux']);

    t.queue.run(s.id);
    await t.permission(s.id, 2);
    expect(t.sent(s.id)).toEqual(['un', 'deux']);
  });

  it('un tour en erreur ne vide pas la file', async () => {
    const t = setup({ routes: { crash: fixture('fake-crash.jsonl') } });
    const s = t.manager.create(params);
    t.manager.send(s.id, '[crash] un');
    t.queue.add(s.id, 'deux');
    await waitFor(() => t.settled.includes('error'));
    await t.pause();
    expect(t.texts(s.id)).toEqual(['deux']);
    expect(t.deliver).not.toHaveBeenCalled();
  });

  it('ajout sur une session au repos : part tout de suite, sauf si la file est en pause', async () => {
    const t = setup();
    const s = t.manager.create(params);
    t.queue.add(s.id, 'un');
    await t.permission(s.id, 1);
    t.queue.add(s.id, 'deux');
    await t.manager.interrupt(s.id);
    await waitFor(() => t.settled.length > 0);
    t.queue.add(s.id, 'trois');
    await t.pause();
    expect(t.sent(s.id)).toEqual(['un']);
    expect(t.texts(s.id)).toEqual(['deux', 'trois']);
  });

  it('ne part pas pendant une modification, puis envoie le nouveau texte', async () => {
    const t = setup();
    const s = t.manager.create(params);
    t.manager.send(s.id, 'un');
    t.queue.add(s.id, 'ancien');
    const id = t.manager.find(s.id)!.queue![0]!.id;
    t.queue.hold(s.id, id, true);
    await t.finish(s.id, 1);
    await t.pause();
    expect(t.sent(s.id)).toEqual(['un']);
    t.queue.update(s.id, id, 'nouveau');
    await t.permission(s.id, 2);
    expect(t.sent(s.id)).toEqual(['un', 'nouveau']);
    expect(() => t.queue.update(s.id, id, 'x')).toThrow(/déjà parti/);
  });

  it('retirer le dernier message retenu rend la main à la suite du tour', async () => {
    const t = setup();
    const s = t.manager.create(params);
    t.manager.send(s.id, 'un');
    t.queue.add(s.id, 'deux');
    const id = t.manager.find(s.id)!.queue![0]!.id;
    t.queue.hold(s.id, id, true);
    await t.finish(s.id, 1);
    await t.pause();
    expect(t.onDrained).not.toHaveBeenCalled();
    t.queue.remove(s.id, id);
    await waitFor(() => t.onDrained.mock.calls.length > 0);
    await t.pause();
    expect(t.onDrained).toHaveBeenCalledTimes(1);
    expect(t.sent(s.id)).toEqual(['un']);
  });

  it('un envoi refusé garde le message avec la cause, sans boucler', async () => {
    const t = setup();
    const cwd = tempDir();
    writeFileSync(join(cwd, 'a.txt'), 'x');
    const s = t.manager.create({ ...codeParams, cwd });
    t.manager.send(s.id, 'un');
    t.queue.add(s.id, 'lis @a.txt', ['a.txt']);
    rmSync(join(cwd, 'a.txt'));
    await t.finish(s.id, 1);
    await waitFor(() => t.onDrained.mock.calls.length > 0);
    await t.pause();
    expect(t.deliver).toHaveBeenCalledTimes(1);
    const [m] = t.manager.find(s.id)!.queue!;
    expect(m!.error).toMatch(/introuvable/);

    // Retirer la mention du texte retire aussi la pièce jointe et l'erreur.
    t.queue.update(s.id, m!.id, 'lis tout');
    expect(t.manager.find(s.id)!.queue![0]).toMatchObject({ text: 'lis tout', attachments: [] });
    expect(t.manager.find(s.id)!.queue![0]!.error).toBeUndefined();
  });

  it('un message envoyé à la main entre deux passe devant, sans rien perdre', async () => {
    const t = setup();
    const s = t.manager.create(params);
    t.manager.send(s.id, 'un');
    t.queue.add(s.id, 'deux');
    t.deliver.mockImplementationOnce(async (id, m) => {
      t.manager.send(id, 'direct');
      await Promise.resolve();
      t.manager.send(id, m.text);
    });
    await t.finish(s.id, 1);
    await t.permission(s.id, 2);
    await t.pause();
    expect(t.texts(s.id)).toEqual(['deux']);
    await t.finish(s.id, 2);
    await t.permission(s.id, 3);
    expect(t.sent(s.id)).toEqual(['un', 'direct', 'deux']);
  });

  it('refuse un message vide, un fichier hors du projet et une file trop longue', () => {
    const t = setup();
    const s = t.manager.create({ ...codeParams, cwd: tempDir() });
    t.manager.send(s.id, 'un');
    expect(() => t.queue.add(s.id, '  ')).toThrow(/requis/);
    expect(() => t.queue.add(s.id, 'lis @../secret.txt')).toThrow(/hors du projet/);
    for (let i = 0; i < 20; i++) t.queue.add(s.id, `m${i}`);
    expect(() => t.queue.add(s.id, 'trop')).toThrow(/pleine/);
  });

  it('le relais vers un autre fournisseur emporte la file', async () => {
    const t = setup();
    const s = t.manager.create(params);
    t.manager.send(s.id, 'un');
    await t.permission(s.id, 1);
    t.queue.add(s.id, 'deux');
    await t.manager.interrupt(s.id);
    await waitFor(() => t.settled.length > 0);
    const { session } = t.manager.createRelay(
      s.id,
      { provider: 'codex', engine: 'fake', label: 'Codex' },
      '',
    );
    expect(t.texts(s.id)).toEqual([]);
    expect(t.texts(session.id)).toEqual(['deux']);
  });
});

describe('file de messages — serveur', () => {
  const TOKEN = 'test-token-0123456789abcdef';

  async function connect(core: CoreHandle) {
    const ws = new WebSocket(`${core.url}/?token=${TOKEN}`);
    const messages: ServerMessage[] = [];
    ws.on('message', (d) => messages.push(decodeServerMessage(d.toString())));
    await new Promise((r) => ws.once('open', r));
    let n = 0;
    const call = async (type: string, p: Record<string, unknown> = {}) => {
      const id = `c${++n}`;
      ws.send(JSON.stringify({ id, type, ...p }));
      return waitFor(() =>
        messages.find((m) => (m.type === 'reply' || m.type === 'error') && m.id === id),
      );
    };
    const events = () => messages.flatMap((m) => (m.type === 'event' ? [m.event] : []));
    return { ws, messages, call, events };
  }

  it('enchaîne les tours ; après un redémarrage, la file est conservée et ne repart pas seule', async () => {
    const dataDir = tempDir();
    const boot = () =>
      startCore({
        token: TOKEN,
        dataDir,
        logger: silentLogger,
        adapters: { fake: new FakeAdapter({ fixture: fixture('fake-permission.jsonl') }) },
      });
    let core = await boot();
    cleanups.push(() => core.close());
    let c = await connect(core);
    const created = await c.call('session.create', { kind: 'chat', engine: 'fake' });
    if (created.type !== 'reply' || created.command !== 'session.create') throw new Error('reply');
    const sessionId = created.data.session.id;
    await c.call('session.send', { sessionId, text: 'un' });
    expect(await c.call('session.queue.add', { sessionId, text: 'deux' })).toMatchObject({
      type: 'reply',
    });
    await c.call('session.queue.add', { sessionId, text: 'trois' });
    const first = await waitFor(() => c.events().find((e) => e.type === 'permission.request'));
    if (first.type !== 'permission.request') throw new Error('x');
    await c.call('permission.respond', {
      sessionId,
      requestId: first.requestId,
      decision: 'allow',
    });
    await waitFor(() => c.events().some((e) => e.type === 'message.user' && e.text === 'deux'));
    c.ws.terminate();
    await core.close();

    core = await boot();
    c = await connect(core);
    await new Promise((r) => setTimeout(r, 100));
    const list = await c.call('session.list');
    if (list.type !== 'reply' || list.command !== 'session.list') throw new Error('reply');
    const session = list.data.sessions.find((s) => s.id === sessionId)!;
    expect(session.status).toBe('idle');
    expect(session.queue?.map((m) => m.text)).toEqual(['trois']);

    await c.call('session.queue.run', { sessionId });
    await waitFor(() => c.events().some((e) => e.type === 'message.user' && e.text === 'trois'));
    c.ws.terminate();
  });
});

describe.skipIf(process.platform === 'win32')('CodexAdapter — message suivant immédiat', () => {
  it('garde le message reçu entre la fin du tour et la sortie du processus', async () => {
    const dir = tempDir();
    const log = join(dir, 'prompts');
    const bin = join(dir, 'codex.sh');
    // Annonce la fin du tour, puis met 300 ms à sortir.
    writeFileSync(
      bin,
      `#!/bin/sh\nfor a in "$@"; do last="$a"; done\necho "$last" >> '${log}'\necho '{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}'\nsleep 0.3\n`,
    );
    chmodSync(bin, 0o755);
    let turns = 0;
    const session = new CodexAdapter({ binary: bin }).start(
      { cwd: dir, permissionMode: 'default' },
      {
        emit: (e) => {
          if (e.type === 'turn.completed' && ++turns === 1) session.send('deux');
        },
        setEngineSessionId: () => undefined,
        crash: (e) => {
          throw e;
        },
      },
    );
    cleanups.push(() => session.close());
    session.send('un');
    await waitFor(() => turns === 2);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['un', 'deux']);
  });
});
