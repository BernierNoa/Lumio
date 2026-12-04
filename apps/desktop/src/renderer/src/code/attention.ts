import type { SessionInfo } from '@lumio/protocol';

/**
 * Sessions de code qui viennent de passer en « attend une permission » alors que tu ne les regardes pas
 * (autre session sélectionnée, autre onglet, ou fenêtre sans focus) → à signaler.
 */
export function newlyWaiting(
  prev: Record<string, SessionInfo>,
  next: Record<string, SessionInfo>,
  ctx: {
    selectedCodeId?: string | null;
    /** Sessions actuellement visibles à l'écran (tous les volets côte à côte). */
    visibleCodeIds?: ReadonlySet<string>;
    onCodeTab: boolean;
    windowFocused: boolean;
  },
): SessionInfo[] {
  const out: SessionInfo[] = [];
  for (const s of Object.values(next)) {
    if (s.kind !== 'code' || s.status !== 'waiting') continue;
    if (prev[s.id]?.status === 'waiting') continue;
    const visible = ctx.visibleCodeIds
      ? ctx.visibleCodeIds.has(s.id)
      : ctx.selectedCodeId === s.id;
    const watching = ctx.onCodeTab && ctx.windowFocused && visible;
    if (!watching) out.push(s);
  }
  return out;
}

export type SessionIndicator = 'running' | 'waiting' | 'done' | 'error' | 'idle';

/** Indicateur d'état affiché dans la liste : en cours, attend une permission, terminée, erreur. */
export function indicatorOf(s: Pick<SessionInfo, 'status' | 'preview'>): SessionIndicator {
  if (s.status === 'working') return 'running';
  if (s.status === 'waiting') return 'waiting';
  if (s.status === 'error') return 'error';
  return s.preview ? 'done' : 'idle';
}

export const INDICATOR_LABEL: Record<SessionIndicator, string> = {
  running: 'En cours',
  waiting: 'Attend ta réponse',
  done: 'Terminée',
  error: 'Erreur',
  idle: 'Nouvelle',
};
