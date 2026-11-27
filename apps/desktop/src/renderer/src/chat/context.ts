import type { AgentEvent } from '@lumio/protocol';

/** Fenêtre par défaut quand le moteur ne la donne pas (modèles Claude actuels). */
export const DEFAULT_CONTEXT_WINDOW = 200_000;
/** À partir de cette part de la fenêtre, la compaction est conseillée. */
export const COMPACT_ADVICE_RATIO = 0.6;

export interface ContextUsage {
  /** Tokens envoyés au modèle au dernier appel (taille de la conversation). */
  tokens: number;
  window: number;
  ratio: number;
  /** Coût cumulé de la session, en dollars (équivalent API, indicatif). */
  costUsd: number;
  /** Tokens d'entrée lus depuis le cache sur l'ensemble des tours (part économisée). */
  cacheRead: number;
  /** Tokens d'entrée facturés plein tarif (création de cache comprise) sur l'ensemble des tours. */
  freshInput: number;
  outputTokens: number;
  turns: number;
}

/**
 * Consommation d'une session dérivée de ses événements : taille du contexte au dernier tour (ou après la dernière
 * compaction), et totaux. `null` tant qu'aucun tour n'a donné de mesure.
 */
export function contextUsage(events: readonly AgentEvent[] | undefined): ContextUsage | null {
  if (!events?.length) return null;
  let tokens: number | undefined;
  let window = DEFAULT_CONTEXT_WINDOW;
  let costUsd = 0;
  let cacheRead = 0;
  let freshInput = 0;
  let outputTokens = 0;
  let turns = 0;
  for (const e of events) {
    if (e.type === 'context.compacted') {
      tokens = e.postTokens ?? Math.round(e.preTokens * 0.1);
    } else if (e.type === 'turn.completed') {
      if (e.contextTokens !== undefined) tokens = e.contextTokens;
      if (e.contextWindow) window = e.contextWindow;
      costUsd += e.costUsd ?? 0;
      if (e.usage) {
        turns++;
        cacheRead += e.usage.cacheReadTokens ?? 0;
        freshInput += e.usage.inputTokens + (e.usage.cacheCreationTokens ?? 0);
        outputTokens += e.usage.outputTokens;
      }
    }
  }
  if (tokens === undefined) return null;
  return {
    tokens,
    window,
    ratio: Math.min(1, tokens / window),
    costUsd,
    cacheRead,
    freshInput,
    outputTokens,
    turns,
  };
}

/** 12 345 → « 12,3 k » ; 1 234 567 → « 1,23 M ». */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000)
    return `${(n / 1000).toLocaleString('fr-FR', { maximumFractionDigits: n < 10_000 ? 1 : 0 })} k`;
  return `${(n / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} M`;
}
