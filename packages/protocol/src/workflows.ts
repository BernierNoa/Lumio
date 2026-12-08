import { z } from 'zod';
import { CronExpr } from './agents';
import { Effort, Provider } from './common';

/**
 * Workflows : un déclencheur (manuel ou planifié) suivi d'étapes exécutées l'une après l'autre. Une étape peut
 * utiliser l'IA (`ai`, `agent`) ou non (`http`, `condition`, `transform`). Les textes des étapes sont des modèles :
 *   {{trigger.text}}     consigne donnée au lancement manuel (vide en planifié)
 *   {{last}}             sortie de l'étape précédente
 *   {{steps.<id>.output}} sortie d'une étape précise
 *   {{now}}              date et heure locales ; {{workflow.name}} nom du workflow
 * Les workflows sont créables par l'utilisateur (onglet Workflows) comme par l'IA (MCP `lumio_workflows`).
 */

export const WorkflowName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((v) => !/[\0\r\n]/.test(v), 'Nom invalide');

export const WORKFLOW_MAX_STEPS = 20;
const Tpl = z.string().max(40_000);
export const StepId = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,31}$/, 'Identifiant : minuscules, chiffres et _ (ex. resume)');

/** En-têtes interdits : un secret ne doit jamais être stocké en clair dans un workflow (utiliser un serveur MCP). */
export const FORBIDDEN_HEADERS = ['authorization', 'cookie', 'proxy-authorization', 'x-api-key'];

const stepBase = { id: StepId.optional(), label: z.string().trim().max(80).optional() };

export const WorkflowStepInput = z.discriminatedUnion('type', [
  z
    .object({
      ...stepBase,
      type: z.literal('ai'),
      /** Consigne donnée à l'IA (conversation neuve, outils MCP autorisés). */
      prompt: Tpl.min(1),
      provider: Provider.default('claude'),
      model: z.string().max(120).nullable().default(null),
      effort: Effort.nullable().default(null),
    })
    .strict(),
  z
    .object({
      ...stepBase,
      type: z.literal('agent'),
      /** Nom exact d'un agent Lumio : le message arrive dans sa conversation, sa réponse est la sortie. */
      agent: z.string().trim().min(1).max(60),
      message: Tpl.min(1),
    })
    .strict(),
  z
    .object({
      ...stepBase,
      type: z.literal('http'),
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
      url: z.string().trim().min(1).max(2_000),
      headers: z
        .record(z.string().max(100), z.string().max(2_000))
        .default({})
        .refine(
          (h) => !Object.keys(h).some((k) => FORBIDDEN_HEADERS.includes(k.toLowerCase())),
          `En-têtes interdits (${FORBIDDEN_HEADERS.join(', ')}) : pas de secret dans un workflow`,
        ),
      body: Tpl.default(''),
    })
    .strict(),
  z
    .object({
      ...stepBase,
      type: z.literal('condition'),
      /** Texte testé (modèle) ; si la condition est fausse, le workflow s'arrête là (sans erreur). */
      value: Tpl,
      operator: z
        .enum(['contains', 'not_contains', 'equals', 'not_equals', 'matches', 'empty', 'not_empty'])
        .default('not_empty'),
      operand: Tpl.default(''),
    })
    .strict(),
  z
    .object({
      ...stepBase,
      type: z.literal('transform'),
      /** Assemble un texte à partir des sorties précédentes. */
      template: Tpl,
    })
    .strict(),
]);
export type WorkflowStepInput = z.input<typeof WorkflowStepInput>;

/** Étape enregistrée : identifiant toujours renseigné. */
export const WorkflowStep = WorkflowStepInput.and(z.object({ id: StepId }));
export type WorkflowStep = z.infer<typeof WorkflowStepInput> & { id: string };

export const WorkflowTrigger = z.discriminatedUnion('type', [
  z.object({ type: z.literal('manual') }).strict(),
  z.object({ type: z.literal('schedule'), cron: CronExpr }).strict(),
]);
export type WorkflowTrigger = z.infer<typeof WorkflowTrigger>;

export const WorkflowRunTrigger = z.enum(['manual', 'schedule', 'ai']);
export type WorkflowRunTrigger = z.infer<typeof WorkflowRunTrigger>;
export const WorkflowRunStatus = z.enum(['running', 'success', 'error', 'stopped']);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatus>;

export const WorkflowStepResult = z.object({
  stepId: z.string(),
  status: z.enum(['success', 'error', 'stopped']),
  output: z.string(),
  error: z.string().nullable(),
  durationMs: z.number().int(),
});
export type WorkflowStepResult = z.infer<typeof WorkflowStepResult>;

export const WorkflowRun = z.object({
  id: z.string(),
  workflowId: z.string(),
  trigger: WorkflowRunTrigger,
  status: WorkflowRunStatus,
  startedAt: z.number().int(),
  endedAt: z.number().int().nullable(),
  /** Étape en cours (pendant l'exécution). */
  currentStepId: z.string().nullable(),
  results: z.array(WorkflowStepResult),
  error: z.string().nullable(),
});
export type WorkflowRun = z.infer<typeof WorkflowRun>;

export const WorkflowInfo = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  /** Un workflow désactivé ne se déclenche pas tout seul (le lancement manuel reste possible). */
  enabled: z.boolean(),
  trigger: WorkflowTrigger,
  steps: z.array(WorkflowStep),
  /** `user` : créé dans l'onglet ; `ai` : créé par une conversation (désactivé jusqu'à validation humaine). */
  origin: z.enum(['user', 'ai']),
  lastRunAt: z.number().int().nullable(),
  lastStatus: WorkflowRunStatus.nullable(),
  nextRunAt: z.number().int().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type WorkflowInfo = z.infer<typeof WorkflowInfo>;

const Steps = z.array(WorkflowStepInput).max(WORKFLOW_MAX_STEPS);

export const WorkflowDraft = z
  .object({
    name: WorkflowName,
    description: z.string().max(2_000).default(''),
    enabled: z.boolean().default(false),
    trigger: WorkflowTrigger.default({ type: 'manual' }),
    steps: Steps.default([]),
  })
  .strict();
export type WorkflowDraft = z.infer<typeof WorkflowDraft>;
export type WorkflowDraftInput = z.input<typeof WorkflowDraft>;

export const WorkflowPatch = z
  .object({
    name: WorkflowName.optional(),
    description: z.string().max(2_000).optional(),
    enabled: z.boolean().optional(),
    trigger: WorkflowTrigger.optional(),
    steps: Steps.optional(),
  })
  .strict();
export type WorkflowPatch = z.infer<typeof WorkflowPatch>;
