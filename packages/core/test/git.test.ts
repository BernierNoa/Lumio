import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ProjectGit,
  looksBinary,
  normalizeRelPath,
  parseNumstat,
  parseStatusV2,
  resolveInProject,
  syntheticNewFileDiff,
} from '../src/git';

let root: string;
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
const write = (rel: string, content: string | Buffer) => {
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
};

function initRepo(identity = true) {
  git('init', '-q');
  git('config', 'commit.gpgsign', 'false');
  if (identity) {
    git('config', 'user.name', 'Tester');
    git('config', 'user.email', 'tester@example.com');
  } else {
    git('config', 'user.useConfigOnly', 'true'); // refuse toute identité devinée
  }
}

const savedHome = { HOME: process.env['HOME'], XDG: process.env['XDG_CONFIG_HOME'] };
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'lumio-git-'));
  // Pas de config Git globale de la machine : les tests ne dépendent pas de l'identité du développeur.
  process.env['HOME'] = root + '-home';
  process.env['XDG_CONFIG_HOME'] = root + '-xdg';
  process.env['GIT_CONFIG_NOSYSTEM'] = '1';
});
afterEach(() => {
  process.env['HOME'] = savedHome.HOME;
  if (savedHome.XDG === undefined) delete process.env['XDG_CONFIG_HOME'];
  else process.env['XDG_CONFIG_HOME'] = savedHome.XDG;
  rmSync(root, { recursive: true, force: true });
});

describe('validation des chemins', () => {
  it.each([
    ['/etc/passwd', 'linux'],
    ['C:\\Windows\\win.ini', 'win32'],
    ['\\\\srv\\share\\x', 'win32'],
    ['../secret', 'linux'],
    ['a/../../secret', 'linux'],
    ['a\\..\\..\\secret', 'win32'],
    ['.git/config', 'linux'],
    ['sub/.GIT/hooks/pre-commit', 'win32'],
    ['bad\0name', 'linux'],
    ['', 'linux'],
    ['.', 'linux'],
  ] as const)('refuse %j (%s)', (input, platform) => {
    expect(() => normalizeRelPath(input, platform)).toThrowError(/invalide|refus|vide/i);
  });

  it('normalise les chemins relatifs valides', () => {
    expect(normalizeRelPath('src//a.ts')).toBe('src/a.ts');
    expect(normalizeRelPath('./src/a.ts')).toBe('src/a.ts');
    expect(normalizeRelPath('src\\a.ts', 'win32')).toBe('src/a.ts');
  });

  it('refuse un lien symbolique qui sort du projet', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'lumio-out-'));
    try {
      writeFileSync(path.join(outside, 'secret.txt'), 's');
      symlinkSync(outside, path.join(root, 'escape'));
      expect(() => resolveInProject(root, 'escape/secret.txt')).toThrowError(/extérieur|hors/i);
      expect(() => resolveInProject(root, 'escape')).toThrowError(/extérieur|hors/i);
      expect(resolveInProject(root, 'nouveau/fichier.txt')).toBe('nouveau/fichier.txt');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('parsing', () => {
  it('statut v2 : branche, modifiés, renommés, non suivis, conflits', () => {
    const out = [
      '# branch.oid abcdef1234567890',
      '# branch.head main',
      '1 .M N... 100644 100644 100644 aaa bbb src/a b.ts',
      '1 A. N... 000000 100644 100644 000 bbb new.ts',
      '2 R. N... 100644 100644 100644 aaa bbb R100 renamed.ts',
      'old.ts',
      'u UU N... 100644 100644 100644 100644 a b c conflict.ts',
      '? untracked.txt',
      '',
    ].join('\0');
    const r = parseStatusV2(out);
    expect(r.branch).toBe('main');
    expect(r.detached).toBe(false);
    expect(r.entries).toEqual([
      { path: 'src/a b.ts', status: 'modified', staged: false, unstaged: true },
      { path: 'new.ts', status: 'added', staged: true, unstaged: false },
      { path: 'renamed.ts', oldPath: 'old.ts', status: 'renamed', staged: true, unstaged: false },
      { path: 'conflict.ts', status: 'conflicted', staged: false, unstaged: true },
      { path: 'untracked.txt', status: 'untracked', staged: false, unstaged: true },
    ]);
  });

  it('statut v2 : HEAD détaché', () => {
    const r = parseStatusV2('# branch.oid 1234567890abcdef\0# branch.head (detached)\0');
    expect(r).toMatchObject({ detached: true, branch: '1234567' });
  });

  it('numstat : binaire et renommage', () => {
    const m = parseNumstat('3\t1\ta.ts\0-\t-\timg.png\0');
    expect(m.get('a.ts')).toEqual({ additions: 3, deletions: 1, binary: false });
    expect(m.get('img.png')?.binary).toBe(true);
    const r = parseNumstat('2\t0\t\0old.ts\0new.ts\0');
    expect(r.get('new.ts')?.additions).toBe(2);
  });

  it('diff synthétique : fichier neuf, sans fin de ligne, vide, binaire', () => {
    expect(syntheticNewFileDiff('a.txt', Buffer.from('x\ny\n'))).toContain(
      '@@ -0,0 +1,2 @@\n+x\n+y\n',
    );
    expect(syntheticNewFileDiff('a.txt', Buffer.from('x'))).toContain(
      '\\ No newline at end of file',
    );
    expect(syntheticNewFileDiff('e.txt', Buffer.alloc(0))).not.toContain('@@');
    expect(looksBinary(Buffer.from([1, 0, 2]))).toBe(true);
    expect(looksBinary(Buffer.from('texte'))).toBe(false);
  });
});

describe('ProjectGit (dépôt temporaire)', () => {
  it('non-dépôt : état clair, rien d’automatique, init sur demande', async () => {
    const g = new ProjectGit(root);
    expect((await g.status()).state).toBe('not_repo');
    await expect(g.diff()).rejects.toMatchObject({ code: 'not_a_git_repo' });
    await expect(g.stage(['a.txt'])).rejects.toMatchObject({ code: 'not_a_git_repo' });
    const s = await g.init();
    expect(s.state).toBe('repo');
    await expect(g.init()).rejects.toMatchObject({ code: 'git_error' });
  });

  it('sous-dossier d’un dépôt : état nested, opérations refusées', async () => {
    initRepo();
    const sub = path.join(root, 'sub');
    mkdirSync(sub);
    const g = new ProjectGit(sub);
    expect((await g.status()).state).toBe('nested');
    await expect(g.commit('x')).rejects.toMatchObject({ code: 'git_error' });
    await expect(g.init()).rejects.toMatchObject({ code: 'git_error' });
  });

  it('statut, diff, stage, unstage, commit — dépôt sans commit puis avec', async () => {
    initRepo();
    const g = new ProjectGit(root);
    write('a.txt', 'un\ndeux\n');
    let s = await g.status();
    expect(s.files).toEqual([
      expect.objectContaining({ path: 'a.txt', status: 'untracked', staged: false, additions: 2 }),
    ]);
    expect((await g.diff('a.txt')).text).toContain('+deux');

    s = await g.stage(['a.txt']);
    expect(s.files[0]).toMatchObject({ status: 'added', staged: true, additions: 2 });
    s = await g.unstage(['a.txt']); // dépôt sans commit : rm --cached
    expect(s.files[0]).toMatchObject({ status: 'untracked', staged: false });
    await g.stage(['a.txt']);
    const { commit, status } = await g.commit('feat: premier');
    expect(commit).toMatch(/^[0-9a-f]{7,}$/);
    expect(status.files).toEqual([]);
    expect(git('log', '--format=%s').trim()).toBe('feat: premier');

    // modification suivie : indexée + non indexée
    write('a.txt', 'un\ndeux\ntrois\n');
    write('b.txt', 'nouveau\n');
    s = await g.status();
    expect(s.files.map((f) => [f.path, f.status])).toEqual([
      ['a.txt', 'modified'],
      ['b.txt', 'untracked'],
    ]);
    const d = await g.diff('a.txt');
    expect(d).toMatchObject({ binary: false, tooLarge: false });
    expect(d.text).toContain('+trois');
    await g.stage(['a.txt']);
    s = await g.unstage(['a.txt']);
    expect(s.files.find((f) => f.path === 'a.txt')).toMatchObject({
      staged: false,
      unstaged: true,
    });
    expect(git('diff', '--stat').includes('a.txt')).toBe(true); // l'arbre de travail est intact
  });

  it('commit : identité de l’utilisateur, aucun trailer ni mention de Claude', async () => {
    initRepo();
    const g = new ProjectGit(root);
    write('a.txt', 'x\n');
    await g.stage(['a.txt']);
    await g.commit('  fix: corrige  ');
    const body = git('log', '-1', '--format=%an <%ae>%n%B');
    expect(body).toContain('Tester <tester@example.com>');
    expect(body).toContain('fix: corrige');
    expect(body).not.toMatch(/co-authored-by|claude|generated/i);
  });

  it('commit : validations et erreurs Git claires', async () => {
    initRepo(false);
    const g = new ProjectGit(root);
    write('a.txt', 'x\n');
    await expect(g.commit('   ')).rejects.toThrowError(/vide/);
    await expect(g.commit('msg')).rejects.toThrowError(/Aucun fichier indexé/);
    await g.stage(['a.txt']);
    await expect(g.commit('msg')).rejects.toThrowError(/Identité Git manquante/);
    expect(git('status', '--porcelain')).toContain('A  a.txt'); // rien n'a été perdu
  });

  it('refuse les chemins hors projet pour stage/unstage/diff', async () => {
    initRepo();
    const g = new ProjectGit(root);
    for (const bad of ['../x', '/etc/passwd', '.git/config']) {
      await expect(g.stage([bad])).rejects.toMatchObject({ code: 'invalid_path' });
      await expect(g.unstage([bad])).rejects.toMatchObject({ code: 'invalid_path' });
      await expect(g.diff(bad)).rejects.toMatchObject({ code: 'invalid_path' });
    }
  });

  it('binaire et gros diff : pas de texte envoyé', async () => {
    initRepo();
    const g = new ProjectGit(root);
    write('base.txt', 'x\n');
    write('img.bin', Buffer.from([0, 1, 2, 3, 0]));
    await g.stage(['base.txt']);
    await g.commit('base');
    expect(await g.diff('img.bin')).toMatchObject({ binary: true, text: '' });
    write('big.txt', 'ligne\n'.repeat(100_000));
    expect(await g.diff('big.txt')).toMatchObject({ tooLarge: true, text: '' });
    await g.stage(['big.txt']);
    expect(await g.diff('big.txt')).toMatchObject({ tooLarge: true, text: '' });
    const s = await g.status();
    expect(s.files.find((f) => f.path === 'img.bin')?.binary).toBe(true);
  });

  it('fichier supprimé et renommé', async () => {
    initRepo();
    const g = new ProjectGit(root);
    write('old.txt', 'a\nb\nc\nd\ne\n');
    write('gone.txt', 'bye\n');
    await g.stage(['old.txt', 'gone.txt']);
    await g.commit('base');
    rmSync(path.join(root, 'gone.txt'));
    git('mv', 'old.txt', 'new.txt');
    const s = await g.status();
    expect(s.files.find((f) => f.path === 'gone.txt')).toMatchObject({ status: 'deleted' });
    expect(s.files.find((f) => f.path === 'new.txt')).toMatchObject({
      status: 'renamed',
      oldPath: 'old.txt',
    });
    expect((await g.diff('gone.txt')).text).toContain('-bye');
    await g.stage(['gone.txt']); // suppression indexable
    expect((await g.status()).files.find((f) => f.path === 'gone.txt')?.staged).toBe(true);
  });

  it('un fichier non suivi qui est un lien symbolique n’est jamais lu à travers', async () => {
    initRepo();
    const outside = mkdtempSync(path.join(tmpdir(), 'lumio-out-'));
    try {
      writeFileSync(path.join(outside, 'secret.txt'), 'TOP-SECRET\n');
      symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
      const g = new ProjectGit(root);
      const d = await g.diff('link.txt').catch((e: unknown) => e);
      const text = d instanceof Error ? d.message : (d as { text: string }).text;
      expect(text).not.toContain('TOP-SECRET');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('aucune commande destructive globale (reset, clean, --hard, --force brut)', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/git.ts', import.meta.url), 'utf8');
    for (const forbidden of ['--hard', "'clean'", "'checkout'", "'--force'", "'-f'"]) {
      expect(src).not.toContain(forbidden);
    }
    expect(src).not.toMatch(/'reset'/);
    // Le seul envoi forcé possible est `--force-with-lease` (refusé si le distant a bougé), après confirmation.
    expect(src.match(/--force(?!-with-lease)/g)).toBeNull();
    expect(src).toContain("'--force-with-lease'");
    // `restore` : désindexer, ou abandonner des fichiers NOMMÉS (jamais tout le dépôt).
    expect(src).toContain("'restore', '--staged', '--'");
    expect(src).toContain("'restore', '--source=HEAD', '--staged', '--worktree', '--', ...restore");
  });
});
