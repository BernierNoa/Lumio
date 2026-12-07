import type { AgentEvent, PermissionMode, ProjectInfo, SessionInfo } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import { indicatorOf, newlyWaiting } from '../src/renderer/src/code/attention';
import {
  MODES,
  alwaysLabel,
  applyMention,
  extractMentions,
  isPlanRequest,
  mentionAt,
  nextMode,
  outcomeLabel,
  planText,
} from '../src/renderer/src/code/permissions';
import {
  describeTool,
  diffStats,
  latestTodos,
  relativePath,
  summarizeChanges,
  withSummaries,
} from '../src/renderer/src/code/tools';
import { buildTranscript } from '../src/renderer/src/chat/transcript';
import { createChatStore } from '../src/renderer/src/store';

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  kind: 'code',
  projectId: 'p1',
  chatProjectId: null,
  title: id,
  provider: 'claude',
  engine: 'fake',
  model: null,
  effort: null,
  permissionMode: 'default',
  cwd: '/work',
  branch: 'main',
  engineSessionId: null,
  preview: null,
  archivedAt: null,
  status: 'idle',
  createdAt: 1,
  updatedAt: 1,
  ...over,
});
const project = (id: string, over: Partial<ProjectInfo> = {}): ProjectInfo => ({
  id,
  name: id,
  path: `/p/${id}`,
  createdAt: 1,
  useClaudeSettings: false,
  claudeSettings: 'inherit',
  connectors: 'inherit',
  includeConnectors: false,
  isGit: true,
  branch: 'main',
  available: true,
  ...over,
});
const ev = (seq: number, type: AgentEvent['type'], rest: Record<string, unknown>): AgentEvent =>
  ({ type, sessionId: 's', seq, ts: seq, ...rest }) as unknown as AgentEvent;

describe('modes de permission', () => {
  it('Maj+Tab : default → acceptEdits → auto → plan → default', () => {
    let m: PermissionMode = 'default';
    const seen: PermissionMode[] = [];
    for (let i = 0; i < 5; i++) {
      m = nextMode(m);
      seen.push(m);
    }
    expect(seen).toEqual(['acceptEdits', 'auto', 'plan', 'default', 'acceptEdits']);
    expect(MODES.map((x) => x.id)).toEqual(['default', 'acceptEdits', 'auto', 'plan']);
  });
});

describe('logique des permissions', () => {
  it('« toujours autoriser » nomme son périmètre : cet outil, cette session', () => {
    expect(alwaysLabel('Bash')).toBe('Toujours autoriser Bash pour cette session');
  });

  it('ExitPlanMode est un plan, pas une permission d’outil ; le plan est présenté en entier', () => {
    expect(isPlanRequest({ tool: 'ExitPlanMode' })).toBe(true);
    expect(isPlanRequest({ tool: 'Write' })).toBe(false);
    expect(planText({ input: { plan: '## Plan\n1. a' } })).toBe('## Plan\n1. a');
    expect(planText({ input: { x: 1 } })).toContain('"x": 1');
  });

  it('libellés d’issue : une fois, toute la session, refus, plan', () => {
    expect(outcomeLabel({ state: 'pending', tool: 'Write' })).toMatch(/attente/);
    expect(outcomeLabel({ state: 'allow', tool: 'Write' })).toBe('Autorisé une fois');
    expect(outcomeLabel({ state: 'allowAlways', tool: 'Write' })).toContain('toute la session');
    expect(outcomeLabel({ state: 'deny', tool: 'Write' })).toBe('Refusé');
    expect(outcomeLabel({ state: 'allow', tool: 'ExitPlanMode' })).toBe('Plan approuvé');
    expect(outcomeLabel({ state: 'deny', tool: 'ExitPlanMode' })).toBe('Plan refusé');
  });

  it('les demandes se tranchent dans le transcript sans jamais passer à « autorisé » tout seul', () => {
    const pending = buildTranscript([
      ev(0, 'permission.request', { requestId: 'r', tool: 'Write', input: {}, suggestions: [] }),
    ]);
    expect(pending[0]).toMatchObject({ state: 'pending' });
    const always = buildTranscript([
      ev(0, 'permission.request', { requestId: 'r', tool: 'Write', input: {}, suggestions: [] }),
      ev(1, 'permission.response', { requestId: 'r', decision: 'allowAlways' }),
    ]);
    expect(always[0]).toMatchObject({ state: 'allowAlways' });
  });
});

describe('mentions @', () => {
  it('détecte la mention en cours avant le curseur', () => {
    expect(mentionAt('lis @src/ap', 11)).toEqual({ start: 4, query: 'src/ap' });
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' });
    expect(mentionAt('mail a@b.fr', 11)).toBeNull(); // pas précédé d'une espace
    expect(mentionAt('lis @a et suite', 15)).toBeNull(); // curseur après l'espace
  });

  it('insère le chemin choisi et replace le curseur', () => {
    expect(applyMention('lis @sr plus', 7, 'src/app.ts')).toEqual({
      text: 'lis @src/app.ts  plus',
      caret: 16,
    });
  });

  it('n’envoie comme pièces jointes que les chemins proposés par le core', () => {
    const known = new Set(['src/a.ts', 'README.md']);
    expect(extractMentions('lis @src/a.ts et @README.md et @inconnu et @../secret', known)).toEqual(
      ['src/a.ts', 'README.md'],
    );
  });
});

describe('cartes d’outils', () => {
  it('Bash : commande en résumé ; Read/Write/Edit : chemin relatif au projet', () => {
    expect(
      describeTool({
        name: 'Bash',
        input: { command: 'npm test\nsuite', description: 'Lancer les tests' },
      }),
    ).toMatchObject({
      kind: 'bash',
      summary: 'Lancer les tests',
    });
    expect(describeTool({ name: 'Bash', input: { command: 'ls -la\nx' } }).summary).toBe('ls -la');
    expect(
      describeTool({ name: 'Read', input: { file_path: '/work/src/a.ts' } }, '/work'),
    ).toMatchObject({ kind: 'read', summary: 'src/a.ts' });
    expect(
      describeTool(
        { name: 'Write', input: { file_path: '/work/a.txt', content: 'a\nb\nc' } },
        '/work',
      ).stats,
    ).toEqual({ added: 3, removed: 0 });
    expect(describeTool({ name: 'WebFetch', input: { url: 'https://x.dev', n: 2 } })).toMatchObject(
      { kind: 'other', summary: 'https://x.dev' },
    );
  });

  it('chemins Windows : relatif au dossier du projet, insensible à la casse du lecteur', () => {
    expect(relativePath('C:\\Users\\Noa\\proj', 'C:\\Users\\Noa\\proj\\src\\app.ts')).toBe(
      'src/app.ts',
    );
    expect(relativePath('c:\\users\\noa\\proj', 'C:\\Users\\Noa\\proj\\README.md')).toBe(
      'README.md',
    );
    expect(relativePath('C:\\proj', 'C:\\projet\\a.ts')).toBe('C:\\projet\\a.ts'); // préfixe trompeur : inchangé
    expect(relativePath('/work', '/work/a.ts')).toBe('a.ts');
    expect(relativePath('/work', '/autre/a.ts')).toBe('/autre/a.ts');
  });

  it('résumé +/− : lignes ajoutées et supprimées (plus longue sous-séquence commune)', () => {
    expect(diffStats('a\nb', 'a\nB\nc')).toEqual({ added: 2, removed: 1 });
    expect(diffStats('', 'x\ny')).toEqual({ added: 2, removed: 0 });
    expect(diffStats('x\ny', '')).toEqual({ added: 0, removed: 2 });
    expect(diffStats('a\nb', 'a\nb')).toEqual({ added: 0, removed: 0 });
    const edit = describeTool(
      {
        name: 'Edit',
        input: {
          file_path: '/w/a.ts',
          old_string: 'const a = 1;\nconst b = 2;',
          new_string: 'const a = 10;\nconst b = 2;\nconst c = 3;',
        },
      },
      '/w',
    );
    expect(edit.stats).toEqual({ added: 2, removed: 1 });
  });

  it('MultiEdit additionne ; la synthèse ignore les éditions en échec et compte les fichiers', () => {
    const multi = describeTool(
      {
        name: 'MultiEdit',
        input: {
          file_path: '/w/a.ts',
          edits: [
            { old_string: 'a', new_string: 'b' },
            { old_string: 'c', new_string: 'c\nd' },
          ],
        },
      },
      '/w',
    );
    expect(multi.stats).toEqual({ added: 2, removed: 1 });
    const items = buildTranscript([
      ev(0, 'tool.call', {
        id: 't1',
        name: 'Write',
        input: { file_path: '/w/a.txt', content: 'x\ny' },
      }),
      ev(1, 'tool.result', { id: 't1', output: 'ok', isError: false }),
      ev(2, 'tool.call', {
        id: 't2',
        name: 'Edit',
        input: { file_path: '/w/b.ts', old_string: 'a', new_string: 'b' },
      }),
      ev(3, 'tool.result', { id: 't2', output: 'refusé', isError: true }),
      ev(4, 'tool.call', { id: 't3', name: 'Read', input: { file_path: '/w/c.ts' } }),
    ]).flatMap((i) => (i.kind === 'tool' ? [i] : []));
    expect(summarizeChanges(items, '/w')).toEqual({ files: 1, added: 2, removed: 0 });
  });

  it('une ligne de synthèse est ajoutée à la fin de chaque tour qui a modifié des fichiers', () => {
    const items = buildTranscript([
      ev(0, 'message.user', { text: 'a' }),
      ev(1, 'tool.call', {
        id: 't1',
        name: 'Write',
        input: { file_path: '/w/a.txt', content: 'x' },
      }),
      ev(2, 'tool.result', { id: 't1', output: 'ok', isError: false }),
      ev(3, 'message.user', { text: 'b' }),
      ev(4, 'tool.call', { id: 't2', name: 'Read', input: { file_path: '/w/a.txt' } }),
    ]);
    const out = withSummaries(items, '/w');
    expect(out.filter((e) => e.type === 'summary')).toHaveLength(1);
    const idx = out.findIndex((e) => e.type === 'summary');
    expect(out[idx + 1]).toMatchObject({ type: 'item', item: { kind: 'user', text: 'b' } });
  });

  it('latestTodos renvoie la dernière liste de tâches', () => {
    const events = [
      ev(0, 'plan.update', { items: [{ content: 'a', status: 'pending' }] }),
      ev(1, 'message.user', { text: 'x' }),
      ev(2, 'plan.update', {
        items: [
          { content: 'a', status: 'completed' },
          { content: 'b', status: 'in_progress' },
        ],
      }),
    ];
    expect(latestTodos(events)).toHaveLength(2);
    expect(latestTodos(events)[0]!.status).toBe('completed');
    expect(latestTodos([])).toEqual([]);
  });
});

describe('sessions parallèles : indicateurs et attention', () => {
  it('indicateur : en cours, attend, terminée, erreur, nouvelle', () => {
    expect(indicatorOf({ status: 'working', preview: null })).toBe('running');
    expect(indicatorOf({ status: 'waiting', preview: 'x' })).toBe('waiting');
    expect(indicatorOf({ status: 'idle', preview: 'x' })).toBe('done');
    expect(indicatorOf({ status: 'idle', preview: null })).toBe('idle');
    expect(indicatorOf({ status: 'error', preview: 'x' })).toBe('error');
  });

  it('notifie quand une session NON affichée passe à « attend », pas celle qu’on regarde', () => {
    const prev = { a: session('a'), b: session('b'), c: session('c', { kind: 'chat' }) };
    const next = {
      a: session('a', { status: 'waiting' }),
      b: session('b', { status: 'waiting' }),
      c: session('c', { kind: 'chat', status: 'waiting' }),
    };
    const watching = { selectedCodeId: 'a', onCodeTab: true, windowFocused: true };
    expect(newlyWaiting(prev, next, watching).map((s) => s.id)).toEqual(['b']); // a est affichée, c est un chat
    expect(
      newlyWaiting(prev, next, { ...watching, windowFocused: false }).map((s) => s.id),
    ).toEqual(['a', 'b']);
    expect(newlyWaiting(prev, next, { ...watching, onCodeTab: false }).map((s) => s.id)).toEqual([
      'a',
      'b',
    ]);
    expect(newlyWaiting(next, next, watching)).toEqual([]); // déjà en attente : pas de re-notification
  });
});

describe('store : projets et sélection du code', () => {
  it('reçoit, met à jour et supprime des projets poussés par le core', () => {
    const store = createChatStore();
    store.actions.setProjects([project('p1')]);
    store.actions.applyServerMessage({ type: 'project.updated', project: project('p2') });
    store.actions.applyServerMessage({
      type: 'project.updated',
      project: project('p1', { useClaudeSettings: true }),
    });
    expect(Object.keys(store.getState().projects).sort()).toEqual(['p1', 'p2']);
    expect(store.getState().projects['p1']!.useClaudeSettings).toBe(true);
    store.actions.applyServerMessage({ type: 'project.removed', projectId: 'p1' });
    expect(Object.keys(store.getState().projects)).toEqual(['p2']);
  });

  it('la sélection du Code est indépendante de celle du Chat et efface l’alerte', () => {
    const store = createChatStore();
    store.actions.setSessions([session('code1'), session('chat1', { kind: 'chat' })]);
    store.actions.select('chat1');
    store.actions.setAttention('code1', true);
    store.actions.selectCode('code1');
    expect(store.getState().selectedId).toBe('chat1');
    expect(store.getState().selectedCodeId).toBe('code1');
    expect(store.getState().attention['code1']).toBeUndefined();
  });

  it('supprimer une session retire sa sélection, son historique et son alerte', () => {
    const store = createChatStore();
    store.actions.setSessions([session('s1')]);
    store.actions.setHistory(session('s1'), []);
    store.actions.selectCode('s1');
    store.actions.setAttention('s1', true);
    store.actions.removeSession('s1');
    const s = store.getState();
    expect([s.selectedCodeId, s.sessions['s1'], s.events['s1'], s.attention['s1']]).toEqual([
      null,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('plusieurs sessions actives en parallèle : chaque journal reste isolé', () => {
    const store = createChatStore();
    store.actions.setHistory(session('a', { status: 'working' }), []);
    store.actions.setHistory(session('b', { status: 'waiting' }), []);
    const e = (sid: string, seq: number) =>
      ({ type: 'message.user', sessionId: sid, seq, ts: seq, text: sid }) as AgentEvent;
    store.actions.pushEvent(e('a', 0));
    store.actions.pushEvent(e('b', 0));
    store.actions.pushEvent(e('a', 1));
    expect(store.getState().events['a']!.map((x) => x.seq)).toEqual([0, 1]);
    expect(store.getState().events['b']!.map((x) => x.seq)).toEqual([0]);
  });
});
