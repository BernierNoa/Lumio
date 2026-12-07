import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ProjectGit,
  gitErrorHint,
  parseBranches,
  parseLog,
  parseNameStatus,
  parseRemotes,
  parseStashList,
  parseStatusV2,
  parseTrack,
  redactRemoteUrl,
  validateBranchName,
} from '../src/git';

let base: string;
let root: string;
const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
const git = (...args: string[]) => run(root, ...args);
const write = (rel: string, content: string) => {
  const abs = path.join(root, rel);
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

function commitFile(rel: string, content: string, msg: string) {
  write(rel, content);
  git('add', '--', rel);
  git('commit', '-q', '-m', msg);
}

const saved = { HOME: process.env['HOME'], XDG: process.env['XDG_CONFIG_HOME'] };
beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'lumio-git2-'));
  root = path.join(base, 'work');
  mkdirSync(root);
  process.env['HOME'] = path.join(base, 'home');
  process.env['XDG_CONFIG_HOME'] = path.join(base, 'xdg');
  process.env['GIT_CONFIG_NOSYSTEM'] = '1';
});
afterEach(() => {
  process.env['HOME'] = saved.HOME;
  if (saved.XDG === undefined) delete process.env['XDG_CONFIG_HOME'];
  else process.env['XDG_CONFIG_HOME'] = saved.XDG;
  rmSync(base, { recursive: true, force: true });
});

describe('parsing (fonctions pures)', () => {
  it('statut v2 : branche suivie, avance et retard', () => {
    const out = [
      '# branch.oid abc',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -3',
      '',
    ].join('\0');
    expect(parseStatusV2(out)).toMatchObject({
      branch: 'main',
      upstream: 'origin/main',
      ahead: 2,
      behind: 3,
    });
  });

  it('noms de branche : refuse options, séquences et caractères spéciaux', () => {
    for (const bad of [
      '-f',
      '--exec=x',
      'a..b',
      'a b',
      'a~1',
      'x^',
      'a:b',
      'x@{1}',
      '@',
      '/a',
      'a/',
      'a//b',
      'a.lock',
      '.hidden',
      'a/.b',
      'x\\y',
      'a*',
      '',
    ]) {
      expect(() => validateBranchName(bad), bad).toThrow(/invalide/);
    }
    expect(validateBranchName('feat/git-complet')).toBe('feat/git-complet');
    expect(validateBranchName(' origin/main ')).toBe('origin/main');
  });

  it('suivi, branches, distants, journal, remises, name-status', () => {
    expect(parseTrack('ahead 2, behind 1')).toEqual({ ahead: 2, behind: 1, gone: false });
    expect(parseTrack('gone')).toEqual({ ahead: 0, behind: 0, gone: true });
    const line = (...f: string[]) => f.join('\0');
    const branches = parseBranches(
      [
        line(
          'refs/heads/main',
          'main',
          'abc1234',
          'origin/main',
          'ahead 1',
          '1700000000',
          '*',
          'Sujet',
        ),
        line('refs/remotes/origin/HEAD', 'origin', 'abc1234', '', '', '1700000000', ' ', 'x'),
        line('refs/remotes/origin/main', 'origin/main', 'abc1234', '', '', '1700000000', ' ', 'y'),
      ].join('\n'),
    );
    expect(branches).toHaveLength(2);
    expect(branches[0]).toMatchObject({ name: 'main', current: true, ahead: 1, remote: false });
    expect(branches[1]).toMatchObject({ name: 'origin/main', remote: true, current: false });
    expect(redactRemoteUrl('https://user:ghp_secret@github.com/a/b.git')).toBe(
      'https://***@github.com/a/b.git',
    );
    expect(redactRemoteUrl('git@github.com:a/b.git')).toBe('git@github.com:a/b.git');
    expect(
      parseRemotes(
        'origin\thttps://tok@h/x (fetch)\norigin\thttps://tok@h/x (push)\nup\tgit@h:y (fetch)\n',
      ),
    ).toEqual([
      { name: 'origin', url: 'https://***@h/x' },
      { name: 'up', url: 'git@h:y' },
    ]);
    const log = parseLog(
      `${'a'.repeat(40)}\0aaaaaaa\0${'b'.repeat(40)}\0Ann\0a@x\0 1700000000\0HEAD -> main, tag: v1\0Premier\x1e\n`,
    );
    expect(log[0]).toMatchObject({
      short: 'aaaaaaa',
      parents: ['b'.repeat(40)],
      refs: ['HEAD -> main', 'tag: v1'],
      subject: 'Premier',
      date: 1_700_000_000_000,
    });
    expect(parseStashList('stash@{0}\x001700000000\x00On main: wip\n')).toEqual([
      { index: 0, date: 1_700_000_000_000, message: 'On main: wip' },
    ]);
    expect(parseNameStatus('M\0a.ts\0R100\0old.ts\0new.ts\0A\0b.ts\0D\0c.ts\0')).toEqual([
      { path: 'a.ts', status: 'modified' },
      { path: 'new.ts', oldPath: 'old.ts', status: 'renamed' },
      { path: 'b.ts', status: 'added' },
      { path: 'c.ts', status: 'deleted' },
    ]);
  });

  it('explique les erreurs Git courantes en français', () => {
    expect(gitErrorHint('fatal: could not read Username for https://github.com')).toMatch(
      /Authentification/,
    );
    expect(gitErrorHint(' ! [rejected] main -> main (fetch first)')).toMatch(/Tire/);
    expect(gitErrorHint('error: Your local changes would be overwritten by checkout')).toMatch(
      /remise/,
    );
    expect(gitErrorHint('rien de connu')).toBeNull();
  });
});

describe('ProjectGit : branches, historique, remises, distant', { timeout: 30_000 }, () => {
  it('branches : créer, basculer, fusionner, supprimer', async () => {
    initRepo(root);
    commitFile('a.txt', 'a\n', 'premier');
    const pg = new ProjectGit(root);

    let st = await pg.createBranch('feat/x', undefined, true);
    expect(st.branch).toBe('feat/x');
    commitFile('b.txt', 'b\n', 'ajout b');
    await expect(pg.createBranch('feat/x', undefined, true)).rejects.toThrow(/existe déjà/);
    await expect(pg.createBranch('-D', undefined, false)).rejects.toThrow(/invalide/);

    st = await pg.checkout('main');
    expect(st.branch).toBe('main');
    const { branches } = await pg.branches();
    expect(branches.map((b) => b.name).sort()).toEqual(['feat/x', 'main']);
    expect(branches.find((b) => b.current)?.name).toBe('main');

    // Non fusionnée : refus de -d, puis fusion, puis suppression possible.
    await expect(pg.deleteBranch('feat/x', false)).rejects.toThrow(/fusionnée/);
    const merged = await pg.merge('feat/x');
    expect(merged.status.operation).toBeNull();
    expect(existsSync(path.join(root, 'b.txt'))).toBe(true);
    await expect(pg.deleteBranch('main', false)).rejects.toThrow(/courante/);
    await pg.deleteBranch('feat/x', false);
    expect((await pg.branches()).branches.map((b) => b.name)).toEqual(['main']);
    await expect(pg.checkout('nexiste-pas')).rejects.toThrow(/introuvable/);
  });

  it('fusion en conflit : opération en cours, puis abandon ou résolution', async () => {
    initRepo(root);
    commitFile('f.txt', 'base\n', 'base');
    git('switch', '-q', '-c', 'autre');
    commitFile('f.txt', 'autre\n', 'autre');
    git('switch', '-q', 'main');
    commitFile('f.txt', 'main\n', 'main');
    const pg = new ProjectGit(root);

    const r = await pg.merge('autre');
    expect(r.status.operation).toBe('merge');
    expect(r.status.files.find((f) => f.path === 'f.txt')?.status).toBe('conflicted');
    await expect(pg.continueOperation()).rejects.toThrow(/conflit/);
    let st = await pg.abortOperation();
    expect(st.operation).toBeNull();
    expect(readFileSync(path.join(root, 'f.txt'), 'utf8')).toBe('main\n');

    await pg.merge('autre');
    write('f.txt', 'résolu\n');
    await pg.stage(['f.txt']);
    st = await pg.continueOperation();
    expect(st.operation).toBeNull();
    expect(git('log', '-1', '--format=%P').trim().split(' ')).toHaveLength(2);
  });

  it('historique paginé et détail d’un commit (fichiers + diff)', async () => {
    initRepo(root);
    const pg = new ProjectGit(root);
    expect(await pg.log(undefined, 10, 0)).toEqual({ commits: [], hasMore: false });
    commitFile('a.txt', 'un\n', 'c1');
    commitFile('a.txt', 'un\ndeux\n', 'c2');
    git('mv', 'a.txt', 'b.txt');
    git('commit', '-q', '-m', 'c3 renomme\n\nCorps du message');

    const page1 = await pg.log(undefined, 2, 0);
    expect(page1.commits.map((c) => c.subject)).toEqual(['c3 renomme', 'c2']);
    expect(page1.hasMore).toBe(true);
    expect(page1.commits[0]?.refs[0]).toMatch(/HEAD -> main/);
    const page2 = await pg.log('main', 2, 2);
    expect(page2.commits.map((c) => c.subject)).toEqual(['c1']);
    expect(page2.hasMore).toBe(false);

    const c2 = await pg.show(page1.commits[1]!.short);
    expect(c2.files).toEqual([
      { path: 'a.txt', status: 'modified', additions: 1, deletions: 0, binary: false },
    ]);
    expect(c2.diff.text).toContain('+deux');
    const c3 = await pg.show(page1.commits[0]!.hash);
    expect(c3.message).toBe('c3 renomme\n\nCorps du message');
    expect(c3.files[0]).toMatchObject({ path: 'b.txt', oldPath: 'a.txt', status: 'renamed' });
    const c1 = await pg.show(page2.commits[0]!.hash);
    expect(c1.files[0]).toMatchObject({ path: 'a.txt', status: 'added' });
    await expect(pg.show('zzzz')).rejects.toThrow(/invalide/);
    await expect(pg.show('deadbeef')).rejects.toThrow();
  });

  it('abandonner des modifications : suivi restauré, nouveau fichier supprimé, rien d’autre', async () => {
    initRepo(root);
    commitFile('a.txt', 'origine\n', 'c1');
    commitFile('garde.txt', 'garde\n', 'c2');
    write('a.txt', 'modifié\n');
    write('garde.txt', 'modifié aussi\n');
    write('neuf.txt', 'neuf\n');
    write('indexe.txt', 'indexé\n');
    git('add', 'indexe.txt');
    const pg = new ProjectGit(root);

    const st = await pg.discard(['a.txt', 'neuf.txt', 'indexe.txt']);
    expect(readFileSync(path.join(root, 'a.txt'), 'utf8')).toBe('origine\n');
    expect(existsSync(path.join(root, 'neuf.txt'))).toBe(false);
    expect(existsSync(path.join(root, 'indexe.txt'))).toBe(false);
    expect(st.files.map((f) => f.path)).toEqual(['garde.txt']);
    await expect(pg.discard(['../dehors.txt'])).rejects.toThrow();
  });

  it('commit --amend', async () => {
    initRepo(root);
    commitFile('a.txt', 'a\n', 'message faux');
    const pg = new ProjectGit(root);
    const r = await pg.commit('message corrigé', { amend: true });
    expect(r.commit).toMatch(/^[0-9a-f]+$/);
    expect(git('log', '--format=%s').trim()).toBe('message corrigé');
  });

  it('remises : remiser (avec non suivis), lister, appliquer, restaurer, supprimer', async () => {
    initRepo(root);
    commitFile('a.txt', 'a\n', 'c1');
    const pg = new ProjectGit(root);
    await expect(pg.stash(undefined, true)).rejects.toThrow(/Aucune modification/);
    write('a.txt', 'a2\n');
    write('n.txt', 'n\n');
    let st = await pg.stash('mon\ntravail', true);
    expect(st.files).toEqual([]);
    let list = await pg.stashList();
    expect(list).toHaveLength(1);
    expect(list[0]?.message).toContain('mon travail');

    st = await pg.stashApply(0, false);
    expect(st.files.map((f) => f.path).sort()).toEqual(['a.txt', 'n.txt']);
    expect(await pg.stashList()).toHaveLength(1);
    await pg.discard(['a.txt', 'n.txt']);
    st = await pg.stashApply(0, true);
    expect(st.files).toHaveLength(2);
    expect(await pg.stashList()).toHaveLength(0);

    await pg.stash(undefined, true);
    list = await pg.stashDrop(0);
    expect(list).toEqual([]);
  });

  it('distant : push crée la branche suivie, fetch, pull ff-only, refus et indices', async () => {
    const remote = path.join(base, 'remote.git');
    run(base, 'init', '-q', '--bare', '-b', 'main', remote);
    initRepo(root);
    commitFile('a.txt', 'a\n', 'c1');
    const pg = new ProjectGit(root);
    await expect(pg.push(false)).rejects.toThrow(/Aucun dépôt distant/);
    await expect(pg.pull('ff-only')).rejects.toThrow(/ne suit aucune/);
    git('remote', 'add', 'origin', remote);

    let r = await pg.push(false);
    expect(r.status.upstream).toBe('origin/main');
    expect(r.status.ahead).toBe(0);
    commitFile('b.txt', 'b\n', 'c2');
    expect((await pg.status()).ahead).toBe(1);
    r = await pg.push(false);
    expect(r.status.ahead).toBe(0);

    // Un second clone pousse un commit : fetch voit le retard, pull ff-only le rattrape.
    const other = path.join(base, 'other');
    run(base, 'clone', '-q', remote, other);
    run(other, 'config', 'core.autocrlf', 'false');
    run(other, 'config', 'commit.gpgsign', 'false');
    run(other, 'config', 'user.name', 'Autre');
    run(other, 'config', 'user.email', 'autre@example.com');
    writeFileSync(path.join(other, 'c.txt'), 'c\n');
    run(other, 'add', 'c.txt');
    run(other, 'commit', '-q', '-m', 'c3');
    run(other, 'push', '-q');

    r = await pg.fetch();
    expect(r.status.behind).toBe(1);
    r = await pg.pull('ff-only');
    expect(r.status.behind).toBe(0);
    expect(existsSync(path.join(root, 'c.txt'))).toBe(true);

    // Branche distante → branche locale qui la suit.
    run(other, 'switch', '-q', '-c', 'feat/r');
    run(other, 'push', '-q', '-u', 'origin', 'feat/r');
    await pg.fetch();
    const st = await pg.checkout('origin/feat/r');
    expect(st.branch).toBe('feat/r');
    expect(st.upstream).toBe('origin/feat/r');
    const { remotes } = await pg.branches();
    expect(remotes).toEqual([{ name: 'origin', url: remote }]);
  });
});
