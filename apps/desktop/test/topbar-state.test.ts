// @vitest-environment jsdom
import { THEMES } from '@lumio/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, syncWindowChrome } from '../src/renderer/src/app/theme';
import { findShortcut } from '../src/renderer/src/shortcuts';
import {
  COMPACT_TOPBAR_HEIGHT,
  isTopBarCollapsed,
  setTopBarCollapsed,
  toggleTopBar,
} from '../src/renderer/src/shell/topbar-state';

describe('barre supérieure réductible', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setTopBarCollapsed(false);
    (window as unknown as { lumio?: { setWindowTheme?: ReturnType<typeof vi.fn> } }).lumio = {
      setWindowTheme: vi.fn(),
    };
    applyTheme('neon', false);
    vi.mocked(window.lumio.setWindowTheme!).mockClear();
  });

  afterEach(() => {
    setTopBarCollapsed(false);
  });

  it('bascule, persiste dans localStorage et synchronise titleBarHeight', () => {
    expect(isTopBarCollapsed()).toBe(false);

    toggleTopBar();
    expect(isTopBarCollapsed()).toBe(true);
    expect(window.localStorage.getItem('lumio.topbar.collapsed')).toBe('1');

    syncWindowChrome();
    expect(window.lumio.setWindowTheme).toHaveBeenCalledWith({
      backgroundColor: THEMES.neon.tokens.bg,
      titleBarColor: THEMES.neon.tokens.bg,
      symbolColor: THEMES.neon.tokens.fg2,
      titleBarHeight: COMPACT_TOPBAR_HEIGHT,
    });

    vi.mocked(window.lumio.setWindowTheme!).mockClear();
    toggleTopBar();
    expect(isTopBarCollapsed()).toBe(false);
    expect(window.localStorage.getItem('lumio.topbar.collapsed')).toBe('0');

    syncWindowChrome();
    expect(window.lumio.setWindowTheme).toHaveBeenCalledWith({
      backgroundColor: THEMES.neon.tokens.bg,
      titleBarColor: THEMES.neon.tokens.bg,
      symbolColor: THEMES.neon.tokens.fg2,
    });
  });

  it('associe le raccourci global Ctrl+Maj+H à topbar', () => {
    const match = findShortcut({
      key: 'H',
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
      altKey: false,
    });
    expect(match?.id).toBe('topbar');
  });
});
