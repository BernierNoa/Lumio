import { useStore } from 'zustand';
import { useRuntime } from '../chat/runtime';
import type { WorkflowsUiState } from './workflows-controller';

export function useWorkflows<T>(selector: (s: WorkflowsUiState) => T): T {
  return useStore(useRuntime().workflows.store, selector);
}
