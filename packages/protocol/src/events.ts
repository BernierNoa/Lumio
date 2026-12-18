import { z } from 'zod';
import { ArtifactInfo } from './artifacts';
import { Id, McpServerStatusName, PermissionDecision, SessionStatus, TurnReason } from './common';
import { MEDIA_MAX_PER_MESSAGE, MediaRef } from './media';
import { MemoryCategory } from './memory';
import { RateLimitStatus, RateLimitWindow } from './usage';

/**
 * Événements d'agent (PLAN §6). Le format est commun à tous les adaptateurs : le renderer ne voit
 * jamais le format natif de Claude Code.
 *
 * `message.completed`, `tool.result` et `turn.completed` n'existent pas dans le SDK : ils sont
 * DÉRIVÉS par l'adaptateur (voir docs/spikes.md §2 et la table de mapping de PLAN §6).
 */
const base = {
  sessionId: Id,
  /** Numéro d'ordre par session, attribué par le core à la persistance (0, 1, 2…). */
  seq: z.number().int().nonnegative(),
  /** Horodatage ms epoch. */
  ts: z.number().int().nonnegative(),
};

const Usage = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative().optional(),
  cacheCreationTokens: z.number().int().nonnegative().optional(),
});

const PlanItem = z.object({
  content: z.string(),
  status: z.enum(['pending', 'in_progress', 'completed']),
  activeForm: z.string().optional(),
});

/** Charges utiles seules (sans sessionId/seq/ts) : ce que produit un adaptateur. */
export const eventPayloads = {
  'session.status': z.object({ status: SessionStatus }),
  'message.user': z.object({
    text: z.string(),
    media: z.array(MediaRef).max(MEDIA_MAX_PER_MESSAGE).optional(),
  }),
  'message.delta': z.object({ messageId: Id, text: z.string() }),
  'message.completed': z.object({ messageId: Id, text: z.string() }),
  'tool.call': z.object({ id: Id, name: z.string(), input: z.record(z.string(), z.unknown()) }),
  'tool.result': z.object({ id: Id, output: z.string(), isError: z.boolean() }),
  'permission.request': z.object({
    requestId: Id,
    tool: z.string(),
    input: z.record(z.string(), z.unknown()),
    /** Suggestions du SDK (PermissionUpdate[]), opaques pour le renderer ; renvoyées pour « toujours autoriser ». */
    suggestions: z.array(z.unknown()),
  }),
  'permission.response': z.object({
    requestId: Id,
    decision: PermissionDecision,
    message: z.string().optional(),
  }),
  'plan.update': z.object({ items: z.array(PlanItem) }),
  'turn.completed': z.object({
    reason: TurnReason,
    usage: Usage.optional(),
    durationMs: z.number().int().nonnegative(),
    costUsd: z.number().nonnegative().optional(),
    /** Modèle effectif utilisé pour ce tour (permet la ventilation par modèle même en cas de changement en cours de session). */
    model: z.string().min(1).max(120).optional(),
    /** Taille du contexte au dernier appel du modèle de ce tour (entrée + cache), en tokens. */
    contextTokens: z.number().int().nonnegative().optional(),
    /** Fenêtre de contexte du modèle (tokens), si connue. */
    contextWindow: z.number().int().positive().optional(),
  }),
  /** Conversation compactée (résumé) : à la demande ou automatiquement par le moteur. */
  'context.compacted': z.object({
    trigger: z.enum(['manual', 'auto']),
    preTokens: z.number().int().nonnegative(),
    postTokens: z.number().int().nonnegative().optional(),
  }),
  /** Limites de l'abonnement annoncées par le moteur (Claude : `rate_limit_event`). Pas d'élément de conversation. */
  'rate.limit': z.object({
    status: RateLimitStatus,
    windows: z.array(RateLimitWindow).max(20),
  }),
  /** État des serveurs MCP de la session (lancement, puis `system/init` du SDK). Jamais de secret. */
  'mcp.status': z.object({
    servers: z.array(
      z.object({
        name: z.string(),
        status: McpServerStatusName,
        error: z.string().optional(),
      }),
    ),
  }),
  /** Souvenir enregistré, modifié ou oublié pendant la session (pill discrète façon ChatGPT). */
  'memory.updated': z.object({
    action: z.enum(['added', 'updated', 'superseded', 'forgotten']),
    memoryId: Id,
    content: z.string(),
    category: MemoryCategory.optional(),
    source: z.enum(['mcp', 'auto_extract']),
    previousContent: z.string().optional(),
  }),
  /** Artéfact créé, mis à jour ou supprimé pendant la session (carte cliquable dans le fil de conversation). */
  'artifact.updated': z.object({
    action: z.enum(['created', 'updated', 'deleted']),
    artifact: ArtifactInfo,
  }),
  error: z.object({ code: z.string(), message: z.string() }),
} as const;

export type EventType = keyof typeof eventPayloads;

type Payloads = { [K in EventType]: z.infer<(typeof eventPayloads)[K]> };

/** Événement complet tel que persisté et envoyé aux clients. */
export type AgentEvent = {
  [K in EventType]: { type: K; sessionId: string; seq: number; ts: number } & Payloads[K];
}[EventType];

/** Événement brut émis par un adaptateur : le core ajoute sessionId, seq et ts. */
export type AgentEventDraft = {
  [K in EventType]: { type: K } & Payloads[K];
}[EventType];

const eventSchemas = (Object.keys(eventPayloads) as EventType[]).map((type) =>
  z.object({ type: z.literal(type), ...base }).extend(eventPayloads[type].shape),
);

export const AgentEventSchema = z.discriminatedUnion(
  'type',
  eventSchemas as unknown as [(typeof eventSchemas)[number], ...(typeof eventSchemas)[number][]],
) as unknown as z.ZodType<AgentEvent>;

export const AgentEventDraftSchema = z.discriminatedUnion(
  'type',
  (Object.keys(eventPayloads) as EventType[]).map((type) =>
    z.object({ type: z.literal(type) }).extend(eventPayloads[type].shape),
  ) as unknown as [z.ZodObject, ...z.ZodObject[]],
) as unknown as z.ZodType<AgentEventDraft>;
