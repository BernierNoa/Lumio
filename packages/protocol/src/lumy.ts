import { z } from 'zod';
import { Effort, Provider } from './common';
import { AgentMemoryMode, CronExpr, parseCron } from './agents';

/**
 * Lumy : le compagnon IA persistant, toujours actif de Lumio. Un profil unique (nom, personnalité, règles,
 * autonomie), des tâches de fond, des routines planifiées, des approbations, une boîte de réception et des espaces
 * (pages de contenu épinglables).
 */

export const LumyOrbStyle = z.enum(['orb', 'spark', 'prism', 'halo']);
export type LumyOrbStyle = z.infer<typeof LumyOrbStyle>;

export const LumyAutonomy = z.enum(['supervised', 'balanced', 'autonomous']);
export type LumyAutonomy = z.infer<typeof LumyAutonomy>;

export const LumyStatusSummary = z.enum(['idle', 'working', 'waiting_approval']);
export type LumyStatusSummary = z.infer<typeof LumyStatusSummary>;

export const LumyTaskStatus = z.enum([
  'queued',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'cancelled',
]);
export type LumyTaskStatus = z.infer<typeof LumyTaskStatus>;

export const LumyTaskPriority = z.enum(['low', 'medium', 'high']);
export type LumyTaskPriority = z.infer<typeof LumyTaskPriority>;

export const LumyTaskSource = z.enum(['user', 'routine', 'heartbeat', 'lumy']);
export type LumyTaskSource = z.infer<typeof LumyTaskSource>;

export const LumyApprovalRisk = z.enum(['low', 'medium', 'high']);
export type LumyApprovalRisk = z.infer<typeof LumyApprovalRisk>;

export const LumyApprovalStatus = z.enum(['pending', 'approved', 'rejected', 'expired']);
export type LumyApprovalStatus = z.infer<typeof LumyApprovalStatus>;

export const LumyInboxKind = z.enum([
  'briefing',
  'task_done',
  'routine_report',
  'alert',
  'approval',
  'insight',
]);
export type LumyInboxKind = z.infer<typeof LumyInboxKind>;

/** Identifiant @ de Lumy : 2 à 32 caractères (lettres, chiffres, `_`, `-`), `@` initial optionnel. */
export const LumyHandle = z
  .string()
  .trim()
  .regex(
    /^@?[a-z0-9][a-z0-9_-]{1,31}$/i,
    'Identifiant invalide (2 à 32 caractères : lettres, chiffres, _ ou -, @ optionnel)',
  );
export type LumyHandle = z.infer<typeof LumyHandle>;

/** Garde-fous par défaut de Lumy (modifiables par l'utilisateur). */
export const DEFAULT_LUMY_RULES: readonly string[] = [
  'Demande-moi toujours confirmation avant toute action destructrice ou irréversible (suppression, envoi, paiement).',
  'Ne partage jamais de secrets, de mots de passe ni de données personnelles hors de cette machine.',
  'Reste transparente : explique brièvement ce que tu as fait et signale tout ce dont tu n’es pas sûre.',
];

const LumyRule = z.string().trim().min(1).max(400);
const LumyRules = z.array(LumyRule).max(40);
/** Cron valide, ou chaîne vide (heartbeat désactivé). */
const LumyHeartbeatCron = z
  .string()
  .trim()
  .max(120)
  .refine(
    (v) => v === '' || parseCron(v) !== null,
    'Expression cron invalide (5 champs : min heure jour mois jour-semaine)',
  );

export const LumyProfile = z.object({
  /** Toujours `'default'` (profil unique). */
  id: z.string(),
  name: z.string(),
  handle: z.string(),
  orbStyle: LumyOrbStyle,
  tagline: z.string().max(160),
  personality: z.string().max(10_000),
  instructions: z.string().max(40_000),
  /** Limites et garde-fous explicites définis par l'utilisateur. */
  rules: LumyRules,
  autonomy: LumyAutonomy,
  provider: Provider,
  model: z.string().nullable(),
  effort: Effort.nullable(),
  projectId: z.string().nullable(),
  memoryMode: AgentMemoryMode,
  mcpEnabled: z.boolean(),
  heartbeatEnabled: z.boolean(),
  heartbeatCron: z.string(),
  mainSessionId: z.string().nullable(),
  lastHeartbeatAt: z.number().int().nullable(),
  nextHeartbeatAt: z.number().int().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type LumyProfile = z.infer<typeof LumyProfile>;

export const LumyProfilePatch = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    handle: LumyHandle.optional(),
    orbStyle: LumyOrbStyle.optional(),
    tagline: z.string().max(160).optional(),
    personality: z.string().max(10_000).optional(),
    instructions: z.string().max(40_000).optional(),
    rules: LumyRules.optional(),
    autonomy: LumyAutonomy.optional(),
    provider: Provider.optional(),
    model: z.string().max(120).nullable().optional(),
    effort: Effort.nullable().optional(),
    projectId: z.string().min(1).nullable().optional(),
    memoryMode: AgentMemoryMode.optional(),
    mcpEnabled: z.boolean().optional(),
    heartbeatEnabled: z.boolean().optional(),
    heartbeatCron: LumyHeartbeatCron.optional(),
  })
  .strict();
export type LumyProfilePatch = z.infer<typeof LumyProfilePatch>;

export const LumyTask = z.object({
  id: z.string(),
  title: z.string(),
  prompt: z.string(),
  status: LumyTaskStatus,
  priority: LumyTaskPriority,
  progress: z.number().int().min(0).max(100),
  statusNote: z.string(),
  result: z.string(),
  source: LumyTaskSource,
  routineId: z.string().nullable(),
  sessionId: z.string().nullable(),
  createdAt: z.number().int(),
  startedAt: z.number().int().nullable(),
  completedAt: z.number().int().nullable(),
  updatedAt: z.number().int(),
});
export type LumyTask = z.infer<typeof LumyTask>;

export const LumyTaskDraft = z
  .object({
    title: z.string().trim().min(1).max(160),
    prompt: z.string().min(1).max(40_000),
    priority: LumyTaskPriority.default('medium'),
    startNow: z.boolean().default(true),
  })
  .strict();
export type LumyTaskDraft = z.infer<typeof LumyTaskDraft>;
export type LumyTaskDraftInput = z.input<typeof LumyTaskDraft>;

export const LumyRoutineRunStatus = z.enum(['idle', 'running', 'ok', 'error']);
export type LumyRoutineRunStatus = z.infer<typeof LumyRoutineRunStatus>;

export const LumyRoutine = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  prompt: z.string(),
  schedule: z.string(),
  enabled: z.boolean(),
  /** Chaque exécution repart d'un contexte moteur neuf. */
  freshSession: z.boolean(),
  /** Les actions sensibles de la routine passent par une approbation. */
  requireApproval: z.boolean(),
  sessionId: z.string().nullable(),
  lastRunAt: z.number().int().nullable(),
  nextRunAt: z.number().int().nullable(),
  lastStatus: LumyRoutineRunStatus.default('idle'),
  lastError: z.string().nullable(),
  runCount: z.number().int().min(0),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type LumyRoutine = z.infer<typeof LumyRoutine>;

export const LumyRoutineDraft = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().max(400).default(''),
    prompt: z.string().min(1).max(40_000),
    schedule: CronExpr,
    enabled: z.boolean().default(true),
    freshSession: z.boolean().default(true),
    requireApproval: z.boolean().default(false),
  })
  .strict();
export type LumyRoutineDraft = z.infer<typeof LumyRoutineDraft>;
export type LumyRoutineDraftInput = z.input<typeof LumyRoutineDraft>;

export const LumyRoutinePatch = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().max(400).optional(),
    prompt: z.string().min(1).max(40_000).optional(),
    schedule: CronExpr.optional(),
    enabled: z.boolean().optional(),
    freshSession: z.boolean().optional(),
    requireApproval: z.boolean().optional(),
  })
  .strict();
export type LumyRoutinePatch = z.infer<typeof LumyRoutinePatch>;

export const LumyApproval = z.object({
  id: z.string(),
  title: z.string(),
  action: z.string(),
  reason: z.string(),
  riskLevel: LumyApprovalRisk,
  payload: z.string(),
  status: LumyApprovalStatus,
  taskId: z.string().nullable(),
  routineId: z.string().nullable(),
  sessionId: z.string().nullable(),
  decisionNote: z.string(),
  decidedAt: z.number().int().nullable(),
  createdAt: z.number().int(),
  expiresAt: z.number().int().nullable(),
});
export type LumyApproval = z.infer<typeof LumyApproval>;

export const LumyInboxItem = z.object({
  id: z.string(),
  kind: LumyInboxKind,
  title: z.string(),
  body: z.string(),
  unread: z.boolean(),
  pinned: z.boolean(),
  archived: z.boolean(),
  taskId: z.string().nullable(),
  routineId: z.string().nullable(),
  approvalId: z.string().nullable(),
  createdAt: z.number().int(),
});
export type LumyInboxItem = z.infer<typeof LumyInboxItem>;

export const LumySpaceItem = z.object({
  id: z.string(),
  label: z.string().max(120),
  value: z.string().max(300),
  status: z.enum(['neutral', 'ok', 'warn', 'danger']).default('neutral'),
  detail: z.string().max(500).default(''),
});
export type LumySpaceItem = z.infer<typeof LumySpaceItem>;

export const LumySpace = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  icon: z.string(),
  description: z.string(),
  content: z.string(),
  items: z.array(LumySpaceItem),
  pinned: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type LumySpace = z.infer<typeof LumySpace>;

export const LumySpaceDraft = z
  .object({
    id: z.string().min(1).optional(),
    slug: z.string().min(1).max(80).optional(),
    title: z.string().trim().min(1).max(80),
    icon: z.string().max(16).default('sparkles'),
    description: z.string().max(400).default(''),
    content: z.string().max(100_000).default(''),
    items: z.array(LumySpaceItem).max(50).default([]),
    pinned: z.boolean().default(false),
  })
  .strict();
export type LumySpaceDraft = z.infer<typeof LumySpaceDraft>;
export type LumySpaceDraftInput = z.input<typeof LumySpaceDraft>;

export const LumySnapshot = z.object({
  profile: LumyProfile,
  status: LumyStatusSummary,
  unreadCount: z.number().int().min(0),
  pendingApprovalsCount: z.number().int().min(0),
  activeTasksCount: z.number().int().min(0),
  /** Toutes les sessions appartenant à Lumy (principale + tâches + routines), pour les filtrer dans l'interface. */
  sessionIds: z.array(z.string()),
  tasks: z.array(LumyTask),
  routines: z.array(LumyRoutine),
  approvals: z.array(LumyApproval),
  inbox: z.array(LumyInboxItem),
  spaces: z.array(LumySpace),
});
export type LumySnapshot = z.infer<typeof LumySnapshot>;
