import type { SessionInfo } from '@lumio/protocol';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';

const session = (id: string): SessionInfo => ({
  id,
  kind: 'code',
  projectId: null,
  chatProjectId: null,
  title: 't',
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
});

let storage: Storage | undefined;
afterEach(() => storage?.close());

describe('SQLite + migrations', () => {
  it('crée les tables du PLAN §5 (+ réglages)', () => {
    storage = openStorage(':memory:');
    const names = storage.raw
      .prepare(
        "select name from sqlite_master where type='table' and name not like 'sqlite_%' and name not like '\\_\\_%' escape '\\'",
      )
      .all() as { name: string }[];
    expect(names.map((n) => n.name).sort()).toEqual([
      'agents',
      'artifacts',
      'chat_project_docs',
      'chat_projects',
      'checkpoints',
      'events',
      'kanban_tasks',
      'lumy_approvals',
      'lumy_inbox',
      'lumy_profiles',
      'lumy_routines',
      'lumy_spaces',
      'lumy_stages',
      'lumy_tasks',
      'mcp_bindings',
      'mcp_servers',
      'memories',
      'memory_fts',
      'memory_fts_config',
      'memory_fts_data',
      'memory_fts_docsize',
      'memory_fts_idx',
      'memory_links',
      'memory_meta',
      'notifications',
      'orchestrator_states',
      'projects',
      'push_subscriptions',
      'search_fts',
      'search_fts_config',
      'search_fts_content',
      'search_fts_data',
      'search_fts_docsize',
      'search_fts_idx',
      'session_summaries',
      'session_summaries_fts',
      'session_summaries_fts_config',
      'session_summaries_fts_data',
      'session_summaries_fts_docsize',
      'session_summaries_fts_idx',
      'sessions',
      'settings',
      'workflow_runs',
      'workflows',
    ]);
  });

  it('applique les migrations de façon idempotente sur un fichier', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-db-'));
    try {
      openStorage(dir).close();
      const again = openStorage(dir);
      try {
        const n = again.raw.prepare('select count(*) c from __drizzle_migrations').get() as {
          c: number;
        };
        expect(n.c).toBe(24);
      } finally {
        again.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});

describe('journal d’événements', () => {
  it('écrit puis relit et rejoue dans l’ordre, avec seq croissant par session', () => {
    storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    repo.insertSession(session('a'));
    repo.insertSession(session('b'));
    repo.appendEvent('a', { type: 'message.user', text: 'un' }, 10);
    repo.appendEvent('b', { type: 'message.user', text: 'autre' }, 11);
    repo.appendEvent('a', { type: 'message.delta', messageId: 'm', text: 'deux' }, 12);
    repo.appendEvent('a', { type: 'turn.completed', reason: 'completed', durationMs: 5 }, 13);

    const replay = repo.replay('a');
    expect(replay.map((e) => [e.seq, e.type, e.ts])).toEqual([
      [0, 'message.user', 10],
      [1, 'message.delta', 12],
      [2, 'turn.completed', 13],
    ]);
    expect(replay[1]).toMatchObject({ sessionId: 'a', messageId: 'm', text: 'deux' });
    expect(repo.replay('b')).toHaveLength(1);
    expect(repo.replay('a', 0).map((e) => e.seq)).toEqual([1, 2]); // afterSeq exclu
  });

  it('survit à une réouverture de la base (seq repart après le dernier)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-db-'));
    try {
      let s = openStorage(dir);
      let repo = new Repo(s.db);
      repo.insertSession(session('a'));
      repo.appendEvent('a', { type: 'message.user', text: 'avant' });
      s.close();

      s = openStorage(dir);
      storage = s;
      repo = new Repo(s.db);
      const ev = repo.appendEvent('a', { type: 'message.user', text: 'après' });
      expect(ev.seq).toBe(1);
      expect(repo.replay('a').map((e) => (e as { text: string }).text)).toEqual(['avant', 'après']);
      storage = undefined;
      s.close();
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  it('supprimer une session supprime ses événements (cascade)', () => {
    storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    repo.insertSession(session('a'));
    repo.appendEvent('a', { type: 'message.user', text: 'x' });
    repo.deleteSession('a');
    expect(repo.replay('a')).toEqual([]);
  });
});
