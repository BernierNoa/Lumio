import { ProtocolError } from '@lumio/protocol';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

type Platform = NodeJS.Platform;
const pathFor = (platform: Platform) => (platform === 'win32' ? path.win32 : path.posix);

/**
 * Normalise un chemin de projet (fonction pure, testée avec les règles Windows et POSIX) :
 * absolu obligatoire, pas d'octet nul, séparateurs normalisés, jamais la racine d'un disque.
 */
export function normalizeProjectPath(input: string, platform: Platform = process.platform): string {
  const p = pathFor(platform);
  const raw = input.trim();
  if (!raw || raw.includes('\0'))
    throw new ProtocolError('invalid_path', 'Chemin vide ou invalide');
  if (!p.isAbsolute(raw)) throw new ProtocolError('invalid_path', 'Le chemin doit être absolu');
  const normalized = p.normalize(raw);
  const root = p.parse(normalized).root;
  const trimmed = normalized.length > root.length ? normalized.replace(/[\\/]+$/, '') : normalized;
  if (trimmed === root)
    throw new ProtocolError('invalid_path', "La racine d'un disque ne peut pas être un projet");
  return trimmed;
}

/** Clé de dédoublonnage : sous Windows, `C:\Foo` et `c:\foo` sont le même dossier. */
export function pathKey(p: string, platform: Platform = process.platform): string {
  return platform === 'win32' ? p.toLowerCase() : p;
}

/** `target` est-il à l'intérieur de `root` (ou égal) ? */
export function isInside(
  root: string,
  target: string,
  platform: Platform = process.platform,
): boolean {
  const p = pathFor(platform);
  const rel = p.relative(pathKey(root, platform), pathKey(target, platform));
  return rel === '' || (!rel.startsWith('..') && !p.isAbsolute(rel));
}

/** Valide un dossier de projet sur le disque : retourne son chemin réel (liens résolus). */
export function validateProjectDir(input: string): string {
  const normalized = normalizeProjectPath(input);
  let real: string;
  try {
    real = realpathSync(normalized);
  } catch {
    throw new ProtocolError('invalid_path', `Dossier introuvable : ${normalized}`);
  }
  if (!statSync(real).isDirectory())
    throw new ProtocolError('invalid_path', `Ce n'est pas un dossier : ${normalized}`);
  // Re-vérifie après résolution des liens (un lien vers « / » ne doit pas passer).
  return normalizeProjectPath(real);
}

export interface GitInfo {
  isGit: boolean;
  branch: string | null;
}

/** Détection git sans lancer `git` : lit `.git/HEAD` (dossier, ou fichier `gitdir:` des worktrees). */
export function detectGit(dir: string): GitInfo {
  try {
    let gitDir = path.join(dir, '.git');
    if (!existsSync(gitDir)) return { isGit: false, branch: null };
    if (statSync(gitDir).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(gitDir, 'utf8'));
      if (!m?.[1]) return { isGit: true, branch: null };
      gitDir = path.resolve(dir, m[1].trim());
    }
    const head = readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    return {
      isGit: true,
      branch: ref?.[1] ?? (/^[0-9a-f]{7,}$/i.test(head) ? head.slice(0, 7) : null),
    };
  } catch {
    return { isGit: true, branch: null };
  }
}

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'out',
  'build',
  '.next',
  '.nuxt',
  'target',
  'venv',
  '.venv',
  '__pycache__',
  '.cache',
  '.turbo',
  '.pnpm-store',
  'coverage',
  '.idea',
  '.gradle',
]);
const MAX_VISITED = 20_000;

/** Fichiers du projet pour l'auto-complétion `@` : chemins relatifs en `/`, filtrés et classés. */
export function listProjectFiles(
  root: string,
  query: string,
  limit: number,
): { files: string[]; truncated: boolean } {
  const q = query.trim().toLowerCase().replace(/\\/g, '/');
  const found: string[] = [];
  let visited = 0;
  let truncated = false;
  const queue: string[] = [''];
  while (queue.length) {
    const rel = queue.shift() as string;
    let entries;
    try {
      entries = readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (++visited > MAX_VISITED) {
        truncated = true;
        queue.length = 0;
        break;
      }
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!IGNORED_DIRS.has(e.name) && !e.isSymbolicLink()) queue.push(childRel);
      } else if (e.isFile() && (!q || childRel.toLowerCase().includes(q))) {
        found.push(childRel);
      }
    }
  }
  const base = (f: string) => f.slice(f.lastIndexOf('/') + 1).toLowerCase();
  found.sort((a, b) => {
    const score = (f: string) => (!q ? 0 : base(f).startsWith(q) ? 0 : base(f).includes(q) ? 1 : 2);
    return score(a) - score(b) || a.split('/').length - b.split('/').length || a.localeCompare(b);
  });
  return { files: found.slice(0, limit), truncated: truncated || found.length > limit };
}

const looksLikePath = (t: string) =>
  /[\\/]/.test(t) || t.includes('..') || /^[a-zA-Z]:/.test(t) || t.startsWith('~');

/**
 * Vérifie les pièces jointes et les mentions `@chemin` d'un message. Claude Code lit une mention `@` SANS
 * demande de permission : un chemin qui sortirait du projet (`@../../secret`, absolu, lien symbolique)
 * est donc refusé ici, côté cœur.
 */
export function validateMentions(text: string, attachments: readonly string[], cwd: string): void {
  const tokens = [...text.matchAll(/(?:^|\s)@([^\s]+)/g)]
    .map((m) => m[1] as string)
    .filter(looksLikePath);
  if (attachments.length === 0 && tokens.length === 0) return; // rien à contrôler
  let root: string;
  try {
    root = realpathSync(cwd);
  } catch {
    throw new ProtocolError('invalid_path', `Dossier de la session introuvable : ${cwd}`);
  }
  const check = (token: string, mustExist: boolean) => {
    const cleaned = token.replace(/[.,;:!?)]+$/, '');
    const abs = path.resolve(root, cleaned);
    if (!isInside(root, abs)) {
      throw new ProtocolError('invalid_attachment', `Fichier hors du projet refusé : @${cleaned}`);
    }
    if (existsSync(abs)) {
      const real = realpathSync(abs);
      if (!isInside(root, real))
        throw new ProtocolError(
          'invalid_attachment',
          `Lien vers l'extérieur du projet refusé : @${cleaned}`,
        );
      if (mustExist && !statSync(real).isFile())
        throw new ProtocolError('invalid_attachment', `Ce n'est pas un fichier : @${cleaned}`);
    } else if (mustExist) {
      throw new ProtocolError('invalid_attachment', `Fichier introuvable : @${cleaned}`);
    }
  };
  for (const a of attachments) check(a, true);
  for (const token of tokens) check(token, false);
}
