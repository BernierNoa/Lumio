import {
  THEMES,
  isThemeId,
  resolveThemeId,
  type ConcreteThemeId,
  type ThemeDefinition,
  type ThemeId,
} from '@lumio/ui';
import { useSyncExternalStore } from 'react';
import { xtermHost } from '../code/terminal-registry';
import { COMPACT_TOPBAR_HEIGHT, isTopBarCollapsed } from '../shell/topbar-state';

const STORAGE_KEY = 'lumio:theme';

let selectedTheme: ThemeId = 'neon';
let resolvedTheme: ConcreteThemeId = 'neon';
const listeners = new Set<() => void>();
let mediaBound = false;
let windowSynced = false;
let transitionTimer: ReturnType<typeof setTimeout> | undefined;

function pulseThemeTransition(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.add('theme-transitioning');
  if (transitionTimer) clearTimeout(transitionTimer);
  transitionTimer = setTimeout(() => {
    root.classList.remove('theme-transitioning');
  }, 220);
}

export function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function readCachedTheme(): ThemeId {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return isThemeId(raw) ? raw : 'neon';
  } catch {
    return 'neon';
  }
}

export function writeCachedTheme(theme: ThemeId): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    /* stockage local indisponible */
  }
}

function notify(): void {
  for (const l of listeners) l();
}

export function syncWindowChrome(def: ThemeDefinition = THEMES[resolvedTheme]): void {
  if (typeof window === 'undefined') return;
  const compact = isTopBarCollapsed();
  window.lumio?.setWindowTheme?.({
    backgroundColor: def.tokens.bg,
    titleBarColor: def.tokens.bg,
    symbolColor: def.tokens.fg2,
    ...(compact ? { titleBarHeight: COMPACT_TOPBAR_HEIGHT } : {}),
  });
}

function applyResolved(id: ConcreteThemeId): void {
  const def = THEMES[id];
  const changed = resolvedTheme !== id;
  resolvedTheme = id;
  if (typeof document !== 'undefined') {
    document.documentElement.dataset['theme'] = id;
    // Barre d'adresse / d'état du navigateur mobile (interface web) aux couleurs du thème.
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', def.tokens.panel2);
  }
  xtermHost.refreshTheme();
  if (typeof window !== 'undefined' && (changed || !windowSynced)) {
    windowSynced = true;
    syncWindowChrome(def);
  }
  if (changed) notify();
}

/** Applique immédiatement un thème (`system` suit la préférence clair/sombre de l'OS). */
export function applyTheme(theme: ThemeId, persistCache = true): ConcreteThemeId {
  selectedTheme = theme;
  if (persistCache) writeCachedTheme(theme);
  const next = resolveThemeId(theme, systemPrefersDark());
  if (next !== resolvedTheme && typeof document !== 'undefined' && windowSynced) {
    pulseThemeTransition();
  }
  applyResolved(next);
  return next;
}

/** Prévisualise un thème sans le persister (ex. survol d'une carte dans Apparence). */
export function previewTheme(theme: ThemeId): ConcreteThemeId {
  const next = resolveThemeId(theme, systemPrefersDark());
  if (next !== resolvedTheme) pulseThemeTransition();
  applyResolved(next);
  return next;
}

/** Initialisation synchrone avant le premier rendu React pour éviter tout flash de couleur. */
export function initTheme(): void {
  applyTheme(readCachedTheme(), false);
  if (mediaBound || typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return;
  mediaBound = true;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (selectedTheme === 'system') applyResolved(resolveThemeId('system', mq.matches));
  };
  mq.addEventListener?.('change', onChange);
}

export function getResolvedTheme(): ThemeDefinition {
  return THEMES[resolvedTheme];
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Hook léger donnant la définition du thème actif (utilisé par Shiki, Design, Apparence). */
export function useResolvedTheme(): ThemeDefinition {
  return useSyncExternalStore(subscribeTheme, getResolvedTheme, getResolvedTheme);
}
