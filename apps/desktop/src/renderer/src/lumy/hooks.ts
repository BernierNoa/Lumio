import { useMemo } from 'react';
import { useStore } from 'zustand';
import { useRuntime } from '../chat/runtime';
import type { LumyState } from './lumy-controller';

export function useLumy<T>(selector: (s: LumyState) => T): T {
  return useStore(useRuntime().lumy.store, selector);
}

/** Identifiants des conversations de Lumy (exclues du Chat et de la liste des conversations). */
export function useLumySessionIds(): ReadonlySet<string> {
  const ids = useLumy((s) => s.snapshot?.sessionIds);
  return useMemo(() => new Set(ids ?? []), [ids]);
}

/** Pastille de navigation : validations + messages non lus, et activité en cours. */
export function useLumyBadge(): { waiting: number; working: boolean } {
  const waiting = useLumy((s) =>
    s.snapshot ? s.snapshot.pendingApprovalsCount + s.snapshot.unreadCount : 0,
  );
  const working = useLumy((s) => s.snapshot?.status === 'working');
  return useMemo(() => ({ waiting, working }), [waiting, working]);
}
