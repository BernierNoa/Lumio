import { useSyncExternalStore } from 'react';

const KEY = 'lumio.rail.expanded';
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
let expanded = read();

/** Rail latéral déplié (icônes + noms) ou compact (icônes) ; le choix est mémorisé. */
export function toggleRail(): void {
  expanded = !expanded;
  try {
    window.localStorage.setItem(KEY, expanded ? '1' : '0');
  } catch {
    /* stockage indisponible : le choix vaut pour cette session */
  }
  for (const l of listeners) l();
}

export function useRailExpanded(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => expanded,
  );
}

/** Pastille d'activité d'une page : sessions qui attendent une réponse (prioritaire) ou qui travaillent. */
export function activityOf(
  sessions: ReadonlyArray<{ kind: string; status: string }>,
  route: string,
): { waiting: number; working: number } {
  const kind = route === 'chat' ? 'chat' : route === 'code' ? 'code' : null;
  if (!kind) return { waiting: 0, working: 0 };
  let waiting = 0;
  let working = 0;
  for (const s of sessions) {
    if (s.kind !== kind) continue;
    if (s.status === 'waiting') waiting += 1;
    else if (s.status === 'working') working += 1;
  }
  return { waiting, working };
}
