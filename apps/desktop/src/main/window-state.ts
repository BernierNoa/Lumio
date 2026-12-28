import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SavedWindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
  isFullScreen?: boolean;
}

export interface WindowLike {
  getBounds(): { x: number; y: number; width: number; height: number };
  isMaximized(): boolean;
  isMinimized(): boolean;
  isFullScreen(): boolean;
}

const WINDOW_STATE_FILE = 'window-state.json';
export const DEFAULT_WINDOW_WIDTH = 1340;
export const DEFAULT_WINDOW_HEIGHT = 840;
export const MIN_WINDOW_WIDTH = 960;
export const MIN_WINDOW_HEIGHT = 600;
const MIN_VISIBLE_OVERLAP = 100;

export function windowStatePath(userDataDir: string): string {
  return join(userDataDir, WINDOW_STATE_FILE);
}

/** Vérifie qu'au moins `MIN_VISIBLE_OVERLAP` px de la fenêtre chevauchent un écran actif. */
export function isPositionOnScreen(
  x: number,
  y: number,
  width: number,
  height: number,
  displays: readonly DisplayWorkArea[],
): boolean {
  if (displays.length === 0) return true;
  return displays.some((d) => {
    const overlapX = Math.max(0, Math.min(x + width, d.x + d.width) - Math.max(x, d.x));
    const overlapY = Math.max(0, Math.min(y + height, d.y + d.height) - Math.max(y, d.y));
    return overlapX >= MIN_VISIBLE_OVERLAP && overlapY >= MIN_VISIBLE_OVERLAP;
  });
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Charge et valide l'état sauvegardé ; ignore la position si l'écran a disparu. */
export function loadWindowState(
  userDataDir: string,
  displays: readonly DisplayWorkArea[],
): SavedWindowState | null {
  const file = windowStatePath(userDataDir);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf-8')) as Partial<SavedWindowState>;
    const width = isFiniteNum(raw.width)
      ? Math.max(MIN_WINDOW_WIDTH, Math.round(raw.width))
      : DEFAULT_WINDOW_WIDTH;
    const height = isFiniteNum(raw.height)
      ? Math.max(MIN_WINDOW_HEIGHT, Math.round(raw.height))
      : DEFAULT_WINDOW_HEIGHT;
    const base: SavedWindowState = {
      width,
      height,
      isMaximized: Boolean(raw.isMaximized),
      isFullScreen: Boolean(raw.isFullScreen),
    };
    if (isFiniteNum(raw.x) && isFiniteNum(raw.y)) {
      const x = Math.round(raw.x);
      const y = Math.round(raw.y);
      if (isPositionOnScreen(x, y, width, height, displays)) {
        return { ...base, x, y };
      }
    }
    return base;
  } catch {
    return null;
  }
}

/**
 * Enregistre la géométrie de la fenêtre avant sa fermeture (`close`, jamais `closed`).
 * Lorsque la fenêtre est maximisée, réduite ou en plein écran, on préserve les dimensions normales précédentes.
 */
export function saveWindowState(userDataDir: string, win: WindowLike): void {
  const file = windowStatePath(userDataDir);
  try {
    mkdirSync(dirname(file), { recursive: true });
    const maximized = win.isMaximized();
    const minimized = win.isMinimized();
    const fullScreen = win.isFullScreen();

    if (maximized || minimized || fullScreen) {
      let existing: SavedWindowState = {
        width: DEFAULT_WINDOW_WIDTH,
        height: DEFAULT_WINDOW_HEIGHT,
      };
      try {
        existing = { ...existing, ...(JSON.parse(readFileSync(file, 'utf-8')) as SavedWindowState) };
      } catch {
        /* aucun état préalable : on garde les valeurs par défaut */
      }
      const next: SavedWindowState = {
        ...existing,
        isMaximized: maximized,
        isFullScreen: fullScreen,
      };
      writeFileSync(file, JSON.stringify(next, null, 2));
      return;
    }

    const bounds = win.getBounds();
    const state: SavedWindowState = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(MIN_WINDOW_WIDTH, Math.round(bounds.width)),
      height: Math.max(MIN_WINDOW_HEIGHT, Math.round(bounds.height)),
      isMaximized: false,
      isFullScreen: false,
    };
    writeFileSync(file, JSON.stringify(state, null, 2));
  } catch {
    /* écriture disque non bloquante */
  }
}
