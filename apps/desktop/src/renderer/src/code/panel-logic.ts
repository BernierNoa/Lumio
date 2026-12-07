import type { GitFile, GitStatus } from '@lumio/protocol';
import type { GitPanelState, PanelState } from '../store';

/** Au-delà, le diff n'est pas rendu (l'interface ne doit jamais geler) ; la coloration s'arrête plus tôt. */
export const MAX_RENDER_LINES = 5000;
export const MAX_HIGHLIGHT_LINES = 2000;
export const PANEL_MIN = 160;

export type CheckState = 'checked' | 'partial' | 'unchecked';

/** Case à cocher d'un fichier : coché = tout est indexé ; partiel = indexé + modifications restantes. */
export function checkState(f: Pick<GitFile, 'staged' | 'unstaged'>): CheckState {
  if (f.staged && !f.unstaged) return 'checked';
  if (f.staged) return 'partial';
  return 'unchecked';
}

export const STATUS_LABEL: Record<GitFile['status'], string> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  untracked: 'U',
  conflicted: '!',
};

export function stagedCount(status: GitStatus | null): number {
  return status?.files.filter((f) => f.staged).length ?? 0;
}

/** Règles du bouton Commit : message non vide et au moins un fichier indexé. */
export function commitBlocker(git: GitPanelState | undefined): string | null {
  if (!git?.status || git.status.state !== 'repo') return 'Pas de dépôt Git';
  if (git.committing) return 'Commit en cours…';
  if (git.status.files.some((f) => f.status === 'conflicted')) return 'Résous d’abord les conflits';
  if (stagedCount(git.status) === 0 && !git.amend && git.status.operation !== 'merge')
    return 'Coche au moins un fichier';
  if (!git.commitMessage.trim()) return 'Saisis un message';
  return null;
}

const LANGUAGES: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  json: 'json',
  css: 'css',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  md: 'markdown',
  sh: 'bash',
  bash: 'bash',
  ps1: 'powershell',
  py: 'python',
  yml: 'yaml',
  yaml: 'yaml',
  rs: 'rust',
  go: 'go',
  java: 'java',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  sql: 'sql',
  toml: 'toml',
};

export function languageFor(path: string): string | null {
  const name = path.split('/').at(-1) ?? path;
  const ext = name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : '';
  return LANGUAGES[ext] ?? null;
}

/** Nombre de lignes affichées d'un diff (hunks) : décide du rendu et de la coloration. */
export function countDiffLines(
  files: ReadonlyArray<{ hunks: ReadonlyArray<{ changes: readonly unknown[] }> }>,
): number {
  return files.reduce((n, f) => n + f.hunks.reduce((m, h) => m + h.changes.length, 0), 0);
}

export function clampPanelHeight(height: number, windowHeight: number): number {
  const max = Math.max(PANEL_MIN, Math.floor(windowHeight * 0.8));
  return Math.min(Math.max(Math.round(height), PANEL_MIN), max);
}

const KEY = 'lumio.code.panel';
export function loadPanelPrefs(): Partial<PanelState> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    const out: Partial<PanelState> = {};
    if (typeof raw['open'] === 'boolean') out.open = raw['open'];
    if (typeof raw['height'] === 'number') out.height = raw['height'];
    if (
      raw['tab'] === 'diff' ||
      raw['tab'] === 'history' ||
      raw['tab'] === 'terminal' ||
      raw['tab'] === 'preview'
    )
      out.tab = raw['tab'];
    if (raw['viewMode'] === 'unified' || raw['viewMode'] === 'split')
      out.viewMode = raw['viewMode'];
    return out;
  } catch {
    return {};
  }
}
export function savePanelPrefs(panel: PanelState): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(panel));
  } catch {
    /* stockage indisponible : les valeurs par défaut s'appliquent */
  }
}

/** Découpe un diff multi-fichiers (`git show`) en morceaux par fichier (clé : nouveau chemin). */
export function splitDiffByFile(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const parts = text.split(/^(?=diff --git )/m);
  for (const part of parts) {
    if (!part.startsWith('diff --git ')) continue;
    const plus = /^\+\+\+ b\/(.+)$/m.exec(part)?.[1];
    const header = /^diff --git a\/.+? b\/(.+)$/m.exec(part)?.[1];
    const rename = /^rename to (.+)$/m.exec(part)?.[1];
    const key = plus ?? rename ?? header;
    if (key) out.set(key, part);
  }
  return out;
}

/** Date relative courte en français (« à l’instant », « il y a 3 h », « 12 mars »). */
export function relativeDate(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'à l’instant';
  const m = Math.round(s / 60);
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  if (d < 7) return `il y a ${d} j`;
  const date = new Date(ms);
  const sameYear = new Date(now).getFullYear() === date.getFullYear();
  return date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** Résumé avance / retard d'une branche suivie (`↑2 ↓1`), vide si à jour ou sans suivi. */
export function syncLabel(status: GitStatus | null | undefined): string {
  if (!status?.upstream) return '';
  const parts: string[] = [];
  if (status.ahead) parts.push(`↑${status.ahead}`);
  if (status.behind) parts.push(`↓${status.behind}`);
  return parts.join(' ');
}

export const OPERATION_LABEL: Record<NonNullable<GitStatus['operation']>, string> = {
  merge: 'Fusion',
  rebase: 'Rebase',
  'cherry-pick': 'Cherry-pick',
  revert: 'Revert',
};
