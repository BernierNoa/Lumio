import type { AgentEvent, RateLimitWindow } from '@lumio/protocol';
import { classifyError } from './errors';

/** Marge ajoutée à l'heure de remise à zéro annoncée (horloges et arrondis du fournisseur). */
export const QUOTA_RESET_MARGIN_MS = 60_000;
/** Sans heure annoncée : nouvel essai après ce délai. */
export const QUOTA_UNKNOWN_RETRY_MS = 30 * 60_000;
/** Service surchargé (et non quota épuisé) : nouvel essai rapide, chez le même fournisseur. */
export const OVERLOADED_RETRY_MS = 5 * 60_000;

export interface QuotaFailure {
  /** Heure annoncée de remise à zéro (ms), ou `null` si le fournisseur n'en donne pas. */
  resetsAt: number | null;
  /** Surcharge passagère du service : l'abonnement n'est pas épuisé. */
  transient: boolean;
}

/** Remise à zéro la plus tardive parmi les fenêtres refusées : avant elle, tout nouvel essai échouerait. */
export function latestReset(windows: readonly RateLimitWindow[], now: number): number | null {
  const resets = windows
    .filter((w) => w.status === 'rejected' && w.resetsAt !== undefined && w.resetsAt > now)
    .map((w) => w.resetsAt!);
  return resets.length ? Math.max(...resets) : null;
}

/** Événements du dernier tour (à partir du dernier message de l'utilisateur). */
function lastTurn(events: readonly AgentEvent[]): readonly AgentEvent[] {
  for (let i = events.length - 1; i >= 0; i--)
    if (events[i]!.type === 'message.user') return events.slice(i);
  return events;
}

/** Le dernier tour a-t-il échoué à cause d'une limite d'usage ? `null` pour toute autre erreur. */
export function quotaFailureOf(events: readonly AgentEvent[], now: number): QuotaFailure | null {
  let message: string | null = null;
  let limited = false;
  const windows = new Map<string, RateLimitWindow>();
  for (const e of lastTurn(events)) {
    if (e.type === 'rate.limit') for (const w of e.windows) windows.set(w.window, w);
    else if (e.type === 'error') {
      message = e.message;
      if (e.code === 'rate_limit' || classifyError(e.message) === 'rate_limit') limited = true;
    }
  }
  const rejected = [...windows.values()].some(
    (w) => w.status === 'rejected' && (w.resetsAt === undefined || w.resetsAt > now),
  );
  // Une fenêtre refusée explique un échec sans message ; une erreur de connexion ou de réseau reste ce qu'elle est.
  if (!limited && !(rejected && (message === null || classifyError(message) === undefined)))
    return null;
  return {
    resetsAt: latestReset([...windows.values()], now),
    transient: !rejected && /overloaded|\b529\b/i.test(message ?? ''),
  };
}

/** Dernier tour commencé mais jamais terminé (cœur arrêté ou moteur planté en plein travail). */
export function turnUnfinished(events: readonly AgentEvent[]): boolean {
  const turn = lastTurn(events);
  return turn[0]?.type === 'message.user' && !turn.some((e) => e.type === 'turn.completed');
}

/** Message envoyé au fournisseur qui prend le relais : la dernière demande, à terminer. */
export function relayPrompt(kind: 'chat' | 'code', lastRequest: string): string {
  if (kind === 'chat') return lastRequest;
  return (
    'Tu prends le relais d’un autre agent, arrêté par la limite d’usage de son abonnement. Une partie du travail est ' +
    'peut-être déjà faite dans ce dossier : regarde d’abord `git status` et `git diff`, puis termine la demande sans ' +
    `repartir de zéro.\n\nDemande à terminer :\n${lastRequest}`
  );
}
