import type { GitStatus } from '@lumio/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { CoreClient } from '../src/renderer/src/core/client';
import { PanelController, type TerminalHost } from '../src/renderer/src/code/panel-controller';
import {
  commitBlocker,
  relativeDate,
  splitDiffByFile,
  syncLabel,
} from '../src/renderer/src/code/panel-logic';
import { createChatStore, emptyGit } from '../src/renderer/src/store';

const repo = (over: Partial<GitStatus> = {}): GitStatus => ({
  state: 'repo',
  branch: 'main',
  detached: false,
  files: [],
  truncated: false,
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
  operation: null,
  ...over,
});

function setup(handler: (cmd: Record<string, unknown>) => unknown) {
  const store = createChatStore();
  const calls: Array<Record<string, unknown>> = [];
  const client = {
    request: vi.fn((cmd: Record<string, unknown>) => {
      calls.push(cmd);
      try {
        return Promise.resolve(handler(cmd)).then((data) => ({
          type: 'reply',
          id: 'x',
          command: cmd['type'],
          data,
        }));
      } catch (e) {
        return Promise.reject(e);
      }
    }),
    subscribe: () => () => undefined,
  } as unknown as CoreClient;
  const host: TerminalHost = {
    create: vi.fn(),
    has: () => false,
    write: vi.fn(),
    reset: vi.fn(),
    dispose: vi.fn(),
    size: () => ({ cols: 80, rows: 20 }),
  };
  const ctl = new PanelController(client, store, host);
  return { store, ctl, calls };
}

describe('logique Git pure', () => {
  it('découpe un diff multi-fichiers par fichier (renommage compris)', () => {
    const text = [
      'diff --git a/a.ts b/a.ts',
      'index 1..2 100644',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1 +1 @@',
      '-x',
      '+y',
      'diff --git a/old.ts b/new.ts',
      'similarity index 100%',
      'rename from old.ts',
      'rename to new.ts',
      'diff --git a/del.ts b/del.ts',
      'deleted file mode 100644',
      '--- a/del.ts',
      '+++ /dev/null',
      '',
    ].join('\n');
    const parts = splitDiffByFile(text);
    expect([...parts.keys()]).toEqual(['a.ts', 'new.ts', 'del.ts']);
    expect(parts.get('a.ts')).toContain('+y');
    expect(parts.get('a.ts')).not.toContain('rename');
  });

  it('avance / retard et dates relatives', () => {
    expect(syncLabel(repo({ ahead: 2, behind: 1 }))).toBe('↑2 ↓1');
    expect(syncLabel(repo())).toBe('');
    expect(syncLabel(repo({ upstream: null, ahead: 3 }))).toBe('');
    const now = Date.UTC(2026, 11, 6, 12);
    expect(relativeDate(now - 10_000, now)).toBe('à l’instant');
    expect(relativeDate(now - 5 * 60_000, now)).toBe('il y a 5 min');
    expect(relativeDate(now - 3 * 3_600_000, now)).toBe('il y a 3 h');
    expect(relativeDate(now - 2 * 86_400_000, now)).toBe('il y a 2 j');
  });

  it('commit : amend sans fichier indexé, refus pendant un conflit', () => {
    const g = { ...emptyGit(), status: repo(), commitMessage: 'msg' };
    expect(commitBlocker(g)).toMatch(/Coche/);
    expect(commitBlocker({ ...g, amend: true })).toBeNull();
    const conflicted = repo({
      operation: 'merge',
      files: [
        {
          path: 'f',
          status: 'conflicted',
          staged: false,
          unstaged: true,
          additions: 0,
          deletions: 0,
          binary: false,
        },
      ],
    });
    expect(commitBlocker({ ...g, status: conflicted })).toMatch(/conflits/);
  });
});

describe('PanelController : opérations Git', () => {
  it('push : libellé pendant l’envoi, résumé ensuite, statut rafraîchi', async () => {
    let pushed = false;
    const { store, ctl, calls } = setup((c) => {
      if (c['type'] === 'git.push') {
        expect(store.getState().git['p']?.busy).toBe('Envoi…');
        pushed = true;
        return { status: repo(), output: '' };
      }
      if (c['type'] === 'git.status') return { status: repo({ ahead: pushed ? 0 : 1 }) };
      return {};
    });
    await ctl.push('p');
    const g = store.getState().git['p']!;
    expect(g.busy).toBeNull();
    expect(g.info).toMatch(/origin\/main/);
    expect(g.status?.ahead).toBe(0);
    expect(calls.map((c) => c['type'])).toEqual(['git.push', 'git.status']);
  });

  it('erreur : message affiché, une seule opération à la fois', async () => {
    let release: () => void = () => undefined;
    const { store, ctl, calls } = setup((c) => {
      if (c['type'] === 'git.fetch')
        return new Promise((r) => (release = () => r({ status: repo(), output: '' })));
      if (c['type'] === 'git.pull') throw new Error('Les branches ont divergé');
      if (c['type'] === 'git.status') return { status: repo() };
      return {};
    });
    const first = ctl.fetch('p');
    await Promise.resolve();
    await ctl.pull('p'); // ignorée : récupération en cours
    expect(calls.filter((c) => c['type'] === 'git.pull')).toHaveLength(0);
    release();
    await first;
    await ctl.pull('p', 'rebase');
    expect(calls.find((c) => c['type'] === 'git.pull')).toMatchObject({ strategy: 'rebase' });
    expect(store.getState().git['p']?.error).toMatch(/divergé/);
    ctl.clearInfo('p');
    expect(store.getState().git['p']?.error).toBeNull();
  });

  it('branches et remises chargées ensemble ; bascule recharge les branches', async () => {
    const { store, ctl, calls } = setup((c) => {
      if (c['type'] === 'git.branches') return { branches: [], remotes: [] };
      if (c['type'] === 'git.stashList')
        return { stashes: [{ index: 0, message: 'wip', date: 1 }] };
      if (c['type'] === 'git.checkout') return { status: repo({ branch: 'dev' }) };
      if (c['type'] === 'git.status') return { status: repo({ branch: 'dev' }) };
      return {};
    });
    await ctl.loadBranches('p');
    expect(store.getState().git['p']?.stashes).toHaveLength(1);
    await ctl.checkout('p', 'dev');
    expect(store.getState().git['p']?.info).toBe('Branche dev active.');
    expect(calls.filter((c) => c['type'] === 'git.branches')).toHaveLength(2);
  });

  it('historique : première page, commit choisi, page suivante', async () => {
    const commit = (n: number) => ({
      hash: `${n}`.padStart(40, 'a'),
      short: `${n}`.padStart(7, 'a'),
      parents: [],
      author: 'A',
      email: 'a@x',
      date: 1,
      refs: [],
      subject: `c${n}`,
    });
    const { store, ctl, calls } = setup((c) => {
      if (c['type'] === 'git.log')
        return c['skip'] === 0
          ? { commits: [commit(1), commit(2)], hasMore: true }
          : { commits: [commit(3)], hasMore: false };
      if (c['type'] === 'git.show')
        return {
          commit: {
            ...commit(1),
            message: 'c1',
            files: [],
            diff: { text: '', binary: false, tooLarge: false },
          },
        };
      return {};
    });
    await ctl.loadLog('p');
    let g = store.getState().git['p']!;
    expect(g.log).toHaveLength(2);
    expect(g.selectedCommit).toBe(commit(1).hash);
    expect(g.commitDetail?.message).toBe('c1');
    await ctl.loadLog('p', true);
    g = store.getState().git['p']!;
    expect(g.log.map((c) => c.subject)).toEqual(['c1', 'c2', 'c3']);
    expect(g.logHasMore).toBe(false);
    expect(calls.filter((c) => c['type'] === 'git.show')).toHaveLength(1);
  });

  it('commit amend : option transmise puis remise à zéro', async () => {
    const { store, ctl, calls } = setup((c) => {
      if (c['type'] === 'git.commit') return { status: repo(), commit: 'abc1234' };
      if (c['type'] === 'git.status') return { status: repo() };
      return {};
    });
    store.actions.patchGit('p', { status: repo(), commitMessage: 'corrigé' });
    ctl.setAmend('p', true);
    await ctl.commit('p');
    expect(calls.find((c) => c['type'] === 'git.commit')).toMatchObject({ amend: true });
    expect(store.getState().git['p']?.amend).toBe(false);
  });
});
