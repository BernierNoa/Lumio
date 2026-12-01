import type { UpdateState } from '@lumio/protocol';

/** Évènements d'electron-updater, ramenés à ce dont l'état a besoin. */
export type UpdateEvent =
  | { type: 'checking' }
  | { type: 'available'; version: string }
  | { type: 'progress'; percent: number }
  | { type: 'none'; at: number }
  | { type: 'downloaded'; version: string }
  | { type: 'error'; message: string; at: number };

/** Transition pure de l'état de mise à jour (testée sans Electron). Une version prête n'est jamais écrasée. */
export function reduceUpdate(prev: UpdateState, ev: UpdateEvent): UpdateState {
  if (prev.state === 'ready' && ev.type !== 'downloaded') return prev;
  switch (ev.type) {
    case 'checking':
      return prev.state === 'downloading' ? prev : { state: 'checking' };
    case 'available':
      return { state: 'downloading', version: ev.version, percent: 0 };
    case 'progress':
      return prev.state === 'downloading'
        ? { ...prev, percent: Math.max(0, Math.min(100, Math.round(ev.percent))) }
        : prev;
    case 'none':
      return { state: 'idle', checkedAt: ev.at };
    case 'downloaded':
      return { state: 'ready', version: ev.version };
    case 'error':
      return { state: 'error', message: ev.message, checkedAt: ev.at };
  }
}

/** Délai avant la nouvelle tentative : rapide au début (réseau pas encore prêt), puis espacé. */
export const retryDelayMs = (failures: number): number =>
  Math.min(60_000 * 2 ** Math.max(0, failures - 1), 30 * 60_000);
