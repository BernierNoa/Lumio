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

/**
 * Pastille d'activité d'une page : sessions qui attendent une réponse (prioritaire) ou qui travaillent. Les
 * conversations d'agents (`agentSessions`) comptent pour la page Agents, pas pour le Chat. Les conversations
 * Lumy (`lumySessions`) sont suivies par leur propre pastille et exclues de Chat, Code et Agents.
 */
export function activityOf(
  sessions: ReadonlyArray<{ id?: string; kind: string; status: string }>,
  route: string,
  agentSessions: ReadonlySet<string> = new Set(),
  lumySessions: ReadonlySet<string> = new Set(),
): { waiting: number; working: number } {
  if (route !== 'chat' && route !== 'agents' && route !== 'code') return { waiting: 0, working: 0 };
  let waiting = 0;
  let working = 0;
  for (const s of sessions) {
    const id = s.id ?? '';
    if (lumySessions.has(id)) continue;
    // Une conversation d'agent (chat ou code) compte pour la page Agents, jamais pour le Chat ni le Code.
    const isAgent = agentSessions.has(id);
    if (route === 'agents' ? !isAgent : isAgent || s.kind !== route) continue;
    if (s.status === 'waiting') waiting += 1;
    else if (s.status === 'working') working += 1;
  }
  return { waiting, working };
}
