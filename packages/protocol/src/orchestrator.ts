import { z } from 'zod';

const OrchestratorProvider = z.enum(['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek']);
const OrchestratorEffort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
const OrchestratorId = z.string().min(1).max(200);

/** Niveau de coût indicatif d'un modèle ouvrier (guide le choix de l'orchestrateur). */
export const OrchestratorCostTier = z.enum(['free', 'low', 'medium', 'high']);
export type OrchestratorCostTier = z.infer<typeof OrchestratorCostTier>;

/** Mode de permission appliqué aux sous-agents lancés par l'orchestrateur. */
export const OrchestratorWorkerPermission = z.enum(['auto', 'plan']);
export type OrchestratorWorkerPermission = z.infer<typeof OrchestratorWorkerPermission>;

/** Identifiant court d'un modèle ouvrier (ex. `haiku`, `deepseek-flash`, `gpt-mini`). */
export const OrchestratorWorkerId = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9_-]{0,47}$/, 'Minuscules, chiffres, - ou _ (48 car. max)');

/** Profil d'un modèle ouvrier mis à disposition de l'orchestrateur. */
export const OrchestratorWorker = z.object({
  id: OrchestratorWorkerId,
  label: z.string().trim().min(1).max(80),
  provider: OrchestratorProvider,
  model: z.string().trim().min(1).max(160),
  effort: OrchestratorEffort.nullable().default(null),
  /** Spécialité ou consignes de routage (ex. « Éditions rapides, tests unitaires, boilerplate »). */
  role: z.string().max(300).default(''),
  costTier: OrchestratorCostTier.default('low'),
  enabled: z.boolean().default(true),
});
export type OrchestratorWorker = z.infer<typeof OrchestratorWorker>;

/** Configuration globale du mode Orchestrateur (stockée dans `AppSettings.orchestrator`). */
export const OrchestratorConfig = z.object({
  workers: z.array(OrchestratorWorker).max(20),
  /** Nombre maximal de sous-agents exécutés en parallèle (1..6). */
  maxParallel: z.number().int().min(1).max(6).default(3),
  /** Mode de permission par défaut des sous-agents (`auto` = éditions & commandes, `plan` = lecture seule). */
  workerPermissionMode: OrchestratorWorkerPermission.default('auto'),
});
export type OrchestratorConfig = z.infer<typeof OrchestratorConfig>;

export const DEFAULT_ORCHESTRATOR_WORKERS: readonly OrchestratorWorker[] = [
  {
    id: 'haiku',
    label: 'Claude Haiku 5.5',
    provider: 'claude',
    model: 'claude-haiku-5-5',
    effort: null,
    role: 'Tâches rapides, modifications ciblées, tests unitaires et documentation',
    costTier: 'low',
    enabled: true,
  },
  {
    id: 'sonnet',
    label: 'Claude Sonnet 5.5',
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    role: 'Implémentation complète, refactorings multi-fichiers et débogage',
    costTier: 'medium',
    enabled: true,
  },
  {
    id: 'gpt-mini',
    label: 'GPT-5.4 Mini',
    provider: 'codex',
    model: 'gpt-5.4-mini',
    effort: 'medium',
    role: 'Éditions rapides, scripts utilitaires et vérifications de code',
    costTier: 'low',
    enabled: true,
  },
  {
    id: 'gemini-flash',
    label: 'Gemini 3.8 Flash',
    provider: 'agy',
    model: 'gemini-3.8-flash-medium',
    effort: null,
    role: 'Exploration large de codebase, synthèses et modifications rapides',
    costTier: 'low',
    enabled: true,
  },
  {
    id: 'deepseek-flash',
    label: 'DeepSeek Flash',
    provider: 'deepseek',
    model: 'deepseek/deepseek-flash',
    effort: null,
    role: 'Génération économique à haut volume, tests et boilerplate',
    costTier: 'low',
    enabled: true,
  },
  {
    id: 'opencode-free',
    label: 'DeepSeek V4.1 Flash (Gratuit)',
    provider: 'opencode',
    model: 'opencode/deepseek-v4.1-flash-free',
    effort: null,
    role: 'Tâches gratuites : recherche, brouillons, refactoring simple et docs',
    costTier: 'free',
    enabled: true,
  },
];

export const DEFAULT_ORCHESTRATOR_CONFIG: OrchestratorConfig = {
  workers: [...DEFAULT_ORCHESTRATOR_WORKERS],
  maxParallel: 3,
  workerPermissionMode: 'auto',
};

// ───────────────────────── État d'exécution par session ─────────────────────────

export const OrchestratorTaskStatus = z.enum([
  'pending',
  'in_progress',
  'review',
  'completed',
  'failed',
]);
export type OrchestratorTaskStatus = z.infer<typeof OrchestratorTaskStatus>;

export const OrchestratorTaskInfo = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(240),
  description: z.string().max(4000).optional(),
  workerId: z.string().max(64).nullable().optional(),
  status: OrchestratorTaskStatus,
  dependsOn: z.array(z.string().min(1).max(64)).max(20).default([]),
  /** Note ou verdict de revue ajouté par l'orchestrateur principal. */
  note: z.string().max(2000).optional(),
  latestRunId: z.string().max(80).nullable().optional(),
  updatedAt: z.number().int(),
});
export type OrchestratorTaskInfo = z.infer<typeof OrchestratorTaskInfo>;

export const OrchestratorRunStatus = z.enum([
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
]);
export type OrchestratorRunStatus = z.infer<typeof OrchestratorRunStatus>;

export const OrchestratorRunToolSummary = z.object({
  name: z.string().max(120),
  summary: z.string().max(240),
  isError: z.boolean().optional(),
});
export type OrchestratorRunToolSummary = z.infer<typeof OrchestratorRunToolSummary>;

export const OrchestratorRunInfo = z.object({
  id: z.string().min(1).max(80),
  sessionId: OrchestratorId,
  taskId: z.string().max(64).nullable(),
  title: z.string().min(1).max(240),
  prompt: z.string().max(20_000),
  workerId: z.string().min(1).max(64),
  workerLabel: z.string().min(1).max(100),
  provider: OrchestratorProvider,
  model: z.string().min(1).max(160),
  effort: OrchestratorEffort.nullable(),
  readOnly: z.boolean(),
  status: OrchestratorRunStatus,
  /** Activité courante affichée en direct (ex. « Edit src/app.ts » ou « Réflexion… »). */
  activity: z.string().max(240).optional(),
  /** Compte rendu produit par le sous-agent (borné pour l'affichage et le stockage). */
  report: z.string().max(32_000),
  error: z.string().max(4000).nullable(),
  tools: z.array(OrchestratorRunToolSummary).max(120),
  filesTouched: z.array(z.string().max(500)).max(200),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  startedAt: z.number().int(),
  endedAt: z.number().int().nullable(),
  durationMs: z.number().int().nonnegative(),
});
export type OrchestratorRunInfo = z.infer<typeof OrchestratorRunInfo>;

export const OrchestratorSessionState = z.object({
  sessionId: OrchestratorId,
  tasks: z.array(OrchestratorTaskInfo),
  runs: z.array(OrchestratorRunInfo),
});
export type OrchestratorSessionState = z.infer<typeof OrchestratorSessionState>;
