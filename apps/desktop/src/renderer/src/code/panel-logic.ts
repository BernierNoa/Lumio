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
  if (stagedCount(git.status) === 0) return 'Coche au moins un fichier';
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
    if (raw['tab'] === 'diff' || raw['tab'] === 'terminal' || raw['tab'] === 'preview')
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
