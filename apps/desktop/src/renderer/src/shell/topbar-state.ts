import { useSyncExternalStore } from 'react';

const KEY = 'lumio.topbar.collapsed';
export const COMPACT_TOPBAR_HEIGHT = 28;
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

let collapsed = read();

export function isTopBarCollapsed(): boolean {
  return collapsed;
}

export function setTopBarCollapsed(next: boolean): void {
  if (collapsed === next) return;
  collapsed = next;
  try {
    window.localStorage.setItem(KEY, collapsed ? '1' : '0');
  } catch {
    /* stockage local indisponible */
  }
  for (const l of listeners) l();
}

export function toggleTopBar(): void {
  setTopBarCollapsed(!collapsed);
}

export function useTopBarCollapsed(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => collapsed,
  );
}
