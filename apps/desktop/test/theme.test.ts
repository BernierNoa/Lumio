// @vitest-environment jsdom
import { ThemeId } from '@lumio/protocol';
import { THEME_IDS, THEME_LIST, THEMES } from '@lumio/ui';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyTheme,
  getResolvedTheme,
  previewTheme,
  readCachedTheme,
  subscribeTheme,
} from '../src/renderer/src/app/theme';

describe('thèmes visuels de Lumio', () => {
  beforeEach(() => {
    applyTheme('neon', false);
    window.localStorage.clear();
    delete document.documentElement.dataset['theme'];
    (window as unknown as { lumio?: { setWindowTheme?: ReturnType<typeof vi.fn> } }).lumio = {
      setWindowTheme: vi.fn(),
    };
  });

  it('les identifiants de thèmes de @lumio/protocol, @lumio/ui et theme.css sont alignés', () => {
    expect([...ThemeId.options]).toEqual([...THEME_IDS]);
    const css = readFileSync(
      resolve(import.meta.dirname, '../../../packages/ui/src/theme.css'),
      'utf8',
    );
    for (const theme of THEME_LIST) {
      if (theme.id !== 'neon') {
        expect(css).toContain(`:root[data-theme='${theme.id}']`);
      }
    }
  });

  it('applyTheme applique data-theme, met en cache, notifie les abonnés et synchronise la fenêtre', () => {
    const spy = vi.fn();
    const off = subscribeTheme(spy);
    const resolved = applyTheme('editorial');
    expect(resolved).toBe('editorial');
    expect(document.documentElement.dataset['theme']).toBe('editorial');
    expect(readCachedTheme()).toBe('editorial');
    expect(getResolvedTheme().id).toBe('editorial');
    expect(getResolvedTheme().shiki).toBe('github-light');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(window.lumio.setWindowTheme).toHaveBeenCalledWith({
      backgroundColor: THEMES.editorial.tokens.bg,
      titleBarColor: THEMES.editorial.tokens.panel2,
      symbolColor: THEMES.editorial.tokens.fg2,
    });
    off();
  });

  it('previewTheme applique temporairement sans écraser le cache localStorage', () => {
    applyTheme('neon');
    expect(previewTheme('cyber')).toBe('cyber');
    expect(document.documentElement.dataset['theme']).toBe('cyber');
    expect(readCachedTheme()).toBe('neon');
  });

  it('readCachedTheme retombe sur neon si un thème supprimé était en cache', () => {
    window.localStorage.setItem('lumio:theme', 'obsidian');
    expect(readCachedTheme()).toBe('neon');
  });

  it('system suit prefers-color-scheme (clair → editorial, sombre → neon)', () => {
    const mockMatch = (dark: boolean) => {
      window.matchMedia = vi.fn().mockReturnValue({
        matches: dark,
        addEventListener: vi.fn(),
      }) as unknown as typeof window.matchMedia;
    };
    mockMatch(false);
    expect(applyTheme('system')).toBe('editorial');
    expect(document.documentElement.dataset['theme']).toBe('editorial');

    mockMatch(true);
    expect(applyTheme('system')).toBe('neon');
    expect(document.documentElement.dataset['theme']).toBe('neon');
  });
});
