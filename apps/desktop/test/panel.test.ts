import type { GitStatus, ServerMessage } from '@lumio/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { CoreClient } from '../src/renderer/src/core/client';
import { PanelController, type TerminalHost } from '../src/renderer/src/code/panel-controller';
import {
  checkState,
  clampPanelHeight,
  commitBlocker,
  countDiffLines,
  languageFor,
  MAX_RENDER_LINES,
  stagedCount,
} from '../src/renderer/src/code/panel-logic';
import { createChatStore, emptyGit } from '../src/renderer/src/store';

const file = (path: string, over: Record<string, unknown> = {}) => ({
  path,
  status: 'modified' as const,
  staged: false,
  unstaged: true,
  additions: 1,
  deletions: 0,
  binary: false,
  ...over,
});
const repo = (...files: ReturnType<typeof file>[]): GitStatus => ({
  state: 'repo',
  branch: 'main',
  detached: false,
  files,
  truncated: false,
});

function setup(handler: (cmd: Record<string, unknown>) => unknown) {
  const store = createChatStore();
  const listeners = new Set<(m: ServerMessage) => void>();
  const calls: Array<Record<string, unknown>> = [];
  const client = {
    request: vi.fn((cmd: Record<string, unknown>) => {
      calls.push(cmd);
      try {
        const data = handler(cmd);
        return Promise.resolve({ type: 'reply', id: 'x', command: cmd['type'], data });
      } catch (e) {
        return Promise.reject(e);
      }
    }),
    subscribe: (l: (m: ServerMessage) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  } as unknown as CoreClient;
  const written: Array<[string, string]> = [];
  const created: string[] = [];
  const disposed: string[] = [];
  const known = new Set<string>();
  const host: TerminalHost = {
    create: (info) => {
      created.push(info.id);
      known.add(info.id);
    },
    has: (id) => known.has(id),
    write: (id, d) => written.push([id, d]),
    reset: vi.fn(),
    dispose: (id) => {
      disposed.push(id);
      known.delete(id);
    },
    size: () => ({ cols: 90, rows: 20 }),
  };
  const ctl = new PanelController(client, store, host);
  const push = (m: ServerMessage) => listeners.forEach((l) => l(m));
  const stop = ctl.start();
  return { store, ctl, calls, written, created, disposed, host, push, stop };
}

describe('logique pure du panneau', () => {
  it('état des cases : coché, partiel, décoché', () => {
    expect(checkState({ staged: true, unstaged: false })).toBe('checked');
    expect(checkState({ staged: true, unstaged: true })).toBe('partial');
    expect(checkState({ staged: false, unstaged: true })).toBe('unchecked');
  });

  it('commit : message non vide et au moins un fichier indexé', () => {
    const base = { ...emptyGit(), status: repo(file('a.txt')) };
    expect(commitBlocker(undefined)).toMatch(/dépôt/);
    expect(commitBlocker(base)).toMatch(/fichier/);
    const staged = { ...base, status: repo(file('a.txt', { staged: true })) };
    expect(commitBlocker(staged)).toMatch(/message/);
    expect(commitBlocker({ ...staged, commitMessage: '   ' })).toMatch(/message/);
    expect(commitBlocker({ ...staged, commitMessage: 'feat' })).toBeNull();
    expect(commitBlocker({ ...staged, commitMessage: 'feat', committing: true })).toMatch(/cours/);
    expect(stagedCount(staged.status)).toBe(1);
    expect(commitBlocker({ ...emptyGit(), status: { ...repo(), state: 'not_repo' } })).toMatch(
      /dépôt/,
    );
  });

  it('langages, seuils et hauteur du panneau', () => {
    expect(languageFor('src/a.tsx')).toBe('tsx');
    expect(languageFor('Makefile')).toBeNull();
    expect(languageFor('x/y.PS1')).toBe('powershell');
    expect(countDiffLines([{ hunks: [{ changes: [1, 2] }, { changes: [3] }] }])).toBe(3);
    expect(MAX_RENDER_LINES).toBeGreaterThan(1000);
    expect(clampPanelHeight(10, 1000)).toBe(160);
    expect(clampPanelHeight(5000, 1000)).toBe(800);
    expect(clampPanelHeight(400, 1000)).toBe(400);
  });
});

describe('PanelController — Git', () => {
  const status = repo(file('a.txt'), file('b.txt'));
  it('refresh : statut, premier fichier sélectionné, diff chargé', async () => {
    const t = setup((c) =>
      c['type'] === 'git.status'
        ? { status }
        : { diff: { path: c['path'], text: 'diff', binary: false, tooLarge: false } },
    );
    await t.ctl.refresh('p1');
    const g = t.store.getState().git['p1']!;
    expect(g.status?.files).toHaveLength(2);
    expect(g.selected).toBe('a.txt');
    expect(g.diff?.path).toBe('a.txt');
    expect(g.loading).toBe(false);
  });

  it('refresh conserve le fichier choisi s’il existe encore, sinon prend le premier', async () => {
    let current = status;
    const t = setup((c) =>
      c['type'] === 'git.status'
        ? { status: current }
        : { diff: { text: '', binary: false, tooLarge: false } },
    );
    await t.ctl.refresh('p1');
    await t.ctl.selectFile('p1', 'b.txt');
    await t.ctl.refresh('p1');
    expect(t.store.getState().git['p1']?.selected).toBe('b.txt');
    current = repo(file('c.txt'));
    await t.ctl.refresh('p1');
    expect(t.store.getState().git['p1']?.selected).toBe('c.txt');
    current = repo();
    await t.ctl.refresh('p1');
    expect(t.store.getState().git['p1']).toMatchObject({ selected: null, diff: null });
  });

  it('une erreur Git s’affiche telle quelle', async () => {
    const t = setup(() => {
      throw new Error('fatal: boom');
    });
    await t.ctl.refresh('p1');
    expect(t.store.getState().git['p1']?.error).toBe('fatal: boom');
  });

  it('commit : envoie le message, vide la saisie, mémorise le commit ; erreur → bandeau', async () => {
    let fail = true;
    const t = setup((c) => {
      if (c['type'] === 'git.commit') {
        if (fail) throw new Error('Identité Git manquante');
        return { status: repo(), commit: 'abc1234' };
      }
      if (c['type'] === 'git.status') return { status: repo() };
      return {};
    });
    t.store.actions.patchGit('p1', {
      status: repo(file('a', { staged: true })),
      commitMessage: 'feat: x',
    });
    await t.ctl.commit('p1');
    expect(t.store.getState().git['p1']).toMatchObject({
      commitError: 'Identité Git manquante',
      commitMessage: 'feat: x', // la saisie est conservée pour réessayer
      committing: false,
    });
    fail = false;
    await t.ctl.commit('p1');
    expect(t.store.getState().git['p1']).toMatchObject({
      commitError: null,
      commitMessage: '',
      lastCommit: 'abc1234',
    });
    expect(t.calls.filter((c) => c['type'] === 'git.commit')[1]).toMatchObject({
      message: 'feat: x',
    });
  });

  it('proposer un message remplit la saisie sans commiter', async () => {
    const t = setup(() => ({ message: 'feat: proposé' }));
    await t.ctl.suggest('p1');
    expect(t.store.getState().git['p1']).toMatchObject({
      commitMessage: 'feat: proposé',
      suggesting: false,
    });
    expect(t.calls.some((c) => c['type'] === 'git.commit')).toBe(false);
  });

  it('git.init uniquement sur appel explicite', async () => {
    const t = setup((c) => ({
      status: c['type'] === 'git.init' ? repo() : { ...repo(), state: 'not_repo' },
    }));
    await t.ctl.refresh('p1');
    expect(t.calls.some((c) => c['type'] === 'git.init')).toBe(false);
    await t.ctl.init('p1');
    expect(t.calls.some((c) => c['type'] === 'git.init')).toBe(true);
  });

  it('fin de tour : actualise le projet de la session (si son statut est chargé)', async () => {
    const t = setup(() => ({ status }));
    t.store.actions.upsertSession({
      id: 's1',
      projectId: 'p1',
    } as never);
    const turn = {
      type: 'event',
      event: { type: 'turn.completed', sessionId: 's1' },
    } as unknown as ServerMessage;
    t.push(turn);
    expect(t.calls).toHaveLength(0); // statut jamais chargé : rien à actualiser
    t.store.actions.patchGit('p1', { status });
    t.push(turn);
    await vi.waitFor(() => expect(t.calls.some((c) => c['type'] === 'git.status')).toBe(true));
  });
});

describe('PanelController — terminal', () => {
  const info = {
    id: 't1',
    projectId: 'p1',
    title: 'Terminal 1',
    history: '',
    exited: false,
    exitCode: null,
  };

  it('ouvre un terminal à la taille de l’hôte, sans cwd ni shell dans la commande', async () => {
    const t = setup(() => ({ terminal: info }));
    await t.ctl.openTerminal('p1');
    expect(t.calls[0]).toEqual({ type: 'terminal.open', projectId: 'p1', cols: 90, rows: 20 });
    expect(t.created).toEqual(['t1']);
    expect(t.store.getState().terminals['p1']).toHaveLength(1);
    expect(t.store.getState().activeTerminal['p1']).toBe('t1');
    expect(t.store.getState().panel).toMatchObject({ open: true, tab: 'terminal' });
  });

  it('route le flux du core vers l’écran, marque la sortie', async () => {
    const t = setup(() => ({ terminal: info }));
    await t.ctl.openTerminal('p1');
    t.push({ type: 'terminal.data', terminalId: 't1', data: 'hello' });
    expect(t.written).toContainEqual(['t1', 'hello']);
    t.store.actions.applyServerMessage({ type: 'terminal.exit', terminalId: 't1', code: 0 });
    t.push({ type: 'terminal.exit', terminalId: 't1', code: 0 });
    expect(t.store.getState().terminals['p1']?.[0]).toMatchObject({ exited: true, exitCode: 0 });
    expect(t.written.at(-1)?.[1]).toMatch(/processus terminé/);
  });

  it('fermer : commande au core, écran libéré, onglet retiré', async () => {
    const t = setup(() => ({ terminal: info }));
    await t.ctl.openTerminal('p1');
    await t.ctl.closeTerminal('p1', 't1');
    expect(t.calls.at(-1)).toEqual({ type: 'terminal.close', terminalId: 't1' });
    expect(t.disposed).toEqual(['t1']);
    expect(t.store.getState().terminals['p1']).toEqual([]);
    expect(t.store.getState().activeTerminal['p1']).toBeUndefined();
  });

  it('rechargement : les terminaux du core sont restaurés avec leur historique', async () => {
    const t = setup(() => ({ terminals: [{ ...info, history: 'ancien' }] }));
    await t.ctl.loadTerminals('p1');
    expect(t.created).toEqual(['t1']);
    expect(t.store.getState().terminals['p1']?.map((x) => x.id)).toEqual(['t1']);
    await t.ctl.loadTerminals('p1'); // déjà connu : l'écran est resynchronisé, pas recréé
    expect(t.created).toEqual(['t1']);
    expect(t.host.reset).toHaveBeenCalledWith('t1', 'ancien');
  });
});
