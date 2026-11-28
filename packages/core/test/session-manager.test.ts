import { CLAUDE_CAPABILITIES } from '../src/adapter';
import { ProtocolError, type AgentEvent } from '@lumio/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AdapterSession,
  AdapterSink,
  AdapterStartOptions,
  AgentAdapter,
} from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture, record, waitFor } from './helpers';

let storage: Storage;
let repo: Repo;
const managers: SessionManager[] = [];
beforeEach(() => {
  storage = openStorage(':memory:');
  repo = new Repo(storage.db);
});
afterEach(async () => {
  // Arrête les adaptateurs encore vivants AVANT de fermer la base.
  await Promise.all(managers.splice(0).map((m) => m.shutdown()));
  storage.close();
});

/** Fabrique un manager suivi pour le nettoyage. */
function makeManager(...args: ConstructorParameters<typeof SessionManager>): SessionManager {
  const m = new SessionManager(...args);
  managers.push(m);
  return m;
}

const params = { kind: 'code', engine: 'fake', cwd: '/tmp/x', permissionMode: 'default' } as const;
const typesOf = (events: AgentEvent[]) => events.map((e) => e.type);
const permissionOf = (events: AgentEvent[]) =>
  events.find((e) => e.type === 'permission.request') as
    Extract<AgentEvent, { type: 'permission.request' }> | undefined;
const turnOf = (events: AgentEvent[]) =>
  events.find((e) => e.type === 'turn.completed') as
    Extract<AgentEvent, { type: 'turn.completed' }> | undefined;

describe('SessionManager + FakeAdapter', () => {
  it('cycle complet : créer, envoyer, permission autorisée, tour terminé, journal rejouable', async () => {
    const manager = makeManager(repo, {
      fake: new FakeAdapter({ fixture: fixture('fake-permission.jsonl') }),
    });
    const rec = record(manager);
    const s = manager.create(params);
    expect(s.status).toBe('idle');

    manager.send(s.id, 'crée hello.txt');
    const req = await waitFor(() => permissionOf(rec.of(s.id)), 3000, 'permission.request');
    expect(manager.get(s.id).session.status).toBe('waiting');
    expect(req).toMatchObject({ tool: 'Write', input: { file_path: 'hello.txt' } });
    expect(req.suggestions).toHaveLength(1);

    manager.respondPermission(s.id, req.requestId, 'allow');
    await waitFor(() => turnOf(rec.of(s.id)), 3000, 'turn.completed');

    const events = rec.of(s.id);
    expect(typesOf(events)).toEqual([
      'message.user',
      'session.status', // working
      'message.delta',
      'message.delta',
      'message.delta',
      'message.completed',
      'tool.call',
      'permission.request',
      'session.status', // waiting
      'permission.response',
      'session.status', // working
      'tool.result',
      'message.delta',
      'message.completed',
      'turn.completed',
      'session.status', // idle
    ]);
    expect(turnOf(events)).toMatchObject({ reason: 'completed', durationMs: 1200 });
    expect(events.find((e) => e.type === 'tool.result')).toMatchObject({ isError: false });
    expect(manager.get(s.id).session.status).toBe('idle');
    expect(manager.get(s.id).session.engineSessionId).toMatch(/^fake-/);

    // rejouable dans l'ordre, identique à ce qui a été diffusé
    const replay = manager.get(s.id).events;
    expect(replay).toEqual(events);
    expect(replay.map((e) => e.seq)).toEqual(replay.map((_, i) => i));
  });

  it('permission refusée : le tool.result est en erreur et le tour se termine quand même', async () => {
    const manager = makeManager(repo, {
      fake: new FakeAdapter({ fixture: fixture('fake-permission.jsonl') }),
    });
    const rec = record(manager);
    const s = manager.create(params);
    manager.send(s.id, 'go');
    const req = await waitFor(() => permissionOf(rec.of(s.id)), 3000);
    manager.respondPermission(s.id, req.requestId, 'deny', 'non merci');
    await waitFor(() => turnOf(rec.of(s.id)), 3000);

    const events = rec.of(s.id);
    expect(events.find((e) => e.type === 'permission.response')).toMatchObject({
      decision: 'deny',
      message: 'non merci',
    });
    expect(events.find((e) => e.type === 'tool.result')).toMatchObject({ isError: true });
    expect(events.filter((e) => e.type === 'message.completed').pop()).toMatchObject({
      text: expect.stringContaining('pas pu'),
    });
  });

  it('en mode acceptEdits, l’édition n’appelle pas la permission ; setMode agit en cours de session', async () => {
    const manager = makeManager(repo, {
      fake: new FakeAdapter({ fixture: fixture('fake-permission.jsonl') }),
    });
    const rec = record(manager);
    const s = manager.create({ ...params, permissionMode: 'acceptEdits' });
    manager.send(s.id, 'go');
    await waitFor(() => turnOf(rec.of(s.id)), 3000);
    expect(typesOf(rec.of(s.id))).not.toContain('permission.request');
    expect(manager.get(s.id).session.permissionMode).toBe('acceptEdits');

    await manager.setMode(s.id, 'default');
    expect(manager.get(s.id).session.permissionMode).toBe('default');
    manager.send(s.id, 'encore');
    await waitFor(() => permissionOf(rec.of(s.id)), 3000, 'permission après retour en default');
  });

  it('deux sessions en parallèle ne se mélangent pas', async () => {
    const manager = makeManager(repo, {
      fake: new FakeAdapter({ fixture: fixture('fake-long.jsonl'), delayMs: 3 }),
    });
    const rec = record(manager);
    const a = manager.create(params);
    const b = manager.create({ ...params, cwd: '/tmp/y' });
    manager.send(a.id, 'a');
    manager.send(b.id, 'b');
    await waitFor(() => turnOf(rec.of(a.id)) && turnOf(rec.of(b.id)), 5000);

    for (const id of [a.id, b.id]) {
      const ev = rec.of(id);
      expect(ev.every((e) => e.sessionId === id)).toBe(true);
      expect(ev.map((e) => e.seq)).toEqual(ev.map((_, i) => i));
      expect(typesOf(ev).filter((t) => t === 'message.delta')).toHaveLength(30);
    }
    // vraiment entrelacés (ni A puis B, ni l'inverse)
    const order = rec.events.map((e) => e.sessionId);
    expect(order.indexOf(b.id)).toBeLessThan(order.lastIndexOf(a.id));
    expect(manager.get(a.id).session.engineSessionId).not.toBe(
      manager.get(b.id).session.engineSessionId,
    );
  });

  it('interruption : le tour se termine en `interrupted`, la session reste utilisable', async () => {
    const manager = makeManager(repo, {
      fake: new FakeAdapter({ fixture: fixture('fake-long.jsonl'), delayMs: 20 }),
    });
    const rec = record(manager);
    const s = manager.create(params);
    manager.send(s.id, 'long');
    await waitFor(() => rec.of(s.id).filter((e) => e.type === 'message.delta').length >= 2, 3000);
    await manager.interrupt(s.id);
    const turn = await waitFor(() => turnOf(rec.of(s.id)), 3000);

    expect(turn.reason).toBe('interrupted');
    expect(typesOf(rec.of(s.id))).not.toContain('error');
    expect(rec.of(s.id).filter((e) => e.type === 'message.delta').length).toBeLessThan(30);
    expect(manager.get(s.id).session.status).toBe('idle');
    expect(() => manager.send(s.id, 'et après ?')).not.toThrow();
  });

  it('reprise : après fermeture et « redémarrage », resume réutilise l’identifiant moteur et continue le journal', async () => {
    const started: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-long.jsonl') });
    const spy: AgentAdapter = {
      engine: 'fake',
      capabilities: CLAUDE_CAPABILITIES,
      start: (o, sink) => (started.push(o), inner.start(o, sink)),
    };

    let manager = makeManager(repo, { fake: spy });
    let rec = record(manager);
    const s = manager.create(params);
    manager.send(s.id, 'un');
    await waitFor(() => turnOf(rec.of(s.id)), 3000);
    const engineId = manager.get(s.id).session.engineSessionId;
    expect(started[0]?.resume).toBeNull();
    await manager.close(s.id);
    expect(manager.isRunning(s.id)).toBe(false);
    const before = manager.get(s.id).events.length;

    // redémarrage : nouveau manager, même base
    manager = makeManager(new Repo(storage.db), { fake: spy });
    rec = record(manager);
    expect(manager.list().map((x) => x.id)).toEqual([s.id]);
    manager.resume(s.id);
    expect(started[1]?.resume).toBe(engineId);
    manager.send(s.id, 'deux');
    await waitFor(() => turnOf(rec.of(s.id)), 3000);

    const all = manager.get(s.id).events;
    expect(all.length).toBeGreaterThan(before);
    expect(all.map((e) => e.seq)).toEqual(all.map((_, i) => i));
    expect(
      all.filter((e) => e.type === 'message.user').map((e) => (e as { text: string }).text),
    ).toEqual(['un', 'deux']);
    expect(manager.get(s.id).session.engineSessionId).toBe(engineId);
  });

  it('un crash d’adaptateur n’affecte pas les autres sessions', async () => {
    const good = new FakeAdapter({ fixture: fixture('fake-long.jsonl'), delayMs: 2 });
    const bad = new FakeAdapter({ fixture: fixture('fake-crash.jsonl') });
    const router: AgentAdapter = {
      engine: 'fake',
      capabilities: CLAUDE_CAPABILITIES,
      start: (o: AdapterStartOptions, sink: AdapterSink): AdapterSession =>
        (o.cwd.includes('crash') ? bad : good).start(o, sink),
    };
    const manager = makeManager(repo, { fake: router });
    const rec = record(manager);
    const ok = manager.create(params);
    const ko = manager.create({ ...params, cwd: '/tmp/crash' });
    manager.send(ok.id, 'a');
    manager.send(ko.id, 'b');

    await waitFor(() => turnOf(rec.of(ok.id)), 5000);
    await waitFor(() => rec.of(ko.id).some((e) => e.type === 'error'), 5000);

    expect(rec.of(ko.id).find((e) => e.type === 'error')).toMatchObject({
      code: 'adapter_crash',
      message: 'boom',
    });
    expect(manager.get(ko.id).session.status).toBe('error');
    expect(manager.isRunning(ko.id)).toBe(false);
    expect(turnOf(rec.of(ok.id))).toMatchObject({ reason: 'completed' });
    expect(manager.get(ok.id).session.status).toBe('idle');
    // la session plantée est relançable
    expect(() => manager.send(ko.id, 'retry')).not.toThrow();
    await waitFor(
      () => rec.of(ko.id).filter((e) => e.type === 'error').length === 2,
      3000,
      'second crash',
    );
  });

  it('erreurs typées : session inconnue, requête inconnue, session occupée, moteur absent', async () => {
    const manager = makeManager(repo, {
      fake: new FakeAdapter({ fixture: fixture('fake-permission.jsonl') }),
    });
    const rec = record(manager);
    expect(() => manager.send('nope', 'x')).toThrowError(
      expect.objectContaining({ code: 'unknown_session' }),
    );
    expect(() => manager.create({ ...params, engine: 'claude' })).toThrowError(
      expect.objectContaining({ code: 'adapter_error' }),
    );

    const s = manager.create(params);
    expect(() => manager.respondPermission(s.id, 'r', 'allow')).toThrowError(
      expect.objectContaining({ code: 'session_not_running' }),
    );
    manager.send(s.id, 'go');
    expect(() => manager.send(s.id, 'deux fois')).toThrowError(
      expect.objectContaining({ code: 'session_busy' }),
    );
    await waitFor(() => permissionOf(rec.of(s.id)), 3000);
    expect(() => manager.respondPermission(s.id, 'faux', 'allow')).toThrowError(
      expect.objectContaining({ code: 'unknown_request' }),
    );
    await expect(manager.interrupt('nope')).rejects.toBeInstanceOf(ProtocolError);
  });

  it('delete et rename', async () => {
    const manager = makeManager(repo, {
      fake: new FakeAdapter({ fixture: fixture('fake-long.jsonl') }),
    });
    const s = manager.create(params);
    manager.rename(s.id, 'Mon titre');
    expect(manager.get(s.id).session.title).toBe('Mon titre');
    await manager.delete(s.id);
    expect(manager.list()).toEqual([]);
  });
});

describe('effort de réflexion', () => {
  it('est enregistré à la création, modifiable, et transmis au moteur vivant', async () => {
    const seen: Array<string | null | undefined> = [];
    const adapter: AgentAdapter = {
      engine: 'fake',
      capabilities: CLAUDE_CAPABILITIES,
      start(opts: AdapterStartOptions): AdapterSession {
        seen.push(opts.effort);
        return {
          send: () => undefined,
          interrupt: async () => undefined,
          setMode: async () => undefined,
          setModel: async () => undefined,
          setEffort: async (e) => void seen.push(e),
          respondPermission: () => undefined,
          close: async () => undefined,
        };
      },
    };
    const mgr = makeManager(repo, { fake: adapter });
    const s = mgr.create({ ...params, effort: 'high' });
    expect(s.effort).toBe('high');
    mgr.start(s.id);
    await mgr.setEffort(s.id, 'low');
    expect(mgr.get(s.id).session.effort).toBe('low');
    expect(seen).toEqual(['high', 'low']);
    await mgr.setEffort(s.id, null);
    expect(mgr.get(s.id).session.effort).toBeNull();
  });
});
