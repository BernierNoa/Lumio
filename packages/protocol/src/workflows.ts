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
 * v2 : déclencheur `webhook`, étapes `branch` (si/sinon), `parallel`, `approval` (validation humaine), sorties
 * structurées (`outputSchema`, `parseJson`) et accès par chemin : {{steps.<id>.json.a.0.b}}, {{last.json.x}},
 * {{trigger.json.x}}, {{trigger.body}}, {{trigger.query.k}}. Les workflows v1 restent valides tels quels.
 * Les workflows sont créables par l'utilisateur (onglet Workflows) comme par l'IA (MCP `lumio_workflows`).
 */

export const WorkflowName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((v) => !/[\0\r\n]/.test(v), 'Nom invalide');

export const WORKFLOW_MAX_STEPS = 20;
/** Imbrication maximale de `branch`/`parallel` (un `branch` au premier niveau = profondeur 1). */
export const WORKFLOW_MAX_DEPTH = 3;
/** Nombre total d'étapes de tout l'arbre (conteneurs et sous-étapes compris). */
export const WORKFLOW_MAX_TOTAL_STEPS = 30;
const Tpl = z.string().max(40_000);
export const StepId = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,31}$/, 'Identifiant : minuscules, chiffres et _ (ex. resume)');

/** En-têtes interdits : un secret ne doit jamais être stocké en clair dans un workflow (utiliser un serveur MCP). */
export const FORBIDDEN_HEADERS = ['authorization', 'cookie', 'proxy-authorization', 'x-api-key'];

/** Opérateurs de `condition` et `branch` (gt/lt/gte/lte : comparaison numérique). */
export const WorkflowOperator = z.enum([
  'contains',
  'not_contains',
  'equals',
  'not_equals',
  'matches',
  'empty',
  'not_empty',
  'gt',
  'lt',
  'gte',
  'lte',
]);
export type WorkflowOperator = z.infer<typeof WorkflowOperator>;

/** JSON Schema simple (sous-ensemble : type, properties, required, items, enum, min/max…). */
export const OutputSchema = z
  .record(z.string(), z.unknown())
  .refine((v) => JSON.stringify(v).length <= 20_000, 'outputSchema trop volumineux (20 Ko max)');

const stepBase = { id: StepId.optional(), label: z.string().trim().max(80).optional() };

const AiStep = z
  .object({
    ...stepBase,
    type: z.literal('ai'),
    /** Consigne donnée à l'IA (conversation neuve, outils MCP autorisés). */
    prompt: Tpl.min(1),
    provider: Provider.default('claude'),
    model: z.string().max(120).nullable().default(null),
    effort: Effort.nullable().default(null),
    /** Si défini : l'IA doit répondre en JSON conforme ; la sortie parsée est accessible via `.json`. */
    outputSchema: OutputSchema.optional(),
  })
  .strict();

const AgentStep = z
  .object({
    ...stepBase,
    type: z.literal('agent'),
    /** Nom exact d'un agent Lumio : le message arrive dans sa conversation, sa réponse est la sortie. */
    agent: z.string().trim().min(1).max(60),
    message: Tpl.min(1),
    outputSchema: OutputSchema.optional(),
  })
  .strict();

const HttpStep = z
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
    /** Analyse la réponse comme du JSON (échec de l'étape sinon) : accessible via `.json`. */
    parseJson: z.boolean().optional(),
  })
  .strict();

const ConditionStep = z
  .object({
    ...stepBase,
    type: z.literal('condition'),
    /** Texte testé (modèle) ; si la condition est fausse, le workflow s'arrête là (sans erreur). */
    value: Tpl,
    operator: WorkflowOperator.default('not_empty'),
    operand: Tpl.default(''),
  })
  .strict();

const TransformStep = z
  .object({
    ...stepBase,
    type: z.literal('transform'),
    /** Assemble un texte à partir des sorties précédentes. */
    template: Tpl,
  })
  .strict();

const ApprovalStep = z
  .object({
    ...stepBase,
    type: z.literal('approval'),
    /** Question posée à l'humain. */
    prompt: Tpl.min(1),
    /** Contenu soumis à validation (modèle) ; devient la sortie de l'étape une fois approuvé. */
    content: Tpl.default('{{last}}'),
    /** L'humain peut modifier le contenu avant d'approuver. */
    editable: z.boolean().default(false),
    /** Au-delà, l'exécution passe en `timed_out` (défaut : 24 h). */
    timeoutMinutes: z.number().int().min(1).max(43_200).default(1_440),
  })
  .strict();

/** Étape saisie (identifiant facultatif). Les sous-étapes de `branch`/`parallel` sont du même type. */
export type WorkflowStepInput =
  | z.input<typeof AiStep>
  | z.input<typeof AgentStep>
  | z.input<typeof HttpStep>
  | z.input<typeof ConditionStep>
  | z.input<typeof TransformStep>
  | z.input<typeof ApprovalStep>
  | {
      type: 'branch';
      id?: string | undefined;
      label?: string | undefined;
      value: string;
      operator?: WorkflowOperator | undefined;
      operand?: string | undefined;
      then: WorkflowStepInput[];
      else?: WorkflowStepInput[] | undefined;
    }
  | {
      type: 'parallel';
      id?: string | undefined;
      label?: string | undefined;
      failFast?: boolean | undefined;
      steps: WorkflowStepInput[];
    };

type StepOutputOf<T extends z.ZodType> = z.output<T>;
/** Étape après analyse (valeurs par défaut appliquées). */
export type WorkflowStepParsed =
  | StepOutputOf<typeof AiStep>
  | StepOutputOf<typeof AgentStep>
  | StepOutputOf<typeof HttpStep>
  | StepOutputOf<typeof ConditionStep>
  | StepOutputOf<typeof TransformStep>
  | StepOutputOf<typeof ApprovalStep>
  | {
      type: 'branch';
      id?: string | undefined;
      label?: string | undefined;
      value: string;
      operator: WorkflowOperator;
      operand: string;
      then: WorkflowStepParsed[];
      else?: WorkflowStepParsed[] | undefined;
    }
  | {
      type: 'parallel';
      id?: string | undefined;
      label?: string | undefined;
      failFast: boolean;
      steps: WorkflowStepParsed[];
    };

const SubSteps = (min: number): z.ZodType<WorkflowStepParsed[], WorkflowStepInput[]> =>
  z.lazy(() => z.array(WorkflowStepInput).min(min).max(WORKFLOW_MAX_TOTAL_STEPS));

const BranchStep = z
  .object({
    ...stepBase,
    type: z.literal('branch'),
    /** Même sémantique que `condition`, mais sans arrêter le workflow : choisit `then` ou `else`. */
    value: Tpl,
    operator: WorkflowOperator.default('not_empty'),
    operand: Tpl.default(''),
    then: SubSteps(1),
    else: SubSteps(0).optional(),
  })
  .strict();

const ParallelStep = z
  .object({
    ...stepBase,
    type: z.literal('parallel'),
    /** `true` : la première erreur échoue l'étape sans attendre les autres. */
    failFast: z.boolean().default(false),
    steps: SubSteps(1),
  })
  .strict();

export const WorkflowStepInput: z.ZodType<WorkflowStepParsed, WorkflowStepInput> =
  z.discriminatedUnion('type', [
    AiStep,
    AgentStep,
    HttpStep,
    ConditionStep,
    TransformStep,
    ApprovalStep,
    BranchStep,
    ParallelStep,
  ]) as unknown as z.ZodType<WorkflowStepParsed, WorkflowStepInput>;

/** Étape enregistrée : identifiant toujours renseigné (y compris dans les sous-étapes, via `normalizeSteps`). */
export type WorkflowStep = WorkflowStepParsed & { id: string };
export const WorkflowStep = WorkflowStepInput.and(
  z.object({ id: StepId }),
) as z.ZodType<WorkflowStep>;

/** Aplatit l'arbre d'étapes (ordre d'exécution, conteneurs avant leurs enfants). */
export function flattenSteps<T extends { type: string; id?: string | undefined }>(
  steps: readonly T[],
  depth = 0,
  parent: T | null = null,
): Array<{ step: T; depth: number; parent: T | null }> {
  const out: Array<{ step: T; depth: number; parent: T | null }> = [];
  for (const step of steps) {
    out.push({ step, depth, parent });
    const kids = childLists(step);
    for (const list of kids) out.push(...flattenSteps(list as readonly T[], depth + 1, step));
  }
  return out;
}

/** Listes de sous-étapes d'une étape (`then`, `else`, `steps`). */
export function childLists(step: { type: string }): unknown[][] {
  const s = step as { then?: unknown[]; else?: unknown[]; steps?: unknown[] };
  if (step.type === 'branch') return [s.then ?? [], s.else ?? []];
  if (step.type === 'parallel') return [s.steps ?? []];
  return [];
}

/**
 * Garde-fous de l'arbre : profondeur d'imbrication, nombre total d'étapes, identifiants uniques (ceux fournis) et
 * pas de validation humaine dans un `parallel`. Renvoie le premier problème, sinon `null`.
 */
export function validateStepTree(steps: readonly WorkflowStepInput[]): string | null {
  const flat = flattenSteps(steps as readonly WorkflowStepParsed[]);
  if (flat.length > WORKFLOW_MAX_TOTAL_STEPS)
    return `Trop d'étapes au total (${flat.length}, maximum ${WORKFLOW_MAX_TOTAL_STEPS})`;
  const seen = new Set<string>();
  for (const { step, depth, parent } of flat) {
    // depth = nombre de conteneurs au-dessus ; un conteneur à la profondeur d crée le niveau d+1.
    if ((step.type === 'branch' || step.type === 'parallel') && depth + 1 > WORKFLOW_MAX_DEPTH)
      return `Imbrication trop profonde (maximum ${WORKFLOW_MAX_DEPTH} niveaux)`;
    if (step.id) {
      if (seen.has(step.id)) return `Identifiant d'étape en double : « ${step.id} »`;
      seen.add(step.id);
    }
    if (step.type === 'approval' && parent?.type === 'parallel')
      return 'Une étape « approval » ne peut pas être placée dans un « parallel »';
  }
  return null;
}

export const WorkflowTrigger = z.discriminatedUnion('type', [
  z.object({ type: z.literal('manual') }).strict(),
  z.object({ type: z.literal('schedule'), cron: CronExpr }).strict(),
  z
    .object({
      type: z.literal('webhook'),
      /** `async` : 202 + runId ; `sync` : attend la sortie finale (30 s max). */
      responseMode: z.enum(['async', 'sync']).default('async'),
      /** Ignoré : le secret est généré par le cœur (et seul son empreinte est conservée). Rotation dans l'onglet. */
      secret: z.string().max(200).optional(),
    })
    .strict(),
]);
export type WorkflowTrigger = z.infer<typeof WorkflowTrigger>;

export const WorkflowRunTrigger = z.enum(['manual', 'schedule', 'ai', 'webhook']);
export type WorkflowRunTrigger = z.infer<typeof WorkflowRunTrigger>;
export const WorkflowRunStatus = z.enum([
  'running',
  'success',
  'error',
  'stopped',
  'waiting_approval',
  'cancelled',
  'timed_out',
]);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatus>;

export const WorkflowStepResult = z.object({
  stepId: z.string(),
  status: z.enum(['success', 'error', 'stopped', 'running', 'waiting']),
  output: z.string(),
  error: z.string().nullable(),
  durationMs: z.number().int(),
  /** Objet JSON parsé (étapes avec `outputSchema` / `parseJson`, ou `parallel`). */
  json: z.unknown().optional(),
  /** Étape conteneur (`branch`/`parallel`) dont celle-ci est une sous-étape. */
  parentId: z.string().nullable().optional(),
  /** Pour un `branch` : branche exécutée. */
  branch: z.enum(['then', 'else']).nullable().optional(),
});
export type WorkflowStepResult = z.infer<typeof WorkflowStepResult>;

export const WorkflowWaiting = z.object({
  stepId: z.string(),
  prompt: z.string(),
  content: z.string(),
  editable: z.boolean(),
  /** Échéance (ms epoch) au-delà de laquelle le run passe en `timed_out`. */
  expiresAt: z.number().int(),
});
export type WorkflowWaiting = z.infer<typeof WorkflowWaiting>;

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
  /** Renseigné quand le run attend une validation humaine (`waiting_approval`). */
  waiting: WorkflowWaiting.nullable().optional(),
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
  /** Déclencheur webhook : chemin d'appel (POST). Le secret n'est jamais renvoyé ici (voir `workflow.webhook.rotate`). */
  webhook: z.object({ path: z.string(), hasSecret: z.boolean() }).nullable().optional(),
  /** Nombre d'exécutions en attente de validation humaine. */
  pendingApprovals: z.number().int().optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type WorkflowInfo = z.infer<typeof WorkflowInfo>;

const Steps = z
  .array(WorkflowStepInput)
  .max(WORKFLOW_MAX_STEPS)
  .superRefine((steps, ctx) => {
    const issue = validateStepTree(steps as unknown as WorkflowStepInput[]);
    if (issue) ctx.addIssue({ code: 'custom', message: issue });
  });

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
