import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  isPositionOnScreen,
  loadWindowState,
  saveWindowState,
  windowStatePath,
  type DisplayWorkArea,
  type WindowLike,
} from '../src/main/window-state';

const MAIN_DISPLAY: DisplayWorkArea = { x: 0, y: 0, width: 1920, height: 1080 };
const SECOND_DISPLAY: DisplayWorkArea = { x: 1920, y: 0, width: 1920, height: 1080 };

function fakeWin(
  bounds: { x: number; y: number; width: number; height: number },
  flags: { maximized?: boolean; minimized?: boolean; fullScreen?: boolean } = {},
): WindowLike {
  return {
    getBounds: () => bounds,
    isMaximized: () => Boolean(flags.maximized),
    isMinimized: () => Boolean(flags.minimized),
    isFullScreen: () => Boolean(flags.fullScreen),
  };
}

describe('mémorisation de la fenêtre Electron', () => {
  const dirs: string[] = [];
  const tempDir = () => {
    const d = mkdtempSync(join(tmpdir(), 'lumio-win-state-'));
    dirs.push(d);
    return d;
  };

  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('sauvegarde puis restaure position et dimensions sur écran visible', () => {
    const dir = tempDir();
    saveWindowState(dir, fakeWin({ x: 120, y: 80, width: 1440, height: 900 }));
    expect(loadWindowState(dir, [MAIN_DISPLAY])).toEqual({
      x: 120,
      y: 80,
      width: 1440,
      height: 900,
      isMaximized: false,
      isFullScreen: false,
    });
  });

  it('ignore la position hors écran après déconnexion d’un second moniteur tout en gardant la taille', () => {
    const dir = tempDir();
    saveWindowState(dir, fakeWin({ x: 2100, y: 100, width: 1400, height: 860 }));
    expect(loadWindowState(dir, [MAIN_DISPLAY, SECOND_DISPLAY])?.x).toBe(2100);
    const restored = loadWindowState(dir, [MAIN_DISPLAY]);
    expect(restored).toEqual({
      width: 1400,
      height: 860,
      isMaximized: false,
      isFullScreen: false,
    });
  });

  it('préserve les dimensions normales quand la fenêtre se ferme maximisée', () => {
    const dir = tempDir();
    saveWindowState(dir, fakeWin({ x: 140, y: 60, width: 1360, height: 820 }));
    saveWindowState(dir, fakeWin({ x: 0, y: 0, width: 1920, height: 1080 }, { maximized: true }));
    expect(loadWindowState(dir, [MAIN_DISPLAY])).toEqual({
      x: 140,
      y: 60,
      width: 1360,
      height: 820,
      isMaximized: true,
      isFullScreen: false,
    });
  });

  it('applique les minimums et tolère un fichier JSON corrompu', () => {
    const dir = tempDir();
    saveWindowState(dir, fakeWin({ x: 10, y: 10, width: 400, height: 300 }));
    const clamped = loadWindowState(dir, [MAIN_DISPLAY]);
    expect(clamped?.width).toBe(MIN_WINDOW_WIDTH);
    expect(clamped?.height).toBe(MIN_WINDOW_HEIGHT);

    writeFileSync(windowStatePath(dir), '{broken json');
    expect(loadWindowState(dir, [MAIN_DISPLAY])).toBeNull();
    expect(DEFAULT_WINDOW_WIDTH).toBeGreaterThanOrEqual(MIN_WINDOW_WIDTH);
    expect(DEFAULT_WINDOW_HEIGHT).toBeGreaterThanOrEqual(MIN_WINDOW_HEIGHT);
  });

  it('isPositionOnScreen exige au moins 100 px de recouvrement visible', () => {
    expect(isPositionOnScreen(1850, 0, 1000, 700, [MAIN_DISPLAY])).toBe(false);
    expect(isPositionOnScreen(1800, 0, 1000, 700, [MAIN_DISPLAY])).toBe(true);
  });
});
