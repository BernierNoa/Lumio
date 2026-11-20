import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sanitizeSuggestions } from '../src/adapters/permissions';
import {
  detectGit,
  isInside,
  listProjectFiles,
  normalizeProjectPath,
  pathKey,
  validateMentions,
  validateProjectDir,
} from '../src/projects';

describe('chemins de projet (Windows et POSIX)', () => {
  it('normalise les chemins Windows : séparateurs, « .. », slash final', () => {
    expect(normalizeProjectPath('C:\\Users\\Noa\\Projet\\', 'win32')).toBe(
      'C:\\Users\\Noa\\Projet',
    );
    expect(normalizeProjectPath('c:/a/b/../c', 'win32')).toBe('c:\\a\\c');
    expect(normalizeProjectPath('\\\\serveur\\partage\\dossier', 'win32')).toBe(
      '\\\\serveur\\partage\\dossier',
    );
    expect(normalizeProjectPath('/home/noa/p/', 'linux')).toBe('/home/noa/p');
  });

  it.each([
    ['', 'linux'],
    ['   ', 'win32'],
    ['relatif/dossier', 'linux'],
    ['..\\autre', 'win32'],
    ['C:\\', 'win32'],
    ['c:/', 'win32'],
    ['/', 'linux'],
    ['/tmp/a\0b', 'linux'],
  ] as const)('refuse %j (%s)', (input, platform) => {
    expect(() => normalizeProjectPath(input, platform)).toThrowError(
      expect.objectContaining({ code: 'invalid_path' }),
    );
  });

  it('dédoublonne sans tenir compte de la casse sous Windows seulement', () => {
    expect(pathKey('C:\\Proj', 'win32')).toBe(pathKey('c:\\proj', 'win32'));
    expect(pathKey('/Proj', 'linux')).not.toBe(pathKey('/proj', 'linux'));
  });

  it('isInside : dedans, dehors, préfixe trompeur, remontée', () => {
    expect(isInside('C:\\Proj', 'c:\\proj\\src\\a.ts', 'win32')).toBe(true);
    expect(isInside('C:\\Proj', 'C:\\Proj', 'win32')).toBe(true);
    expect(isInside('C:\\Proj', 'C:\\Proj2\\a.ts', 'win32')).toBe(false);
    expect(isInside('C:\\Proj', 'C:\\Proj\\..\\Autre', 'win32')).toBe(false);
    expect(isInside('C:\\Proj', 'D:\\Proj\\a', 'win32')).toBe(false);
    expect(isInside('/p', '/p/a/b', 'linux')).toBe(true);
    expect(isInside('/p', '/pp/a', 'linux')).toBe(false);
  });
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'lumio-proj-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('validation sur disque', () => {
  it('accepte un dossier, résout les liens, refuse fichier et inexistant', () => {
    expect(validateProjectDir(dir)).toBe(path.resolve(dir));
    const link = path.join(tmpdir(), `lumio-link-${Date.now()}`);
    symlinkSync(dir, link);
    try {
      expect(validateProjectDir(link)).toBe(validateProjectDir(dir));
    } finally {
      rmSync(link);
    }
    writeFileSync(path.join(dir, 'f.txt'), 'x');
    expect(() => validateProjectDir(path.join(dir, 'f.txt'))).toThrowError(
      expect.objectContaining({ code: 'invalid_path' }),
    );
    expect(() => validateProjectDir(path.join(dir, 'absent'))).toThrowError(
      expect.objectContaining({ code: 'invalid_path' }),
    );
    expect(() => validateProjectDir('relatif')).toThrowError(
      expect.objectContaining({ code: 'invalid_path' }),
    );
  });

  it('détecte git et la branche sans lancer git (branche, HEAD détaché, worktree)', () => {
    expect(detectGit(dir)).toEqual({ isGit: false, branch: null });
    mkdirSync(path.join(dir, '.git'));
    writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/feature/chat\n');
    expect(detectGit(dir)).toEqual({ isGit: true, branch: 'feature/chat' });
    writeFileSync(path.join(dir, '.git', 'HEAD'), '0123456789abcdef0123456789abcdef01234567\n');
    expect(detectGit(dir)).toEqual({ isGit: true, branch: '0123456' });

    const wt = mkdtempSync(path.join(tmpdir(), 'lumio-wt-'));
    try {
      const real = path.join(dir, 'gitdata');
      mkdirSync(real);
      writeFileSync(path.join(real, 'HEAD'), 'ref: refs/heads/wt\n');
      writeFileSync(path.join(wt, '.git'), `gitdir: ${real}\n`);
      expect(detectGit(wt)).toEqual({ isGit: true, branch: 'wt' });
    } finally {
      rmSync(wt, { recursive: true, force: true });
    }
  });
});

describe('auto-complétion des fichiers (@)', () => {
  it('ignore les dossiers lourds, filtre, classe et borne', () => {
    for (const f of [
      'src/app.ts',
      'src/util/app-helper.ts',
      'README.md',
      'node_modules/x/app.ts',
      '.git/config',
      'docs/guide.md',
    ]) {
      mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      writeFileSync(path.join(dir, f), '');
    }
    const all = listProjectFiles(dir, '', 50).files;
    expect(all).toEqual(expect.arrayContaining(['README.md', 'src/app.ts', 'docs/guide.md']));
    expect(all.some((f) => f.startsWith('node_modules') || f.startsWith('.git'))).toBe(false);

    const q = listProjectFiles(dir, 'app', 50).files;
    expect(q[0]).toBe('src/app.ts'); // nom de fichier qui commence par la requête, chemin le plus court
    expect(q).toContain('src/util/app-helper.ts');
    expect(listProjectFiles(dir, 'GUIDE', 5).files).toEqual(['docs/guide.md']); // insensible à la casse
    const limited = listProjectFiles(dir, '', 2);
    expect(limited.files).toHaveLength(2);
    expect(limited.truncated).toBe(true);
  });
});

describe('mentions et pièces jointes (@) : jamais hors du projet', () => {
  beforeEach(() => {
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src', 'a.ts'), 'x');
  });
  const bad = { code: 'invalid_attachment' };

  it('accepte les fichiers du projet', () => {
    expect(() => validateMentions('lis @src/a.ts', ['src/a.ts'], dir)).not.toThrow();
    expect(() => validateMentions('bonjour @quelquun, mail a@b.fr', [], dir)).not.toThrow(); // pas des chemins
    expect(() => validateMentions('@src/futur.ts', [], dir)).not.toThrow(); // dedans mais inexistant : inoffensif
  });

  it('refuse la remontée, les chemins absolus et les pièces jointes inexistantes', () => {
    expect(() => validateMentions('lis @../secret.txt', [], dir)).toThrowError(
      expect.objectContaining(bad),
    );
    expect(() => validateMentions('lis @src/../../etc/passwd', [], dir)).toThrowError(
      expect.objectContaining(bad),
    );
    expect(() => validateMentions('lis @/etc/passwd', [], dir)).toThrowError(
      expect.objectContaining(bad),
    );
    expect(() => validateMentions('ok', ['../x'], dir)).toThrowError(expect.objectContaining(bad));
    expect(() => validateMentions('ok', ['src/absent.ts'], dir)).toThrowError(
      expect.objectContaining(bad),
    );
    expect(() => validateMentions('ok', ['src'], dir)).toThrowError(expect.objectContaining(bad)); // un dossier n'est pas un fichier
  });

  it('refuse un lien symbolique qui sort du projet', () => {
    const outside = mkdtempSync(path.join(tmpdir(), 'lumio-out-'));
    try {
      writeFileSync(path.join(outside, 'secret.txt'), 's');
      symlinkSync(path.join(outside, 'secret.txt'), path.join(dir, 'lien.txt'));
      expect(() => validateMentions('lis @lien.txt', [], dir)).not.toThrow(); // token sans « / » : pas un chemin
      expect(() => validateMentions('x', ['lien.txt'], dir)).toThrowError(
        expect.objectContaining(bad),
      );
      expect(() => validateMentions('lis @./lien.txt', [], dir)).toThrowError(
        expect.objectContaining(bad),
      );
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('« toujours autoriser » : limité à la session et à l’outil', () => {
  const rule = (toolName: string, ruleContent?: string) => ({
    toolName,
    ...(ruleContent ? { ruleContent } : {}),
  });

  it('force la destination `session`, même si le SDK suggérait un réglage persistant', () => {
    const out = sanitizeSuggestions('Write', [
      { type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [rule('Write')] },
    ]);
    expect(out).toEqual([
      { type: 'addRules', behavior: 'allow', destination: 'session', rules: [rule('Write')] },
    ]);
  });

  it('ne garde que les règles de CET outil et conserve la règle étroite du SDK', () => {
    const out = sanitizeSuggestions('Bash', [
      {
        type: 'addRules',
        behavior: 'allow',
        destination: 'userSettings',
        rules: [rule('Bash', 'npm test:*'), rule('Read'), rule('WebFetch')],
      },
    ]);
    expect(out).toEqual([
      {
        type: 'addRules',
        behavior: 'allow',
        destination: 'session',
        rules: [rule('Bash', 'npm test:*')],
      },
    ]);
  });

  it('écarte les suggestions qui ne sont pas de simples autorisations (mode, dossiers, refus)', () => {
    const out = sanitizeSuggestions('Edit', [
      { type: 'setMode', mode: 'bypassPermissions', destination: 'session' },
      { type: 'addDirectories', directories: ['/'], destination: 'userSettings' },
      { type: 'addRules', behavior: 'deny', destination: 'session', rules: [rule('Edit')] },
      {
        type: 'addRules',
        behavior: 'allow',
        destination: 'projectSettings',
        rules: [rule('Bash')],
      },
      'n’importe quoi',
      null,
    ]);
    // aucune règle exploitable : repli sur la règle de l'outil seul, en session
    expect(out).toEqual([
      { type: 'addRules', behavior: 'allow', destination: 'session', rules: [rule('Edit')] },
    ]);
  });

  it('sans suggestion : règle de l’outil demandé uniquement, jamais « * »', () => {
    expect(sanitizeSuggestions('Write', [])).toEqual([
      { type: 'addRules', behavior: 'allow', destination: 'session', rules: [rule('Write')] },
    ]);
  });
});
