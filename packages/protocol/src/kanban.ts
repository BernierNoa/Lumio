import { z } from 'zod';
import { Effort, Id, Provider } from './common';

export const KanbanColumn = z.enum(['todo', 'in_progress', 'review', 'done']);
export type KanbanColumn = z.infer<typeof KanbanColumn>;

export const KanbanPriority = z.enum(['low', 'medium', 'high']);
export type KanbanPriority = z.infer<typeof KanbanPriority>;

export const KanbanVerifyStatus = z.enum(['none', 'running', 'passed', 'failed']);
export type KanbanVerifyStatus = z.infer<typeof KanbanVerifyStatus>;

/** Relecture par un autre modèle. `changes` : remarques bloquantes restantes ; `failed` : relecture non faite. */
export const KanbanReviewStatus = z.enum(['none', 'running', 'approved', 'changes', 'failed']);
export type KanbanReviewStatus = z.infer<typeof KanbanReviewStatus>;

export const KanbanTaskSource = z.enum(['manual', 'github_issue']);
export type KanbanTaskSource = z.infer<typeof KanbanTaskSource>;

export const KanbanCiStatus = z.enum(['none', 'pending', 'passed', 'failed']);
export type KanbanCiStatus = z.infer<typeof KanbanCiStatus>;

export const KanbanCiCheck = z.object({
  name: z.string(),
  state: z.string(),
  bucket: z.enum(['pass', 'fail', 'pending', 'skipping', 'cancel']).optional(),
  link: z.string().optional(),
});
export type KanbanCiCheck = z.infer<typeof KanbanCiCheck>;

export const KanbanCiResult = z.object({
  taskId: Id,
  prUrl: z.string(),
  status: KanbanCiStatus,
  summary: z.string(),
  checks: z.array(KanbanCiCheck),
});
export type KanbanCiResult = z.infer<typeof KanbanCiResult>;

export const KanbanTaskInfo = z.object({
  id: Id,
  projectId: Id,
  title: z.string().min(1).max(300),
  description: z.string().max(40_000),
  column: KanbanColumn,
  priority: KanbanPriority,
  position: z.number().int(),
  provider: Provider.nullable(),
  model: z.string().nullable(),
  effort: Effort.nullable(),
  sessionId: Id.nullable(),
  worktreeBranch: z.string().nullable(),
  prUrl: z.string().nullable(),
  verifyStatus: KanbanVerifyStatus,
  verifyOutput: z.string().nullable(),
  retryCount: z.number().int().nonnegative(),
  maxRetries: z.number().int().min(0).max(10),
  source: KanbanTaskSource,
  externalRef: z.string().nullable(),
  /** Tâche en pause (quota épuisé, cœur redémarré) : reprise possible à partir de cette heure. */
  resumeAt: z.number().int().nullable().default(null),
  /** Fournisseur qui a pris le relais de celui demandé, dont la limite était atteinte. */
  relayProvider: Provider.nullable().default(null),
  reviewStatus: KanbanReviewStatus.default('none'),
  /** Avis du relecteur, ou raison pour laquelle la relecture n'a pas eu lieu. */
  reviewOutput: z.string().nullable().default(null),
  /** Relectures déjà faites depuis le lancement de la tâche. */
  reviewCount: z.number().int().nonnegative().default(0),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type KanbanTaskInfo = z.infer<typeof KanbanTaskInfo>;

export const KanbanTaskPatch = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().max(40_000).optional(),
    priority: KanbanPriority.optional(),
    provider: Provider.nullable().optional(),
    model: z.string().min(1).max(200).nullable().optional(),
    effort: Effort.nullable().optional(),
    maxRetries: z.number().int().min(0).max(10).optional(),
    prUrl: z.string().max(2048).nullable().optional(),
    externalRef: z.string().max(120).nullable().optional(),
  })
  .strict();
export type KanbanTaskPatch = z.infer<typeof KanbanTaskPatch>;

export const KanbanQueueConfig = z.object({
  projectId: Id,
  verifyCommand: z.string().max(1000).nullable(),
  maxConcurrentTasks: z.number().int().min(1).max(4),
  queueActive: z.boolean(),
  webhookConfigured: z.boolean(),
  /** Fournisseur qui relit chaque tâche avant « À relire » ; null = pas de relecture. */
  reviewProvider: Provider.nullable().default(null),
  /** Modèle du relecteur ; null = modèle par défaut du fournisseur. */
  reviewModel: z.string().nullable().default(null),
});
export type KanbanQueueConfig = z.infer<typeof KanbanQueueConfig>;
