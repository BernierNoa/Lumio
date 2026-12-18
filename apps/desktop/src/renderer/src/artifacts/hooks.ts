import { useStore } from 'zustand';
import { useRuntime } from '../chat/runtime';
import type { ArtifactsUiState } from './artifacts-controller';

export function useArtifacts<T>(selector: (s: ArtifactsUiState) => T): T {
  return useStore(useRuntime().artifacts.store, selector);
}
