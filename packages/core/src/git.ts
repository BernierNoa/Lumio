import {
  ProtocolError,
  type GitBranch,
  type GitBranches,
  type GitCommit,
  type GitCommitDetail,
  type GitCommitFile,
  type GitDiff,
  type GitFile,
  type GitOperation,
  type GitRemote,
  type GitStash,
  type GitStatus,
} from '@lumio/protocol';
import {
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { simpleGit, type SimpleGit } from 'simple-git';
import { isInside, pathKey } from './projects';

const UNTRACKED_CACHE_MAX = 2000;
const untrackedStatsCache = new Map<string, { mtimeMs: number; size: number; entry: NumstatEntry }>();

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
  hasHead: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  entries: RawEntry[];
} {
  const tokens = out.split('\0');
  let branch: string | null = null;
  let detached = false;
  let oid: string | null = null;
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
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
    } else if (t.startsWith('# branch.upstream ')) {
      upstream = t.slice('# branch.upstream '.length);
    } else if (t.startsWith('# branch.ab ')) {
      const m = /^# branch\.ab \+(\d+) -(\d+)/.exec(t);
      if (m) {
        ahead = Number(m[1]);
        behind = Number(m[2]);
      }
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
  return {
    branch,
    detached,
    hasHead: Boolean(oid && oid !== '(initial)'),
    upstream,
    ahead,
    behind,
    entries,
  };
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

/**
 * Nom de branche / référence fourni par le client (règles de `git check-ref-format --branch`, plus strictes) :
 * jamais d'option déguisée (`-x`), ni de caractère spécial, ni de syntaxe de révision (`..`, `@{`, `~`, `^`).
 */
export function validateBranchName(input: string): string {
  const name = input.trim();
  const bad = (why: string) =>
    new ProtocolError('git_error', `Nom de branche invalide (${why}) : ${input}`);
  if (!name || name.length > 250) throw bad('vide ou trop long');
  if (name.startsWith('-')) throw bad('commence par « - »');
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x20\x7f~^:?*[\\]/.test(name)) throw bad('caractère interdit');
  if (name.includes('..') || name.includes('@{') || name === '@') throw bad('séquence interdite');
  if (name.includes('//') || name.startsWith('/') || name.endsWith('/'))
    throw bad('« / » mal placé');
  if (name.endsWith('.') || name.endsWith('.lock')) throw bad('terminaison interdite');
  if (name.split('/').some((c) => c.startsWith('.'))) throw bad('élément commençant par « . »');
  return name;
}

/** `%(upstream:track,nobracket)` : `ahead 2, behind 1`, `gone` ou vide. */
export function parseTrack(track: string): { ahead: number; behind: number; gone: boolean } {
  return {
    ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
    gone: /\bgone\b/.test(track),
  };
}

export const BRANCH_FORMAT = [
  '%(refname)',
  '%(refname:short)',
  '%(objectname:short)',
  '%(upstream:short)',
  '%(upstream:track,nobracket)',
  '%(committerdate:unix)',
  '%(HEAD)',
  '%(contents:subject)',
].join('%00');

/** Sortie de `git for-each-ref --format=BRANCH_FORMAT refs/heads refs/remotes` (une ligne par référence). */
export function parseBranches(out: string): GitBranch[] {
  const branches: GitBranch[] = [];
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    const [
      ref = '',
      short = '',
      commit = '',
      upstream = '',
      track = '',
      date = '0',
      head = '',
      ...rest
    ] = line.split('\0');
    const remote = ref.startsWith('refs/remotes/');
    // `origin/HEAD` est un alias, pas une branche.
    if (remote && ref.endsWith('/HEAD')) continue;
    if (!remote && !ref.startsWith('refs/heads/')) continue;
    const t = parseTrack(track);
    branches.push({
      name: short,
      remote,
      current: head.trim() === '*',
      commit,
      subject: rest.join('\0'),
      date: Number(date) * 1000 || 0,
      upstream: upstream || null,
      ahead: t.ahead,
      behind: t.behind,
      gone: t.gone,
    });
  }
  return branches;
}

/** Masque les identifiants d'une adresse de dépôt (`https://user:jeton@hôte/…`). */
export function redactRemoteUrl(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]+@/i, '$1***@');
}

/** `git remote -v` → un dépôt distant par nom (adresse de récupération). */
export function parseRemotes(out: string): GitRemote[] {
  const seen = new Map<string, string>();
  for (const line of out.split('\n')) {
    const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim());
    if (m && (!seen.has(m[1] as string) || m[3] === 'fetch'))
      seen.set(m[1] as string, redactRemoteUrl(m[2] as string));
  }
  return [...seen].map(([name, url]) => ({ name, url }));
}

/** Champs séparés par NUL, enregistrements par RS (0x1e). */
export const LOG_FORMAT = '%H%x00%h%x00%P%x00%an%x00%ae%x00%at%x00%D%x00%s%x1e';

export function parseLog(out: string): GitCommit[] {
  const commits: GitCommit[] = [];
  for (const rec of out.split('\x1e')) {
    const r = rec.replace(/^\n+/, '');
    if (!r.trim()) continue;
    const [
      hash = '',
      short = '',
      parents = '',
      author = '',
      email = '',
      date = '0',
      refs = '',
      ...rest
    ] = r.split('\0');
    if (!/^[0-9a-f]{7,64}$/i.test(hash)) continue;
    commits.push({
      hash,
      short,
      parents: parents.split(' ').filter(Boolean),
      author,
      email,
      date: Number(date) * 1000 || 0,
      refs: refs
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
      subject: rest.join('\0'),
    });
  }
  return commits;
}

/** `git stash list --format=%gd%x00%ct%x00%gs`. */
export function parseStashList(out: string): GitStash[] {
  const list: GitStash[] = [];
  for (const line of out.split('\n')) {
    const [ref = '', date = '0', ...rest] = line.split('\0');
    const m = /^stash@\{(\d+)\}$/.exec(ref.trim());
    if (!m) continue;
    list.push({ index: Number(m[1]), date: Number(date) * 1000 || 0, message: rest.join('\0') });
  }
  return list;
}

/** `git show --name-status -z` (renommages : `R100\0ancien\0nouveau`). */
export function parseNameStatus(
  out: string,
): Array<{ path: string; oldPath?: string; status: GitCommitFile['status'] }> {
  const tokens = out.split('\0');
  const files: Array<{ path: string; oldPath?: string; status: GitCommitFile['status'] }> = [];
  for (let i = 0; i < tokens.length; i++) {
    const code = (tokens[i] ?? '').trim();
    if (!code) continue;
    const letter = code[0];
    if (letter === 'R' || letter === 'C') {
      const oldPath = tokens[++i] ?? '';
      const p = tokens[++i] ?? '';
      files.push({ path: p, oldPath, status: 'renamed' });
    } else {
      const p = tokens[++i] ?? '';
      files.push({
        path: p,
        status: letter === 'A' ? 'added' : letter === 'D' ? 'deleted' : 'modified',
      });
    }
  }
  return files;
}

function errText(e: unknown): string {
  return (
    e instanceof ProtocolError ? e.message : e instanceof Error ? e.message : String(e)
  ).trim();
}

/** Délai maximal d'une commande réseau (fetch / pull / push) : jamais de blocage sur une invite. */
export const NETWORK_TIMEOUT_MS = 120_000;

// ───────────────────────── service ─────────────────────────

/** Variables qui lancent des programmes (éditeur, pager, askpass) : simple-git les refuse, et Lumio n'en a pas besoin. */
const UNSAFE_ENV = /^(EDITOR|VISUAL|PAGER|SSH_.*|.*ASKPASS|.*_PROXY_COMMAND)$/i;
/** Agent SSH de l'utilisateur : nécessaire à fetch / pull / push par SSH (aucun programme lancé par ces variables). */
const SSH_AGENT_ENV = new Set(['SSH_AUTH_SOCK', 'SSH_AGENT_PID']);

function gitEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    // Aucune variable GIT_* héritée (GIT_DIR, GIT_EXTERNAL_DIFF… détourneraient les commandes) ; ni le jeton du cœur.
    if (v === undefined || k.startsWith('GIT_') || k.startsWith('LUMIO_')) continue;
    if (UNSAFE_ENV.test(k) && !SSH_AGENT_ENV.has(k.toUpperCase())) continue;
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
  const hint = gitErrorHint(raw);
  return new ProtocolError('git_error', hint ? `${hint}\n\n${raw}` : raw || 'Erreur Git', { raw });
}

/** Explication en français des échecs Git les plus courants (le message brut reste affiché en dessous). */
export function gitErrorHint(raw: string): string | null {
  if (
    /terminal prompts disabled|could not read Username|Authentication failed|Permission denied \(publickey/i.test(
      raw,
    )
  )
    return 'Authentification refusée par le serveur distant : configure un gestionnaire d’identifiants Git (HTTPS) ou une clé SSH chargée dans ton agent, puis réessaie.';
  if (/Host key verification failed/i.test(raw))
    return 'Clé d’hôte SSH inconnue : connecte-toi une fois au serveur depuis le terminal (ssh) pour l’accepter.';
  if (/\[rejected\]|non-fast-forward|fetch first|stale info/i.test(raw))
    return 'Envoi refusé : la branche distante contient des commits que tu n’as pas. Tire (pull) d’abord.';
  if (/Not possible to fast-forward|diverging branches|cannot fast-forward/i.test(raw))
    return 'Les branches ont divergé : tire avec fusion ou rebase.';
  if (
    /would be overwritten by (checkout|merge)|Please commit your changes or stash them/i.test(raw)
  )
    return 'Des modifications locales seraient écrasées : commite-les ou remise-les (stash) d’abord.';
  if (/CONFLICT|Automatic merge failed|could not apply/i.test(raw))
    return 'Conflits : résous-les dans les fichiers marqués, indexe-les, puis Continue (ou Abandonne).';
  if (/no upstream|has no upstream branch/i.test(raw))
    return 'Cette branche ne suit aucune branche distante.';
  if (/not fully merged/i.test(raw))
    return 'Cette branche n’est pas fusionnée : la supprimer perdrait ses commits.';
  if (/block timeout|timed out/i.test(raw))
    return 'Le serveur distant ne répond pas (délai dépassé).';
  return null;
}

/**
 * Opérations Git d'UN projet. Les opérations qui perdent des données (discard, stash drop, suppression de branche,
 * push forcé) ne sont appelées qu'après confirmation explicite dans l'interface ; aucun reset / clean global.
 */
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

  /** Chemin du dossier `.git` local sans lancer `git` (dossier ou fichier `gitdir:` de worktree). */
  private resolveLocalGitDir(): string | null {
    const dotGit = path.join(this.root, '.git');
    if (!existsSync(dotGit)) return null;
    try {
      const st = statSync(dotGit);
      if (st.isDirectory()) return dotGit;
      if (st.isFile()) {
        const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
        return m?.[1] ? path.resolve(this.root, m[1].trim()) : null;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  /** `repo` | `not_repo` | `nested` (dossier dans un dépôt parent). */
  async state(): Promise<'repo' | 'not_repo' | 'nested'> {
    if (this.resolveLocalGitDir()) return 'repo';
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
    // Lance `status` et `diff HEAD --numstat` en parallèle (2 spawns au lieu de 5 séquentiels).
    const [out, headDiffOut] = await Promise.all([
      this.rawOut(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']),
      this.rawOut(['diff', 'HEAD', '--numstat', '-z', '--no-ext-diff', '--no-textconv']).catch(
        () => null,
      ),
    ]);
    const { branch, detached, hasHead, upstream, ahead, behind, entries } = parseStatusV2(out);
    const operation = await this.operation();
    const diffOut =
      hasHead && headDiffOut !== null
        ? headDiffOut
        : !hasHead && entries.length > 0
          ? await this.rawOut([
              'diff',
              EMPTY_TREE,
              '--numstat',
              '-z',
              '--no-ext-diff',
              '--no-textconv',
            ]).catch(() => '')
          : '';
    const numstat = parseNumstat(diffOut);
    const truncated = entries.length > MAX_FILES;
    const files: GitFile[] = await Promise.all(
      entries.slice(0, MAX_FILES).map(async (e) => {
        let n = numstat.get(e.path);
        if (!n && e.status === 'untracked') n = await this.untrackedStatsAsync(e.path);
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
      }),
    );
    files.sort((a, b) => a.path.localeCompare(b.path));
    return { state, branch, detached, files, truncated, upstream, ahead, behind, operation };
  }

  /** Fusion / rebase / cherry-pick / revert interrompu (fichiers d'état dans le dossier Git). */
  private async operation(): Promise<GitOperation | null> {
    const checks: Array<[string, GitOperation]> = [
      ['rebase-merge', 'rebase'],
      ['rebase-apply', 'rebase'],
      ['MERGE_HEAD', 'merge'],
      ['CHERRY_PICK_HEAD', 'cherry-pick'],
      ['REVERT_HEAD', 'revert'],
    ];
    const gitDir =
      this.resolveLocalGitDir() ??
      (await this.rawOut(['rev-parse', '--absolute-git-dir']).catch(() => '')).trim();
    if (!gitDir) return null;
    for (const [name, op] of checks) if (existsSync(path.join(gitDir, name))) return op;
    return null;
  }

  private async untrackedStatsAsync(rel: string): Promise<NumstatEntry> {
    try {
      const abs = path.join(this.root, ...rel.split('/'));
      const st = await lstat(abs);
      if (st.isSymbolicLink()) return { additions: 1, deletions: 0, binary: false };
      if (!st.isFile() || st.size > MAX_DIFF_BYTES)
        return { additions: 0, deletions: 0, binary: false };
      const cached = untrackedStatsCache.get(abs);
      if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
        return cached.entry;
      }
      const buf = await readFile(abs);
      const entry: NumstatEntry = looksBinary(buf)
        ? { additions: 0, deletions: 0, binary: true }
        : { additions: countLines(buf.toString('utf8')), deletions: 0, binary: false };
      if (untrackedStatsCache.size >= UNTRACKED_CACHE_MAX) {
        const oldest = untrackedStatsCache.keys().next().value;
        if (oldest !== undefined) untrackedStatsCache.delete(oldest);
      }
      untrackedStatsCache.set(abs, { mtimeMs: st.mtimeMs, size: st.size, entry });
      return entry;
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

  async commit(
    message: string,
    opts: { amend?: boolean } = {},
  ): Promise<{ status: GitStatus; commit: string }> {
    await this.requireRepo();
    const msg = message.trim();
    if (!msg) throw new ProtocolError('git_error', 'Le message de commit est vide.');
    const before = await this.status();
    if (opts.amend) {
      if (!(await this.hasHead())) throw new ProtocolError('git_error', 'Aucun commit à modifier.');
    } else if (!before.files.some((f) => f.staged) && before.operation !== 'merge')
      throw new ProtocolError('git_error', 'Aucun fichier indexé : cochez au moins un fichier.');
    if (before.files.some((f) => f.status === 'conflicted'))
      throw new ProtocolError(
        'git_error',
        'Des fichiers sont encore en conflit : résous-les et indexe-les avant de commiter.',
      );
    // Identité de l'utilisateur (config Git), ni --author ni trailer : le message est celui saisi, rien de plus.
    await this.rawOut(['commit', ...(opts.amend ? ['--amend'] : []), '-m', msg]);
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

  // ───────── modifications de l'arbre de travail ─────────

  /**
   * Abandonne les modifications des fichiers donnés : retour au contenu de HEAD (index ET arbre de travail) ;
   * un fichier nouveau (non suivi, ou seulement indexé) est supprimé du disque. L'interface confirme avant.
   */
  async discard(paths: string[]): Promise<GitStatus> {
    await this.requireRepo();
    const rels = paths.map((p) => resolveInProject(this.root, p));
    const status = await this.status();
    const byPath = new Map(status.files.map((f) => [f.path, f]));
    const head = await this.hasHead();
    const restore: string[] = [];
    const remove: string[] = [];
    for (const rel of rels) {
      const f = byPath.get(rel);
      if (!f) continue; // déjà propre
      if (f.status === 'untracked' || (f.status === 'added' && !(await this.inHead(rel)))) {
        remove.push(rel);
      } else {
        restore.push(rel);
        if (f.oldPath) restore.push(resolveInProject(this.root, f.oldPath));
      }
    }
    if (restore.length && head)
      await this.rawOut(['restore', '--source=HEAD', '--staged', '--worktree', '--', ...restore]);
    if (remove.length) {
      // Retire de l'index ce qui y était (fichier nouveau indexé), puis supprime le fichier : jamais un dossier.
      await this.rawOut(['rm', '--cached', '-q', '--ignore-unmatch', '--', ...remove]).catch(
        () => '',
      );
      for (const rel of remove) {
        const abs = path.join(this.root, ...rel.split('/'));
        try {
          const st = lstatSync(abs);
          if (st.isFile() || st.isSymbolicLink()) rmSync(abs, { force: true });
        } catch {
          /* déjà absent */
        }
      }
    }
    return this.status();
  }

  private async inHead(rel: string): Promise<boolean> {
    if (!(await this.hasHead())) return false;
    const out = await this.rawOut(['ls-tree', '--name-only', 'HEAD', '--', rel]).catch(() => '');
    return out.trim().length > 0;
  }

  // ───────── branches ─────────

  async branches(): Promise<GitBranches> {
    await this.requireRepo();
    const out = await this.rawOut([
      'for-each-ref',
      `--format=${BRANCH_FORMAT}`,
      '--sort=-committerdate',
      'refs/heads',
      'refs/remotes',
    ]);
    const remotes = parseRemotes(await this.rawOut(['remote', '-v']).catch(() => ''));
    return { branches: parseBranches(out), remotes };
  }

  private async localBranchExists(name: string): Promise<boolean> {
    const out = await this.rawOut(['branch', '--list', '--format=%(refname:short)', name]).catch(
      () => '',
    );
    return out.split('\n').some((l) => l.trim() === name);
  }

  private async remoteBranchExists(name: string): Promise<boolean> {
    const out = await this.rawOut([
      'for-each-ref',
      '--format=%(refname:short)',
      `refs/remotes/${name}`,
    ]).catch(() => '');
    return out.split('\n').some((l) => l.trim() === name);
  }

  /** Bascule sur une branche locale, ou crée la branche locale qui suit une branche distante (`origin/x`). */
  async checkout(branch: string): Promise<GitStatus> {
    await this.requireRepo();
    const name = validateBranchName(branch);
    if (await this.localBranchExists(name)) {
      await this.rawOut(['switch', name]);
    } else if (await this.remoteBranchExists(name)) {
      const local = name.slice(name.indexOf('/') + 1);
      validateBranchName(local);
      if (await this.localBranchExists(local)) await this.rawOut(['switch', local]);
      else await this.rawOut(['switch', '--track', '-c', local, name]);
    } else {
      throw new ProtocolError('git_error', `Branche introuvable : ${name}`);
    }
    return this.status();
  }

  async createBranch(
    name: string,
    from: string | undefined,
    checkout: boolean,
  ): Promise<GitStatus> {
    await this.requireRepo();
    const n = validateBranchName(name);
    if (await this.localBranchExists(n))
      throw new ProtocolError('git_error', `La branche ${n} existe déjà.`);
    const start = from ? [validateBranchName(from)] : [];
    if (checkout) await this.rawOut(['switch', '--no-track', '-c', n, ...start]);
    else await this.rawOut(['branch', '--no-track', n, ...start]);
    return this.status();
  }

  async deleteBranch(name: string, force: boolean): Promise<GitStatus> {
    await this.requireRepo();
    const n = validateBranchName(name);
    const status = await this.status();
    if (status.branch === n && !status.detached)
      throw new ProtocolError('git_error', 'Impossible de supprimer la branche courante.');
    await this.rawOut(['branch', force ? '-D' : '-d', n]);
    return this.status();
  }

  async merge(branch: string): Promise<{ status: GitStatus; output: string }> {
    await this.requireRepo();
    const n = validateBranchName(branch);
    let output: string;
    try {
      output = await this.rawOut(['merge', '--no-edit', n]);
    } catch (e) {
      // Conflit : la fusion reste en cours, l'interface affiche les fichiers en conflit.
      const st = await this.status();
      if (st.operation === 'merge') return { status: st, output: errText(e) };
      throw e;
    }
    return { status: await this.status(), output: output.trim() };
  }

  // ───────── historique ─────────

  async log(
    ref: string | undefined,
    limit: number,
    skip: number,
  ): Promise<{ commits: GitCommit[]; hasMore: boolean }> {
    await this.requireRepo();
    if (!(await this.hasHead())) return { commits: [], hasMore: false };
    const rev = ref ? validateBranchName(ref) : 'HEAD';
    const out = await this.rawOut([
      'log',
      `--format=${LOG_FORMAT}`,
      '--no-color',
      `--max-count=${limit + 1}`,
      `--skip=${skip}`,
      rev,
      '--',
    ]);
    const commits = parseLog(out);
    return { commits: commits.slice(0, limit), hasMore: commits.length > limit };
  }

  async show(hash: string): Promise<GitCommitDetail> {
    await this.requireRepo();
    if (!/^[0-9a-f]{4,64}$/i.test(hash))
      throw new ProtocolError('git_error', 'Identifiant de commit invalide');
    const rev = `${hash}^{commit}`;
    const [commit] = parseLog(
      await this.rawOut(['log', '-1', `--format=${LOG_FORMAT}`, '--no-color', rev, '--']),
    );
    if (!commit) throw new ProtocolError('git_error', `Commit introuvable : ${hash}`);
    const message = (await this.rawOut(['log', '-1', '--format=%B', rev, '--'])).trim();
    const diffArgs = ['--first-parent', '--no-color', '--no-ext-diff', '--no-textconv', '-M'];
    // Premier commit : comparé à l'arbre vide.
    const base = commit.parents[0] ?? EMPTY_TREE;
    const range = [base, commit.hash];
    const stats = parseNumstat(
      await this.rawOut(['diff', ...range, '--numstat', '-z', ...diffArgs.slice(1), '--']),
    );
    const names = parseNameStatus(
      await this.rawOut(['diff', ...range, '--name-status', '-z', ...diffArgs.slice(1), '--']),
    );
    const files: GitCommitFile[] = names.slice(0, MAX_FILES).map((f) => {
      const n = stats.get(f.path);
      return {
        path: f.path,
        ...(f.oldPath ? { oldPath: f.oldPath } : {}),
        status: f.status,
        additions: n?.additions ?? 0,
        deletions: n?.deletions ?? 0,
        binary: n?.binary ?? false,
      };
    });
    const total = files.reduce((acc, f) => acc + f.additions + f.deletions, 0);
    let diff: GitCommitDetail['diff'] = { text: '', binary: false, tooLarge: true };
    if (total <= MAX_DIFF_LINES) {
      const text = await this.rawOut(['diff', ...range, ...diffArgs.slice(1), '-U3', '--']);
      diff =
        Buffer.byteLength(text) > MAX_DIFF_BYTES
          ? { text: '', binary: false, tooLarge: true }
          : { text, binary: false, tooLarge: false };
    }
    return { ...commit, message, files, diff };
  }

  // ───────── dépôts distants ─────────

  private async network(args: string[]): Promise<string> {
    const git = simpleGit({
      baseDir: this.root,
      timeout: { block: NETWORK_TIMEOUT_MS },
    }).env(gitEnv());
    try {
      // `--progress` envoie l'avancement sur stderr ; on garde le résumé lisible.
      return (await git.raw(args)).trim();
    } catch (e) {
      throw toGitError(e);
    }
  }

  async fetch(): Promise<{ status: GitStatus; output: string }> {
    await this.requireRepo();
    const output = await this.network(['fetch', '--all', '--prune']);
    return { status: await this.status(), output };
  }

  async pull(
    strategy: 'ff-only' | 'merge' | 'rebase',
  ): Promise<{ status: GitStatus; output: string }> {
    await this.requireRepo();
    const before = await this.status();
    if (!before.upstream)
      throw new ProtocolError(
        'git_error',
        'Cette branche ne suit aucune branche distante : pousse-la d’abord (elle sera suivie ensuite).',
      );
    const flag =
      strategy === 'ff-only' ? '--ff-only' : strategy === 'rebase' ? '--rebase' : '--no-rebase';
    try {
      const output = await this.network(['pull', flag, '--no-edit']);
      return { status: await this.status(), output };
    } catch (e) {
      const st = await this.status();
      if (st.operation) return { status: st, output: errText(e) };
      throw e;
    }
  }

  async push(forceWithLease: boolean): Promise<{ status: GitStatus; output: string }> {
    await this.requireRepo();
    const st = await this.status();
    if (!st.branch || st.detached)
      throw new ProtocolError(
        'git_error',
        'HEAD détaché : bascule sur une branche avant de pousser.',
      );
    const force = forceWithLease ? ['--force-with-lease'] : [];
    let output: string;
    if (st.upstream) {
      output = await this.network(['push', ...force]);
    } else {
      const { remotes } = await this.branches();
      const remote = remotes.find((r) => r.name === 'origin') ?? remotes[0];
      if (!remote)
        throw new ProtocolError(
          'git_error',
          'Aucun dépôt distant : ajoute-en un (git remote add origin <adresse>) dans le terminal.',
        );
      output = await this.network(['push', ...force, '--set-upstream', remote.name, st.branch]);
    }
    return { status: await this.status(), output };
  }

  // ───────── opérations interrompues ─────────

  /** Termine une fusion / un rebase / un cherry-pick après résolution des conflits (sans éditeur). */
  async continueOperation(): Promise<GitStatus> {
    await this.requireRepo();
    const st = await this.status();
    if (!st.operation) throw new ProtocolError('git_error', 'Aucune opération en cours.');
    if (st.files.some((f) => f.status === 'conflicted'))
      throw new ProtocolError(
        'git_error',
        'Des fichiers sont encore en conflit : résous-les et indexe-les d’abord.',
      );
    if (st.operation === 'merge') {
      await this.rawOut(['commit', '--no-edit']);
    } else {
      // `GIT_EDITOR=true` garde le message proposé par Git (valeur fixée ici, jamais venue du client).
      const git = simpleGit({ baseDir: this.root, unsafe: { allowUnsafeEditor: true } }).env({
        ...gitEnv(),
        GIT_EDITOR: 'true',
      });
      try {
        await git.raw([st.operation, '--continue']);
      } catch (e) {
        const after = await this.status();
        if (!after.operation) return after;
        throw toGitError(e);
      }
    }
    return this.status();
  }

  async abortOperation(): Promise<GitStatus> {
    await this.requireRepo();
    const st = await this.status();
    if (!st.operation) throw new ProtocolError('git_error', 'Aucune opération en cours.');
    await this.rawOut([st.operation, '--abort']);
    return this.status();
  }

  // ───────── remises (stash) ─────────

  async stashList(): Promise<GitStash[]> {
    await this.requireRepo();
    if (!(await this.hasHead())) return [];
    return parseStashList(
      await this.rawOut(['stash', 'list', '--format=%gd%x00%ct%x00%gs']).catch(() => ''),
    );
  }

  async stash(message: string | undefined, includeUntracked: boolean): Promise<GitStatus> {
    await this.requireRepo();
    const st = await this.status();
    if (st.files.length === 0)
      throw new ProtocolError('git_error', 'Aucune modification à remiser.');
    const msg = message?.replace(/[\0\r\n]+/g, ' ').trim();
    await this.rawOut([
      'stash',
      'push',
      ...(includeUntracked ? ['--include-untracked'] : []),
      ...(msg ? ['-m', msg] : []),
    ]);
    return this.status();
  }

  async stashApply(index: number, pop: boolean): Promise<GitStatus> {
    await this.requireRepo();
    await this.rawOut(['stash', pop ? 'pop' : 'apply', `stash@{${index}}`]);
    return this.status();
  }

  async stashDrop(index: number): Promise<GitStash[]> {
    await this.requireRepo();
    await this.rawOut(['stash', 'drop', `stash@{${index}}`]);
    return this.stashList();
  }
}
