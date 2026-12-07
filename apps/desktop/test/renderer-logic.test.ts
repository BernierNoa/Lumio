import type { AgentEvent, SessionInfo } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import { formatWhen, groupConversations, matchesQuery } from '../src/renderer/src/chat/groups';
import {
  buildTranscript,
  isThinking,
  pendingPermission,
} from '../src/renderer/src/chat/transcript';

const ev = <T extends AgentEvent['type']>(
  seq: number,
  type: T,
  rest: Record<string, unknown>,
): AgentEvent => ({ type, sessionId: 's', seq, ts: seq, ...rest }) as unknown as AgentEvent;

describe('transcript (journal → éléments de conversation)', () => {
  it('assemble le streaming puis le texte complet fait foi', () => {
    const events = [
      ev(0, 'message.user', { text: 'salut' }),
      ev(1, 'message.delta', { messageId: 'm', text: 'Bon' }),
      ev(2, 'message.delta', { messageId: 'm', text: 'jour' }),
    ];
    let items = buildTranscript(events);
    expect(items).toEqual([
      { kind: 'user', seq: 0, text: 'salut' },
      { kind: 'assistant', id: 'm', seq: 1, text: 'Bonjour', streaming: true },
    ]);
    items = buildTranscript([
      ...events,
      ev(3, 'message.completed', { messageId: 'm', text: 'Bonjour !' }),
    ]);
    expect(items[1]).toMatchObject({ text: 'Bonjour !', streaming: false });
  });

  it('un tour terminé arrête le streaming ; interrompu ajoute un marqueur', () => {
    const items = buildTranscript([
      ev(0, 'message.user', { text: 'x' }),
      ev(1, 'message.delta', { messageId: 'm', text: 'abc' }),
      ev(2, 'turn.completed', { reason: 'interrupted', durationMs: 1 }),
    ]);
    expect(items[1]).toMatchObject({ streaming: false, text: 'abc' });
    expect(items.at(-1)).toEqual({ kind: 'interrupted', seq: 2 });
  });

  it('permission : en attente puis tranchée ; erreur conservée', () => {
    const base = [
      ev(0, 'permission.request', { requestId: 'r', tool: 'Write', input: {}, suggestions: [] }),
    ];
    expect(pendingPermission(buildTranscript(base))?.requestId).toBe('r');
    const done = buildTranscript([
      ...base,
      ev(1, 'permission.response', { requestId: 'r', decision: 'deny' }),
      ev(2, 'error', { code: 'auth_required', message: 'm' }),
    ]);
    expect(pendingPermission(done)).toBeUndefined();
    expect(done[0]).toMatchObject({ state: 'deny' });
    expect(done[1]).toMatchObject({ kind: 'error', code: 'auth_required' });
  });

  it('isThinking : tour en cours sans texte de réponse', () => {
    const user = buildTranscript([ev(0, 'message.user', { text: 'x' })]);
    expect(isThinking(user, 'working')).toBe(true);
    expect(isThinking(user, 'idle')).toBe(false);
    const streaming = buildTranscript([
      ev(0, 'message.user', { text: 'x' }),
      ev(1, 'message.delta', { messageId: 'm', text: 'a' }),
    ]);
    expect(isThinking(streaming, 'working')).toBe(false);
    expect(isThinking([], 'working')).toBe(true);
  });
});

const session = (id: string, over: Partial<SessionInfo>): SessionInfo => ({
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
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

describe('liste des conversations', () => {
  const now = new Date(2026, 10, 20, 15, 0, 0).getTime(); // 20 nov. 2026, 15:00
  const at = (days: number, h = 10) => new Date(2026, 10, 20 - days, h, 0, 0).getTime();

  it('groupe par date, trie par activité, ignore les sessions de code et masque les groupes vides', () => {
    const list = [
      session('ancien', { updatedAt: at(30) }),
      session('hier', { updatedAt: at(1, 22) }),
      session('aujourdhui-tot', { updatedAt: at(0, 8) }),
      session('aujourdhui-tard', { updatedAt: at(0, 14) }),
      session('semaine', { updatedAt: at(5) }),
      session('code', { kind: 'code', updatedAt: at(0) }),
    ];
    const groups = groupConversations(list, now);
    expect(groups.map((g) => g.label)).toEqual([
      "Aujourd'hui",
      'Hier',
      '7 derniers jours',
      'Plus ancien',
    ]);
    expect(groups[0]!.sessions.map((s) => s.id)).toEqual(['aujourdhui-tard', 'aujourdhui-tot']);
    expect(groups.flatMap((g) => g.sessions).some((s) => s.id === 'code')).toBe(false);
    expect(groupConversations([session('a', { updatedAt: at(0) })], now).map((g) => g.id)).toEqual([
      'today',
    ]);
  });

  it('recherche insensible à la casse et aux accents, dans le titre et l’aperçu', () => {
    const s = session('x', { title: 'Théorème de Pythagore', preview: 'Le carré de l’hypoténuse' });
    expect(matchesQuery(s, 'theoreme')).toBe(true);
    expect(matchesQuery(s, 'HYPOTENUSE')).toBe(true);
    expect(matchesQuery(s, 'euler')).toBe(false);
    expect(matchesQuery(s, '  ')).toBe(true);
    const groups = groupConversations(
      [s, session('y', { title: 'Autre', updatedAt: at(0) })],
      now,
      'pythagore',
    );
    expect(groups.flatMap((g) => g.sessions.map((x) => x.id))).toEqual(['x']);
  });

  it('formatWhen : heure, Hier, date courte', () => {
    expect(formatWhen(at(0, 9), now)).toMatch(/09[:h]00/);
    expect(formatWhen(at(1), now)).toBe('Hier');
    expect(formatWhen(at(10), now)).toMatch(/10/);
  });
});
