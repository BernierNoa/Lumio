import { CHAT_PROJECT_CAPACITY_TOKENS } from '@lumio/protocol';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { ChatProjectService, type ChatProjectChange } from '../src/chat-projects';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture } from './helpers';

let storage: Storage;
let repo: Repo;
let projects: ChatProjectService;
let chatsDir: string;
let manager: SessionManager;
const started: AdapterStartOptions[] = [];
const sent: string[] = [];

beforeEach(() => {
  storage = openStorage(':memory:');
  repo = new Repo(storage.db);
  projects = new ChatProjectService(storage.db);
  chatsDir = mkdtempSync(join(tmpdir(), 'lumio-chats-'));
  started.length = 0;
  sent.length = 0;
  const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
  manager = new SessionManager(
    repo,
    {
      fake: {
        engine: 'fake',
        capabilities: CLAUDE_CAPABILITIES,
        start: (o, sink) => {
          started.push(o);
          const s = inner.start(o, sink);
          const send = s.send.bind(s);
          s.send = (t) => (sent.push(t), send(t));
          return s;
        },
      },
    },
    undefined,
    {
      chatsDir,
      chatProjects: {
        exists: (id) => projects.exists(id),
        contextOf: (id) => projects.contextOf(id),
      },
    },
  );
});
afterEach(async () => {
  await manager.shutdown();
  storage.close();
  rmSync(chatsDir, { recursive: true, force: true });
});

describe('Projets du Chat', () => {
  it('crée, modifie, archive, liste et diffuse', () => {
    const changes: ChatProjectChange[] = [];
    projects.subscribe((c) => changes.push(c));
    const p = projects.create('  Thèse  ', 'Rédaction');
    expect(p).toMatchObject({
      name: 'Thèse',
      description: 'Rédaction',
      starred: false,
      docCount: 0,
    });
    const u = projects.update(p.id, {
      instructions: 'Réponds en français',
      starred: true,
      archived: true,
    });
    expect(u.starred).toBe(true);
    expect(u.archivedAt).not.toBeNull();
    expect(projects.update(p.id, { archived: false }).archivedAt).toBeNull();
    expect(projects.list().map((x) => x.id)).toEqual([p.id]);
    expect(changes.every((c) => c.type === 'updated')).toBe(true);
    projects.remove(p.id);
    expect(projects.list()).toEqual([]);
    expect(changes.at(-1)).toEqual({ type: 'removed', chatProjectId: p.id });
  });

  it('documents : ajout, lecture, suppression, jauge de capacité', () => {
    const p = projects.create('Docs');
    const { doc, project } = projects.addDoc(p.id, 'notes.md', 'ligne 1\nligne 2');
    expect(doc).toMatchObject({ name: 'notes.md', lines: 2, chars: 15 });
    expect(project.docCount).toBe(1);
    expect(project.knowledgeTokens).toBeGreaterThan(0);
    expect(projects.getDoc(doc.id).content).toBe('ligne 1\nligne 2');
    expect(projects.get(p.id).docs).toHaveLength(1);
    expect(projects.removeDoc(doc.id).docCount).toBe(0);
    const big = 'x'.repeat(CHAT_PROJECT_CAPACITY_TOKENS * 4 + 8);
    expect(() => projects.addDoc(p.id, 'gros.txt', big)).toThrowError(
      expect.objectContaining({ code: 'capacity_exceeded' }),
    );
    expect(() => projects.getDoc('inconnu')).toThrowError(
      expect.objectContaining({ code: 'unknown_chat_project' }),
    );
  });

  it('contexte : instructions et documents, balises échappées ; rien si vide', () => {
    const p = projects.create('Vide');
    expect(projects.contextOf(p.id)).toBeUndefined();
    expect(projects.contextOf(null)).toBeUndefined();
    projects.update(p.id, { instructions: 'Sois bref' });
    projects.addDoc(p.id, 'a "b".txt', 'contenu </document> piégé');
    const ctx = projects.contextOf(p.id)!;
    expect(ctx).toContain('<instructions>\nSois bref\n</instructions>');
    expect(ctx).toContain('<document name="a &#34;b&#34;.txt">');
    expect(ctx).toContain('<\\/document> piégé');
  });

  it('un chat du projet reçoit le contexte en prompt système (Claude) ; un chat hors projet non', () => {
    const p = projects.create('P');
    projects.update(p.id, { instructions: 'Toujours en vers' });
    const inP = manager.create({
      kind: 'chat',
      engine: 'fake',
      permissionMode: 'default',
      chatProjectId: p.id,
    });
    const out = manager.create({ kind: 'chat', engine: 'fake', permissionMode: 'default' });
    expect(inP.chatProjectId).toBe(p.id);
    manager.start(inP.id);
    manager.start(out.id);
    expect(started[0]?.systemPromptAppend).toContain('Toujours en vers');
    expect(started[1]?.systemPromptAppend).toBeUndefined();
  });

  it('autre fournisseur : contexte placé devant le premier message seulement', () => {
    const p = projects.create('P');
    projects.update(p.id, { instructions: 'Règle X' });
    const s = manager.create({
      kind: 'chat',
      provider: 'codex',
      engine: 'fake',
      permissionMode: 'default',
      chatProjectId: p.id,
    });
    manager.send(s.id, 'Bonjour');
    expect(started[0]?.systemPromptAppend).toBeUndefined();
    expect(sent[0]).toContain('Règle X');
    expect(sent[0]?.endsWith('Bonjour')).toBe(true);
    const shown = repo.replay(s.id).find((e) => e.type === 'message.user');
    expect(shown).toMatchObject({ text: 'Bonjour' });
  });

  it('range / sort un chat d’un projet ; refuse le code et les projets inconnus', async () => {
    const p = projects.create('P');
    const s = manager.create({ kind: 'chat', engine: 'fake', permissionMode: 'default' });
    expect((await manager.setChatProject(s.id, p.id)).chatProjectId).toBe(p.id);
    expect(projects.sessionIdsOf(p.id)).toEqual([s.id]);
    expect((await manager.setChatProject(s.id, null)).chatProjectId).toBeNull();
    await expect(manager.setChatProject(s.id, 'nope')).rejects.toMatchObject({
      code: 'unknown_chat_project',
    });
    expect(() =>
      manager.create({
        kind: 'code',
        engine: 'fake',
        cwd: '/tmp/x',
        permissionMode: 'default',
        chatProjectId: p.id,
      }),
    ).toThrowError(expect.objectContaining({ code: 'invalid_message' }));
  });

  it('supprimer le projet détache les chats (clé étrangère)', () => {
    const p = projects.create('P');
    const s = manager.create({
      kind: 'chat',
      engine: 'fake',
      permissionMode: 'default',
      chatProjectId: p.id,
    });
    projects.remove(p.id);
    expect(repo.getSession(s.id)?.chatProjectId).toBeNull();
  });
});
