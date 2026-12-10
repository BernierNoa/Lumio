import { useStore } from 'zustand';
import { useRuntime } from '../chat/runtime';
import type { WorkflowsUiState } from './workflows-controller';

export function useWorkflows<T>(selector: (s: WorkflowsUiState) => T): T {
  return useStore(useRuntime().workflows.store, selector);
}

/** Nombre total d'exécutions qui attendent une validation humaine (badge de l'onglet Workflows). */
export function usePendingApprovals(): number {
  return useWorkflows((s) =>
    Object.values(s.workflows).reduce((n, w) => n + (w.pendingApprovals ?? 0), 0),
  );
}
