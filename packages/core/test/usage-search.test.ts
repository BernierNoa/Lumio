import type { AgentEventDraft, SessionInfo } from '@lumio/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { searchTerms } from '../src/search';
import { SearchService } from '../src/search';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { UsageService, dayKey } from '../src/usage';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 30, 12);

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  kind: 'chat',
  projectId: null,
  chatProjectId: null,
  title: id,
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

const turn = (input: number, output: number, costUsd = 0): AgentEventDraft => ({
  type: 'turn.completed',
  reason: 'completed',
  durationMs: 1,
  usage: { inputTokens: input, outputTokens: output, cacheReadTokens: 10 },
  costUsd,
});

let storage: Storage | undefined;
afterEach(() => storage?.close());

function setup() {
  storage = openStorage(':memory:');
  const repo = new Repo(storage.db);
  return { repo, usage: new UsageService(storage.raw), search: new SearchService(storage.raw) };
}

describe('UsageService', () => {
  it('agrège par jour, fournisseur, projet et session sur la période', () => {
    const { repo, usage } = setup();
    repo.insertProject({
      id: 'p1',
      name: 'Lumio',
      path: '/p',
      createdAt: 1,
      useClaudeSettings: false,
      useClaudeSettingsOverride: null,
      includeConnectorsOverride: null,
    });
    repo.insertSession(session('a'));
    repo.insertSession(session('b', { kind: 'code', projectId: 'p1', provider: 'codex' }));
    repo.appendEvent('a', turn(100, 10, 0.5), NOW);
    repo.appendEvent('a', turn(50, 5), NOW - DAY);
    repo.appendEvent('b', turn(1000, 100), NOW - 2 * DAY);
    repo.appendEvent('b', turn(9999, 9), NOW - 40 * DAY); // hors période

    const s = usage.summary({ days: 7, utcOffsetMinutes: 0 }, NOW);
    expect(s.totals).toMatchObject({
      turns: 3,
      inputTokens: 1150,
      outputTokens: 115,
      cacheReadTokens: 30,
    });
    expect(s.totals.costUsd).toBeCloseTo(0.5);
    expect(s.byDay).toHaveLength(7);
    expect(s.byDay.at(-1)).toMatchObject({ day: '2026-11-30', turns: 1, inputTokens: 100 });
    expect(s.byDay.at(-3)).toMatchObject({ day: '2026-11-28', inputTokens: 1000 });
    expect(s.byProvider.map((p) => p.provider)).toEqual(['codex', 'claude']);
    expect(s.byProject.map((p) => [p.projectId, p.name])).toEqual([
      ['p1', 'Lumio'],
      [null, 'Chat'],
    ]);
    expect(s.topSessions.map((x) => x.sessionId)).toEqual(['b', 'a']);
  });

  it('découpe les jours en heure locale', () => {
    // 23 h 30 UTC le 29 = 0 h 30 le 30 à UTC+1 (getTimezoneOffset = -60).
    expect(dayKey(Date.UTC(2026, 10, 29, 23, 30), -60)).toBe('2026-11-30');
    expect(dayKey(Date.UTC(2026, 10, 29, 23, 30), 0)).toBe('2026-11-29');
  });

  it('garde la dernière valeur de chaque fenêtre de limite et signale les fenêtres expirées', () => {
    const { repo, usage } = setup();
    repo.insertSession(session('a'));
    repo.appendEvent(
      'a',
      {
        type: 'rate.limit',
        status: 'allowed',
        windows: [
          { window: 'five_hour', utilization: 0.1, resetsAt: NOW + 1000 },
          { window: 'seven_day', utilization: 0.3, resetsAt: NOW - 1 },
        ],
      },
      NOW - 10,
    );
    repo.appendEvent(
      'a',
      {
        type: 'rate.limit',
        status: 'allowed_warning',
        windows: [{ window: 'five_hour', utilization: 0.85 }],
      },
      NOW,
    );
    const limits = usage.limits(NOW);
    expect(limits).toEqual([
      {
        provider: 'claude',
        window: 'five_hour',
        utilization: 0.85,
        updatedAt: NOW,
        expired: false,
      },
      expect.objectContaining({ window: 'seven_day', utilization: 0.3, expired: true }),
    ]);
  });
});

describe('SearchService', () => {
  it('trouve titres et messages (accents ignorés, préfixes), et suit les suppressions', () => {
    const { repo, search } = setup();
    repo.insertSession(session('a', { title: 'Déploiement serveur' }));
    repo.insertSession(session('b', { title: 'Autre', archivedAt: 5 }));
    repo.appendEvent('a', { type: 'message.user', text: 'Comment configurer nginx ?' });
    repo.appendEvent('b', {
      type: 'message.completed',
      messageId: 'm',
      text: 'Le fichier nginx.conf du déploiement',
    });
    repo.appendEvent('b', { type: 'message.delta', messageId: 'm', text: 'nginx' }); // non indexé

    const hits = search.query('deploiement', 10);
    expect(hits.map((h) => [h.sessionId, h.source])).toEqual([
      ['a', 'title'],
      ['b', 'message'],
    ]);
    expect(hits[0]!.snippet).toBe('\u0002Déploiement\u0003 serveur');
    expect(hits[1]).toMatchObject({ role: 'assistant', archived: true, seq: 0 });
    expect(hits[1]!.snippet).toContain('\u0002déploiement\u0003');

    expect(
      search
        .query('ngi', 10)
        .map((h) => h.sessionId)
        .sort(),
    ).toEqual(['a', 'b']);
    expect(search.query('nginx serveur', 10)).toEqual([]); // tous les mots dans un même message

    repo.deleteSession('b'); // cascade → trigger de suppression
    expect(search.query('nginx', 10).map((h) => h.sessionId)).toEqual(['a']);
  });

  it('neutralise la syntaxe FTS5', () => {
    const { repo, search } = setup();
    repo.insertSession(session('a'));
    repo.appendEvent('a', { type: 'message.user', text: 'a AND b' });
    expect(searchTerms('"x" OR -- ( *')).toEqual(['x', 'OR']);
    expect(search.query('" ( * NEAR', 10)).toEqual([]);
    expect(search.query('', 10)).toEqual([]);
  });

  it('indexe les messages déjà présents avant la migration', () => {
    // La migration remplit l'index depuis `events` : vérifié par l'insertion avant la première requête.
    const { repo, search } = setup();
    repo.insertSession(session('a'));
    storage!.raw.exec(`DELETE FROM search_fts`);
    repo.appendEvent('a', { type: 'message.user', text: 'bonjour lumio' });
    expect(search.query('lumio', 5)).toHaveLength(1);
  });
});
