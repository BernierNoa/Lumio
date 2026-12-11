import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorktreeGit } from '../src/git-worktree';

let base: string;
let root: string;
const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
const git = (...args: string[]) => run(root, ...args);
const write = (rel: string, content: string, dir = root) => {
  const abs = path.join(dir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
};

function initRepo(dir: string) {
  run(dir, 'init', '-q', '-b', 'main');
  run(dir, 'config', 'core.autocrlf', 'false');
  run(dir, 'config', 'commit.gpgsign', 'false');
  run(dir, 'config', 'user.name', 'Tester');
  run(dir, 'config', 'user.email', 'tester@example.com');
}

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'lumio-wt-cp-'));
  root = path.join(base, 'repo');
  mkdirSync(root);
  initRepo(root);
  write('README.md', '# Hello\n');
  write('keep.txt', 'v1\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
});

afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('ProjectGit worktrees & mergeWorktreeBranches', () => {
  it('crée deux worktrees, auto-commite les modifs non commitées, fusionne sur main et nettoie', async () => {
    const pg = new WorktreeGit(root);
    const wt1 = path.join(base, 'wt1');
    const wt2 = path.join(base, 'wt2');
    const r1 = await pg.createWorktree(wt1, 'lumio/agent-1');
    const r2 = await pg.createWorktree(wt2, 'lumio/agent-2');

    expect(r1.baseBranch).toBe('main');
    expect(r2.baseBranch).toBe('main');
    expect(existsSync(wt1)).toBe(true);
    expect(existsSync(wt2)).toBe(true);

    // Agent 1 commite son fichier
    write('feat1.txt', 'from agent 1\n', wt1);
    run(wt1, 'add', 'feat1.txt');
    run(wt1, 'commit', '-q', '-m', 'feat1');

    // Agent 2 laisse son fichier non commité
    write('feat2.txt', 'from agent 2\n', wt2);

    const info1 = await pg.worktreeBranchInfo(wt1, 'lumio/agent-1', 'main');
    const info2 = await pg.worktreeBranchInfo(wt2, 'lumio/agent-2', 'main');
    expect(info1).toEqual({ aheadCount: 1, dirtyCount: 0 });
    expect(info2).toEqual({ aheadCount: 0, dirtyCount: 1 });

    const res = await pg.mergeWorktreeBranches(
      [
        { sessionId: 's1', sessionTitle: 'Agent 1', branch: 'lumio/agent-1', worktreePath: wt1 },
        { sessionId: 's2', sessionTitle: 'Agent 2', branch: 'lumio/agent-2', worktreePath: wt2 },
      ],
      'main',
      true,
    );

    expect(res.conflicts).toHaveLength(0);
    expect(res.merged).toHaveLength(2);
    expect(readFileSync(path.join(root, 'feat1.txt'), 'utf8')).toBe('from agent 1\n');
    expect(readFileSync(path.join(root, 'feat2.txt'), 'utf8')).toBe('from agent 2\n');
    expect(existsSync(wt1)).toBe(false);
    expect(existsSync(wt2)).toBe(false);
    const branches = git('branch');
    expect(branches).not.toContain('lumio/agent-1');
    expect(branches).not.toContain('lumio/agent-2');
  });

  it('gère un conflit sans corrompre main et conserve le worktree en conflit', async () => {
    const pg = new WorktreeGit(root);
    const wt1 = path.join(base, 'wt1');
    const wt2 = path.join(base, 'wt2');
    await pg.createWorktree(wt1, 'lumio/c1');
    await pg.createWorktree(wt2, 'lumio/c2');

    write('keep.txt', 'agent 1\n', wt1);
    run(wt1, 'commit', '-am', 'c1');

    write('keep.txt', 'agent 2\n', wt2);
    run(wt2, 'commit', '-am', 'c2');

    const res = await pg.mergeWorktreeBranches(
      [
        { sessionId: 's1', sessionTitle: 'C1', branch: 'lumio/c1', worktreePath: wt1 },
        { sessionId: 's2', sessionTitle: 'C2', branch: 'lumio/c2', worktreePath: wt2 },
      ],
      'main',
      true,
    );

    expect(res.merged).toHaveLength(1);
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0]?.branch).toBe('lumio/c2');
    // main reste propre et contient la modif de c1
    expect(readFileSync(path.join(root, 'keep.txt'), 'utf8')).toBe('agent 1\n');
    expect(git('status', '--porcelain')).toBe('');
    // wt2 est conservé pour résolution
    expect(existsSync(wt2)).toBe(true);
  });
});

describe('ProjectGit snapshots / rewind', () => {
  it('capture et restaure fichiers modifiés, supprimés et non suivis', async () => {
    const pg = new WorktreeGit(root);
    // État initial avec un fichier non suivi existant avant le tour
    write('pre-untracked.txt', 'before\n');

    const snap = await pg.createSnapshot('avant tour');
    expect(snap).toBeTruthy();

    // Modifications pendant le tour
    write('keep.txt', 'modified by agent\n');
    rmSync(path.join(root, 'README.md'));
    write('added-by-agent.txt', 'new file\n');
    write('pre-untracked.txt', 'changed\n');

    await pg.restoreSnapshot(snap!);

    expect(readFileSync(path.join(root, 'keep.txt'), 'utf8')).toBe('v1\n');
    expect(readFileSync(path.join(root, 'README.md'), 'utf8')).toBe('# Hello\n');
    expect(readFileSync(path.join(root, 'pre-untracked.txt'), 'utf8')).toBe('before\n');
    expect(existsSync(path.join(root, 'added-by-agent.txt'))).toBe(false);
  });
});
