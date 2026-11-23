import { ProtocolError, type GitDiff, type GitFile, type GitStatus } from '@lumio/protocol';
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { simpleGit, type SimpleGit } from 'simple-git';
import { isInside, pathKey } from './projects';

/** Limites : le renderer ne doit jamais recevoir de quoi geler l'interface. */
export const MAX_DIFF_BYTES = 512 * 1024;
export const MAX_DIFF_LINES = 20_000;
export const MAX_FILES = 2000;
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

type Platform = NodeJS.Platform;

/**
 * Valide un chemin relatif fourni par le client (fonction pure : testée avec les règles Windows et POSIX).
 * Refuse : absolu, `..`, octet nul, lecteur Windows, et tout accès à `.git`. Retourne le chemin normalisé avec `/`.
 */
export function normalizeRelPath(input: string, platform: Platform = process.platform): string {
  const bad = (why: string) => new ProtocolError('invalid_path', `${why} : ${input}`);
  if (!input || input.includes('\0')) throw bad('Chemin vide ou invalide');
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (p.isAbsolute(input) || path.posix.isAbsolute(input) || /^[a-zA-Z]:/.test(input))
    throw bad('Chemin absolu refusé');
  const parts = input.split(/[\\/]+/).filter((s) => s !== '' && s !== '.');
  if (parts.length === 0) throw bad('Chemin vide');
  if (parts.includes('..')) throw bad('Chemin hors du projet refusé');
  if (parts.some((s) => s.toLowerCase() === '.git')) throw bad('Accès à .git refusé');
  return parts.join('/');
}

/**
 * Chemin relatif → vérifié contre le disque : le chemin réel (ou celui de son plus proche ancêtre existant,
 * pour un fichier supprimé) doit rester dans le projet — un lien symbolique sortant est refusé.
 */
export function resolveInProject(root: string, input: string): string {
  const rel = normalizeRelPath(input);
  const realRoot = realpathSync(root);
  let current = path.resolve(realRoot, ...rel.split('/'));
  if (!isInside(realRoot, current))
    throw new ProtocolError('invalid_path', `Chemin hors du projet refusé : ${input}`);
  for (;;) {
    try {
      const real = realpathSync(current);
      // Le dernier élément peut être un lien symbolique non suivi (lstat) : on contrôle ce vers quoi il pointe.
      if (!isInside(realRoot, real))
        throw new ProtocolError(
          'invalid_path',
          `Lien vers l'extérieur du projet refusé : ${input}`,
        );
      break;
    } catch (e) {
      if (e instanceof ProtocolError) throw e;
      const parent = path.dirname(current);
      if (parent === current || !isInside(realRoot, parent)) break;
      current = parent;
    }
  }
  return rel;
}

// ───────────────────────── parsing (fonctions pures, testées) ─────────────────────────

interface RawEntry {
  path: string;
  oldPath?: string;
  status: GitFile['status'];
  staged: boolean;
  unstaged: boolean;
}

function statusOf(x: string, y: string): GitFile['status'] {
  if (x === 'R' || y === 'R' || x === 'C' || y === 'C') return 'renamed';
  if (x === 'A' || y === 'A') return 'added';
  if (x === 'D' || y === 'D') return 'deleted';
  return 'modified';
}

/** `git status --porcelain=v2 --branch -z`. */
export function parseStatusV2(out: string): {
  branch: string | null;
  detached: boolean;
  entries: RawEntry[];
} {
  const tokens = out.split('\0');
  let branch: string | null = null;
  let detached = false;
  let oid: string | null = null;
  const entries: RawEntry[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as string;
    if (!t) continue;
    if (t.startsWith('# branch.head ')) {
      const head = t.slice('# branch.head '.length);
      if (head === '(detached)') detached = true;
      else branch = head;
    } else if (t.startsWith('# branch.oid ')) {
      oid = t.slice('# branch.oid '.length);
    } else if (t.startsWith('1 ')) {
      const f = t.split(' ');
      const xy = f[1] ?? '..';
      entries.push({
        path: f.slice(8).join(' '),
        status: statusOf(xy[0] ?? '.', xy[1] ?? '.'),
        staged: xy[0] !== '.',
        unstaged: xy[1] !== '.',
      });
    } else if (t.startsWith('2 ')) {
      const f = t.split(' ');
      const xy = f[1] ?? '..';
      entries.push({
        path: f.slice(9).join(' '),
        oldPath: tokens[++i] ?? '',
        status: statusOf(xy[0] ?? '.', xy[1] ?? '.'),
        staged: xy[0] !== '.',
        unstaged: xy[1] !== '.',
      });
    } else if (t.startsWith('u ')) {
      const f = t.split(' ');
      entries.push({
        path: f.slice(10).join(' '),
        status: 'conflicted',
        staged: false,
        unstaged: true,
      });
    } else if (t.startsWith('? ')) {
      entries.push({ path: t.slice(2), status: 'untracked', staged: false, unstaged: true });
    }
  }
  if (detached && oid && oid !== '(initial)') branch = oid.slice(0, 7);
  return { branch, detached, entries };
}

export interface NumstatEntry {
  additions: number;
  deletions: number;
  binary: boolean;
}

/** `git diff --numstat -z` (gère les renommages : `+\t-\t\0ancien\0nouveau\0`). */
export function parseNumstat(out: string): Map<string, NumstatEntry> {
  const map = new Map<string, NumstatEntry>();
  const tokens = out.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as string;
    if (!t) continue;
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(t);
    if (!m) continue;
    let file = m[3] as string;
    if (file === '') {
      i++; // ancien chemin
      file = tokens[++i] ?? '';
    }
    const binary = m[1] === '-';
    map.set(file, {
      additions: binary ? 0 : Number(m[1]),
      deletions: binary ? 0 : Number(m[2]),
      binary,
    });
  }
  return map;
}

/** Détection binaire à la manière de Git : un octet nul dans les 8 premiers Ko. */
export function looksBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8000).includes(0);
}

function countLines(text: string): number {
  if (!text) return 0;
  const n = text.split('\n').length;
  return text.endsWith('\n') ? n - 1 : n;
}

/** Diff unifié synthétique d'un fichier non suivi (nouveau fichier). Retourne null si binaire ou trop gros. */
export function syntheticNewFileDiff(
  rel: string,
  content: Buffer,
  linkTarget?: string,
): string | null {
  const header = `diff --git a/${rel} b/${rel}\nnew file mode ${linkTarget === undefined ? '100644' : '120000'}\n`;
  const text = linkTarget ?? content.toString('utf8');
  if (!text) return header; // fichier vide : pas de hunk
  const noEol = !text.endsWith('\n');
  const lines = (noEol ? text : text.slice(0, -1)).split('\n');
  const body = lines.map((l) => `+${l}`).join('\n');
  return `${header}--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${lines.length} @@\n${body}\n${noEol ? '\\ No newline at end of file\n' : ''}`;
}

// ───────────────────────── service ─────────────────────────

/** Variables qui lancent des programmes (éditeur, pager, askpass) : simple-git les refuse, et Lumio n'en a pas besoin. */
const UNSAFE_ENV = /^(EDITOR|VISUAL|PAGER|SSH_.*|.*ASKPASS|.*_PROXY_COMMAND)$/i;

function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    // Aucune variable GIT_* héritée (GIT_DIR, GIT_EXTERNAL_DIFF… détourneraient les commandes) ; ni le jeton du cœur.
    if (v === undefined || k.startsWith('GIT_') || k.startsWith('LUMIO_') || UNSAFE_ENV.test(k))
      continue;
    env[k] = v;
  }
  env['GIT_TERMINAL_PROMPT'] = '0';
  env['GIT_OPTIONAL_LOCKS'] = '0';
  env['LC_MESSAGES'] = 'C';
  return env;
}

const MISSING_IDENTITY =
  /author identity unknown|please tell me who you are|unable to auto-detect email address|empty ident name/i;

function toGitError(e: unknown): ProtocolError {
  if (e instanceof ProtocolError) return e;
  const raw = (e instanceof Error ? e.message : String(e)).trim();
  if (MISSING_IDENTITY.test(raw)) {
    return new ProtocolError(
      'git_error',
      'Identité Git manquante : configurez-la avec `git config --global user.name "Votre nom"` et `git config --global user.email "vous@exemple.com"`, puis réessayez.',
      { raw },
    );
  }
  if (/not a git repository/i.test(raw)) return new ProtocolError('not_a_git_repo', raw);
  return new ProtocolError('git_error', raw || 'Erreur Git');
}

/** Opérations Git d'UN projet. Seules status/diff/stage/unstage/commit/init existent : rien de destructif. */
export class ProjectGit {
  private readonly git: SimpleGit;

  constructor(private readonly root: string) {
    this.git = simpleGit({ baseDir: root, maxConcurrentProcesses: 4 }).env(gitEnv());
  }

  private async rawOut(args: string[]): Promise<string> {
    try {
      return await this.git.raw(args);
    } catch (e) {
      throw toGitError(e);
    }
  }

  private async hasHead(): Promise<boolean> {
    try {
      // simple-git ne lève pas d'erreur quand Git sort en échec sans stderr (`-q`) : on contrôle la sortie.
      return /^[0-9a-f]{7,64}$/i.test(
        (await this.git.raw(['rev-parse', '--verify', '-q', 'HEAD'])).trim(),
      );
    } catch {
      return false;
    }
  }

  /** `repo` | `not_repo` | `nested` (dossier dans un dépôt parent). */
  async state(): Promise<'repo' | 'not_repo' | 'nested'> {
    let top: string;
    try {
      top = (await this.git.raw(['rev-parse', '--show-toplevel'])).trim();
    } catch (e) {
      const err = toGitError(e);
      if (err.code === 'not_a_git_repo') return 'not_repo';
      throw err;
    }
    try {
      // `.native` : développe aussi les noms courts 8.3 de Windows (RUNNER~1), que Git rend en chemin long.
      const a = realpathSync.native(path.resolve(top));
      const b = realpathSync.native(this.root);
      return pathKey(a) === pathKey(b) ? 'repo' : 'nested';
    } catch {
      return 'nested';
    }
  }

  private async requireRepo(): Promise<void> {
    const s = await this.state();
    if (s === 'not_repo')
      throw new ProtocolError('not_a_git_repo', "Ce dossier n'est pas un dépôt Git");
    if (s === 'nested')
      throw new ProtocolError(
        'git_error',
        'Ce dossier est un sous-dossier d’un dépôt Git : ouvrez la racine du dépôt comme projet.',
      );
  }

  async status(): Promise<GitStatus> {
    const state = await this.state();
    if (state !== 'repo')
      return { state, branch: null, detached: false, files: [], truncated: false };
    const out = await this.rawOut([
      'status',
      '--porcelain=v2',
      '--branch',
      '-z',
      '--untracked-files=all',
    ]);
    const { branch, detached, entries } = parseStatusV2(out);
    const head = await this.hasHead();
    const numstat = parseNumstat(
      await this.rawOut([
        'diff',
        head ? 'HEAD' : EMPTY_TREE,
        '--numstat',
        '-z',
        '--no-ext-diff',
        '--no-textconv',
      ]).catch(() => ''),
    );
    const truncated = entries.length > MAX_FILES;
    const files: GitFile[] = entries.slice(0, MAX_FILES).map((e) => {
      let n = numstat.get(e.path);
      if (!n && e.status === 'untracked') n = this.untrackedStats(e.path);
      return {
        path: e.path,
        ...(e.oldPath ? { oldPath: e.oldPath } : {}),
        status: e.status,
        staged: e.staged,
        unstaged: e.unstaged,
        additions: n?.additions ?? 0,
        deletions: n?.deletions ?? 0,
        binary: n?.binary ?? false,
      };
    });
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { state, branch, detached, files, truncated };
  }

  private untrackedStats(rel: string): NumstatEntry {
    try {
      const abs = path.join(this.root, ...rel.split('/'));
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) return { additions: 1, deletions: 0, binary: false };
      if (!st.isFile() || st.size > MAX_DIFF_BYTES)
        return { additions: 0, deletions: 0, binary: false };
      const buf = readFileSync(abs);
      if (looksBinary(buf)) return { additions: 0, deletions: 0, binary: true };
      return { additions: countLines(buf.toString('utf8')), deletions: 0, binary: false };
    } catch {
      return { additions: 0, deletions: 0, binary: false };
    }
  }

  /** Diff d'un fichier (ou de tout le projet) par rapport à HEAD : indexé + non indexé. */
  async diff(relPath?: string): Promise<GitDiff> {
    await this.requireRepo();
    if (relPath === undefined) return this.wholeDiff();
    const rel = resolveInProject(this.root, relPath);
    const status = await this.status();
    const file = status.files.find((f) => f.path === rel);
    if (file?.status === 'untracked') return this.untrackedDiff(rel);
    const head = await this.hasHead();
    const base = head ? 'HEAD' : EMPTY_TREE;
    const specs = [rel, ...(file?.oldPath ? [file.oldPath] : [])];
    const common = ['--no-color', '--no-ext-diff', '--no-textconv', '-U3'];
    const stat = parseNumstat(
      await this.rawOut([
        'diff',
        base,
        '--numstat',
        '-z',
        '-M',
        '--no-ext-diff',
        '--no-textconv',
        '--',
        ...specs,
      ]),
    );
    const entry = stat.get(rel) ?? [...stat.values()][0];
    if (entry?.binary) return { path: rel, text: '', binary: true, tooLarge: false };
    if (entry && entry.additions + entry.deletions > MAX_DIFF_LINES)
      return { path: rel, text: '', binary: false, tooLarge: true };
    const text = await this.rawOut(['diff', base, ...common, '-M', '--', ...specs]);
    if (Buffer.byteLength(text) > MAX_DIFF_BYTES)
      return { path: rel, text: '', binary: false, tooLarge: true };
    return { path: rel, text, binary: false, tooLarge: false };
  }

  private untrackedDiff(rel: string): GitDiff {
    const abs = path.join(this.root, ...rel.split('/'));
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) {
      // Jamais de lecture à travers un lien : on montre seulement sa cible.
      return {
        path: rel,
        text: syntheticNewFileDiff(rel, Buffer.alloc(0), readlinkSync(abs)) ?? '',
        binary: false,
        tooLarge: false,
      };
    }
    if (!st.isFile() || st.size > MAX_DIFF_BYTES)
      return { path: rel, text: '', binary: false, tooLarge: true };
    const buf = readFileSync(abs);
    if (looksBinary(buf)) return { path: rel, text: '', binary: true, tooLarge: false };
    return {
      path: rel,
      text: syntheticNewFileDiff(rel, buf) ?? '',
      binary: false,
      tooLarge: false,
    };
  }

  private async wholeDiff(): Promise<GitDiff> {
    const status = await this.status();
    if (status.files.length > 200) return { text: '', binary: false, tooLarge: true };
    const head = await this.hasHead();
    const tracked = await this.rawOut([
      'diff',
      head ? 'HEAD' : EMPTY_TREE,
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '-U3',
    ]);
    let text = tracked;
    for (const f of status.files) {
      if (f.status !== 'untracked' || f.binary) continue;
      const d = this.untrackedDiff(f.path);
      if (d.text) text += (text && !text.endsWith('\n') ? '\n' : '') + d.text;
      if (Buffer.byteLength(text) > MAX_DIFF_BYTES) break;
    }
    if (Buffer.byteLength(text) > MAX_DIFF_BYTES)
      return { text: '', binary: false, tooLarge: true };
    return { text, binary: false, tooLarge: false };
  }

  /** Diff des seules modifications indexées (pour proposer un message de commit). */
  async stagedDiff(limit: number): Promise<string> {
    await this.requireRepo();
    const text = await this.rawOut([
      'diff',
      '--cached',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '-U2',
    ]);
    return text.length > limit ? `${text.slice(0, limit)}\n… (diff tronqué)` : text;
  }

  async stage(paths: string[]): Promise<GitStatus> {
    await this.requireRepo();
    const rels = paths.map((p) => resolveInProject(this.root, p));
    await this.rawOut(['add', '--', ...rels]);
    return this.status();
  }

  async unstage(paths: string[]): Promise<GitStatus> {
    await this.requireRepo();
    const rels = paths.map((p) => resolveInProject(this.root, p));
    // Ne touche que l'index, jamais l'arbre de travail.
    if (await this.hasHead()) await this.rawOut(['restore', '--staged', '--', ...rels]);
    else await this.rawOut(['rm', '--cached', '-r', '-q', '--', ...rels]);
    return this.status();
  }

  async commit(message: string): Promise<{ status: GitStatus; commit: string }> {
    await this.requireRepo();
    const msg = message.trim();
    if (!msg) throw new ProtocolError('git_error', 'Le message de commit est vide.');
    const before = await this.status();
    if (!before.files.some((f) => f.staged))
      throw new ProtocolError('git_error', 'Aucun fichier indexé : cochez au moins un fichier.');
    // Identité de l'utilisateur (config Git), ni --author ni trailer : le message est celui saisi, rien de plus.
    await this.rawOut(['commit', '-m', msg]);
    const commit = (await this.rawOut(['rev-parse', '--short', 'HEAD'])).trim();
    return { status: await this.status(), commit };
  }

  /** `git init` : uniquement sur demande explicite, et seulement si le dossier n'est pas déjà dans un dépôt. */
  async init(): Promise<GitStatus> {
    const s = await this.state();
    if (s !== 'not_repo')
      throw new ProtocolError('git_error', 'Ce dossier est déjà dans un dépôt Git.');
    await this.rawOut(['init']);
    return this.status();
  }
}
