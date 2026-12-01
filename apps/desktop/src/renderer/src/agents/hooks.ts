import { useMemo } from 'react';
import { useStore } from 'zustand';
import { useRuntime } from '../chat/runtime';
import type { AgentsUiState } from './agents-controller';

export function useAgents<T>(selector: (s: AgentsUiState) => T): T {
  return useStore(useRuntime().agents.store, selector);
}

/** Identifiants des conversations d'agents (exclues du Chat, comptées dans la page Agents). */
export function useAgentSessionIds(): ReadonlySet<string> {
  const agents = useAgents((s) => s.agents);
  return useMemo(
    () => new Set(Object.values(agents).flatMap((a) => (a.sessionId ? [a.sessionId] : []))),
    [agents],
  );
}
