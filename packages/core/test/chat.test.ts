import { CLAUDE_CAPABILITIES } from '../src/adapter';
import type { AgentEvent } from '@lumio/protocol';
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AdapterStartOptions, AgentAdapter } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { classifyError } from '../src/errors';
import { SessionManager, type SessionChange } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture, record, waitFor } from './helpers';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let storage: Storage;
let repo: Repo;
let chatsDir: string;
const managers: SessionManager[] = [];
beforeEach(() => {
  storage = openStorage(':memory:');
  repo = new Repo(storage.db);
  chatsDir = mkdtempSync(join(tmpdir(), 'lumio-chats-'));
});
afterEach(async () => {
  await Promise.all(managers.splice(0).map((m) => m.shutdown()));
  storage.close();
  rmSync(chatsDir, { recursive: true, force: true });
});
const make = (adapter: AgentAdapter) => {
  const m = new SessionManager(repo, { fake: adapter }, undefined, { chatsDir });
  managers.push(m);
  return m;
};
const turn = (events: AgentEvent[]) => events.find((e) => e.type === 'turn.completed');

describe('Chat : espace isolé, sans outil, titre et aperçu', () => {
  it('crée un dossier de travail isolé par chat et ignore le cwd demandé', () => {
    const manager = make(new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }));
    const a = manager.create({
      kind: 'chat',
      engine: 'fake',
      cwd: '/home/user/projet',
      permissionMode: 'default',
    });
    const b = manager.create({ kind: 'chat', engine: 'fake', permissionMode: 'default' });
    expect(a.cwd).toBe(join(chatsDir, a.id));
    expect(b.cwd).toBe(join(chatsDir, b.id));
    expect(existsSync(a.cwd) && existsSync(b.cwd)).toBe(true);
    expect(a.cwd).not.toBe(b.cwd);
  });

  it('une session de code exige un cwd', () => {
    const manager = make(new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }));
    expect(() =>
      manager.create({ kind: 'code', engine: 'fake', permissionMode: 'default' }),
    ).toThrowError(expect.objectContaining({ code: 'invalid_message' }));
  });

  it('démarre l’adaptateur du chat avec restrictTools et un mode explicite ; pas le code', () => {
    const started: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const manager = make({
      engine: 'fake',
      capabilities: CLAUDE_CAPABILITIES,
      start: (o, sink) => (started.push(o), inner.start(o, sink)),
    });
    const chat = manager.create({ kind: 'chat', engine: 'fake', permissionMode: 'default' });
    const code = manager.create({
      kind: 'code',
      engine: 'fake',
      cwd: '/tmp/x',
      permissionMode: 'acceptEdits',
    });
    manager.start(chat.id);
    manager.start(code.id);
    expect(started[0]).toMatchObject({
      restrictTools: true,
      permissionMode: 'default',
      cwd: chat.cwd,
    });
    expect(started[1]).toMatchObject({ restrictTools: false, permissionMode: 'acceptEdits' });
  });

  it('titre automatique et aperçu après le premier échange, diffusés aux clients', async () => {
    const manager = make(new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }));
    const changes: SessionChange[] = [];
    manager.subscribeSessions((c) => changes.push(c));
    const rec = record(manager);
    const s = manager.create({ kind: 'chat', engine: 'fake', permissionMode: 'default' });
    expect(s.title).toBe('Nouveau chat');
    manager.send(
      s.id,
      'Explique-moi le théorème de Pythagore en deux phrases très courtes, merci beaucoup',
    );
    await waitFor(() => turn(rec.of(s.id)), 3000);

    const after = manager.get(s.id).session;
    expect(after.title.startsWith('Explique-moi le théorème')).toBe(true);
    expect(after.title.length).toBeLessThanOrEqual(48);
    expect(after.preview).toContain('Voici une réponse de démonstration');
    expect(changes.some((c) => c.type === 'updated' && c.session.title === after.title)).toBe(true);

    // un renommage manuel n'est jamais écrasé par un second échange
    manager.rename(s.id, 'Mon titre');
    manager.send(s.id, 'autre question');
    await waitFor(() => rec.of(s.id).filter((e) => e.type === 'turn.completed').length === 2, 3000);
    expect(manager.get(s.id).session.title).toBe('Mon titre');
  });

  it('diffuse la suppression', async () => {
    const manager = make(new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }));
    const changes: SessionChange[] = [];
    manager.subscribeSessions((c) => changes.push(c));
    const s = manager.create({ kind: 'chat', engine: 'fake', permissionMode: 'default' });
    await manager.delete(s.id);
    expect(changes.at(-1)).toEqual({ type: 'removed', sessionId: s.id });
  });

  it('la substitution {{prompt}} rend la réponse du faux moteur dépendante du message', async () => {
    const manager = make(new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }));
    const rec = record(manager);
    const s = manager.create({ kind: 'chat', engine: 'fake', permissionMode: 'default' });
    manager.send(s.id, 'bonjour-unique-42');
    await waitFor(() => turn(rec.of(s.id)), 3000);
    const done = rec.of(s.id).find((e) => e.type === 'message.completed') as { text: string };
    expect(done.text).toContain('bonjour-unique-42');
  });

  it('au redémarrage du cœur, les statuts « working/waiting » obsolètes repassent à idle', () => {
    const manager = make(new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }));
    const s = manager.create({ kind: 'chat', engine: 'fake', permissionMode: 'default' });
    repo.setStatus(s.id, 'working');
    repo.resetStaleStatuses();
    expect(repo.getSession(s.id)?.status).toBe('idle');
  });
});

describe('classification des erreurs', () => {
  it.each([
    ['Invalid API key · Please run /login', 'auth_required'],
    ['401 Unauthorized', 'auth_required'],
    ['OAuth token has expired', 'auth_required'],
    ['spawn claude ENOENT', 'claude_not_found'],
    ['quelque chose d’autre', undefined],
  ])('%s → %s', (msg, code) => expect(classifyError(msg)).toBe(code));

  it('une erreur d’authentification du tour devient un événement `auth_required`', async () => {
    const manager = make(new FakeAdapter({ fixture: fixture('fake-auth-error.jsonl') }));
    const rec = record(manager);
    const s = manager.create({ kind: 'chat', engine: 'fake', permissionMode: 'default' });
    manager.send(s.id, 'salut');
    await waitFor(() => turn(rec.of(s.id)), 3000);
    expect(rec.of(s.id).find((e) => e.type === 'error')).toMatchObject({ code: 'auth_required' });
    expect(turn(rec.of(s.id))).toMatchObject({ reason: 'error' });
    expect(manager.get(s.id).session.status).toBe('error');
  });
});
