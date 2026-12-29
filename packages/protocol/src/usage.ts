import { z } from 'zod';
import { Id, Provider, SessionKind } from './common';

/**
 * Tableau de bord des quotas (Phase 13) : consommation agrégée depuis les `turn.completed` du journal et
 * dernières limites de l'abonnement annoncées par le moteur (`rate.limit`).
 */

/** Fenêtre de limite de l'abonnement Claude (`five_hour`, `seven_day`, `seven_day_opus`…). */
export const RateLimitWindowId = z.string().min(1).max(64);

export const RateLimitStatus = z.enum(['allowed', 'allowed_warning', 'rejected']);
export type RateLimitStatus = z.infer<typeof RateLimitStatus>;

export const RateLimitWindow = z.object({
  window: RateLimitWindowId,
  /** Part consommée de la fenêtre, de 0 à 1 (absente si le moteur ne la donne pas). */
  utilization: z.number().min(0).max(10).optional(),
  /** Remise à zéro (ms epoch). */
  resetsAt: z.number().int().nonnegative().optional(),
  status: RateLimitStatus.optional(),
});
export type RateLimitWindow = z.infer<typeof RateLimitWindow>;

export const UsageTotals = z.object({
  turns: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  cacheCreationTokens: z.number().int().nonnegative(),
  /** Équivalent API indiqué par le moteur (indicatif : l'abonnement ne facture pas au token). */
  costUsd: z.number().nonnegative(),
});
export type UsageTotals = z.infer<typeof UsageTotals>;

export const UsageLimitSource = z.enum(['event', 'codex_rollout', 'cli_probe']);
export type UsageLimitSource = z.infer<typeof UsageLimitSource>;

export const UsageLimit = RateLimitWindow.extend({
  provider: Provider,
  /** Date de l'annonce par le moteur (ms epoch). */
  updatedAt: z.number().int().nonnegative(),
  /** La fenêtre est déjà remise à zéro : la valeur affichée n'est plus à jour. */
  expired: z.boolean(),
  /** Origine de la mesure (événement de session, rollout local Codex ou sonde CLI manuelle). */
  source: UsageLimitSource.optional(),
  /** Libellé complémentaire (ex. nom de modèle ou de pool annoncé par le CLI). */
  label: z.string().max(80).optional(),
});
export type UsageLimit = z.infer<typeof UsageLimit>;

/** Dernière interrogation d'un CLI qui n'annonce pas ses limites lui-même (Antigravity, OpenCode Go). */
export const QuotaProbe = z.object({
  provider: Provider,
  at: z.number().int().nonnegative(),
  ok: z.boolean(),
  /** Raison lisible de l'échec (jamais de secret). */
  error: z.string().max(200).optional(),
});
export type QuotaProbe = z.infer<typeof QuotaProbe>;

export const UsageByModel = UsageTotals.extend({
  provider: Provider,
  /** Identifiant du modèle, ou null si inconnu (anciennes sessions sans modèle enregistré). */
  model: z.string().nullable(),
});
export type UsageByModel = z.infer<typeof UsageByModel>;

/** Consommation locale mesurée sur les fenêtres glissantes 5 h et 7 jours pour un CLI. */
export const ProviderRollingUsage = z.object({
  provider: Provider,
  fiveHour: UsageTotals,
  sevenDay: UsageTotals,
});
export type ProviderRollingUsage = z.infer<typeof ProviderRollingUsage>;

export const UsageSummary = z.object({
  /** Début de la période (ms epoch, minuit local du premier jour). */
  since: z.number().int().nonnegative(),
  days: z.number().int().positive(),
  /** Filtre CLI actif (`null` = tous les CLI confondus). */
  provider: Provider.nullable(),
  totals: UsageTotals,
  /** Un élément par jour de la période, du plus ancien au plus récent (jours vides compris). */
  byDay: z.array(UsageTotals.extend({ day: z.string() })),
  byProvider: z.array(UsageTotals.extend({ provider: Provider })),
  byModel: z.array(UsageByModel),
  /** `projectId: null` : conversations du Chat (ou sessions dont le projet a été retiré). */
  byProject: z.array(UsageTotals.extend({ projectId: Id.nullable(), name: z.string() })),
  topSessions: z.array(
    UsageTotals.extend({
      sessionId: Id,
      title: z.string(),
      kind: SessionKind,
      provider: Provider,
      model: z.string().nullable(),
      projectId: Id.nullable(),
    }),
  ),
  /** Tokens mesurés localement sur les 5 dernières heures et les 7 derniers jours par CLI. */
  rollingByProvider: z.array(ProviderRollingUsage),
  limits: z.array(UsageLimit),
  /** Absents si le cœur est plus ancien que l'interface. */
  probes: z.array(QuotaProbe).optional(),
  probing: z.boolean().optional(),
});
export type UsageSummary = z.infer<typeof UsageSummary>;

/** Recherche globale (Phase 13) : titres des sessions et messages (utilisateur et réponses complètes). */
export const SearchHit = z.object({
  sessionId: Id,
  kind: SessionKind,
  title: z.string(),
  projectId: Id.nullable(),
  archived: z.boolean(),
  /** `title` : le titre correspond ; `message` : un message de la session. */
  source: z.enum(['title', 'message']),
  /** Numéro de l'événement trouvé (absent pour un titre). */
  seq: z.number().int().nonnegative().optional(),
  role: z.enum(['user', 'assistant']).optional(),
  /** Extrait ; les passages trouvés sont entre `\u0002` et `\u0003`. */
  snippet: z.string(),
  ts: z.number().int().nonnegative(),
});
export type SearchHit = z.infer<typeof SearchHit>;

/** Délimiteurs des passages trouvés dans `SearchHit.snippet`. */
export const SEARCH_MARK_START = '\u0002';
export const SEARCH_MARK_END = '\u0003';
