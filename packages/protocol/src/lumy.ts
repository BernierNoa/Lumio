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
  fastMode: z.boolean().default(true),
  fastModel: z.string().nullable().default(null),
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
    fastMode: z.boolean().optional(),
    fastModel: z.string().max(120).nullable().optional(),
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

export const LumyStageTone = z.enum(['accent', 'ok', 'warn', 'danger']);
export type LumyStageTone = z.infer<typeof LumyStageTone>;

export const LumyStageStep = z.object({
  title: z.string().trim().min(1).max(160),
  caption: z.string().max(1_000).default(''),
  highlight: z.string().max(160).optional(),
});
export type LumyStageStep = z.infer<typeof LumyStageStep>;

export const LumyStageDiagramNode = z.object({
  id: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  sublabel: z.string().max(200).optional(),
  kind: z.enum(['core', 'service', 'data', 'agent', 'action', 'warn']).default('service'),
  status: z.enum(['active', 'ok', 'warn', 'error', 'idle']).default('idle'),
  /** Coordonnées normalisées optionnelles (0..100) ; disposition auto si omis. */
  x: z.number().min(0).max(100).optional(),
  y: z.number().min(0).max(100).optional(),
});
export type LumyStageDiagramNode = z.infer<typeof LumyStageDiagramNode>;

export const LumyStageDiagramEdge = z.object({
  from: z.string().min(1).max(64),
  to: z.string().min(1).max(64),
  label: z.string().max(80).optional(),
  animated: z.boolean().default(true),
  tone: LumyStageTone.default('accent'),
});
export type LumyStageDiagramEdge = z.infer<typeof LumyStageDiagramEdge>;

export const LumyStageMetric = z.object({
  id: z.string().min(1).max(64),
  label: z.string().trim().min(1).max(120),
  value: z.number(),
  max: z.number().positive().optional(),
  displayValue: z.string().max(80).optional(),
  unit: z.string().max(24).optional(),
  trend: z.string().max(40).optional(),
  tone: LumyStageTone.default('accent'),
});
export type LumyStageMetric = z.infer<typeof LumyStageMetric>;

export const LumyStageTimelineItem = z.object({
  id: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(160),
  detail: z.string().max(600).default(''),
  time: z.string().max(64).optional(),
  status: z.enum(['done', 'active', 'pending', 'error']).default('pending'),
});
export type LumyStageTimelineItem = z.infer<typeof LumyStageTimelineItem>;

export const LumyStageCallout = z.object({
  label: z.string().trim().min(1).max(80),
  value: z.string().trim().min(1).max(240),
  tone: LumyStageTone.default('accent'),
});
export type LumyStageCallout = z.infer<typeof LumyStageCallout>;

export const LumyStageScene = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('html'),
    /** HTML autonome (Canvas 2D/WebGL, SVG, CSS, JS) exécuté en iframe isolée. */
    html: z.string().min(1).max(400_000),
    /** Chemin HTTP servi par le cœur (`/artifact/<id>`) pour exécuter les scripts en sandbox. */
    previewPath: z.string().max(200).nullable().optional(),
    caption: z.string().max(1_000).optional(),
    steps: z.array(LumyStageStep).max(12).optional(),
    activeStep: z.number().int().min(0).optional(),
  }),
  z.object({
    kind: z.literal('diagram'),
    subtitle: z.string().max(240).optional(),
    nodes: z.array(LumyStageDiagramNode).min(1).max(32),
    edges: z.array(LumyStageDiagramEdge).max(64).default([]),
    activeNodeId: z.string().max(64).optional(),
    caption: z.string().max(1_000).optional(),
  }),
  z.object({
    kind: z.literal('telemetry'),
    subtitle: z.string().max(240).optional(),
    cpuPercent: z.number().min(0).max(100).optional(),
    memUsedMb: z.number().min(0).optional(),
    memTotalMb: z.number().positive().optional(),
    uptimeSec: z.number().min(0).optional(),
    platform: z.string().max(64).optional(),
    activeSessions: z.number().int().min(0).optional(),
    activeTasks: z.number().int().min(0).optional(),
    providers: z
      .array(
        z.object({
          id: z.string().max(40),
          label: z.string().max(80),
          status: z.string().max(40),
        }),
      )
      .max(16)
      .optional(),
    metrics: z.array(LumyStageMetric).max(12).optional(),
    caption: z.string().max(1_000).optional(),
  }),
  z.object({
    kind: z.literal('metrics'),
    subtitle: z.string().max(240).optional(),
    layout: z.enum(['bars', 'radial', 'grid']).default('bars'),
    items: z.array(LumyStageMetric).min(1).max(20),
    caption: z.string().max(1_000).optional(),
  }),
  z.object({
    kind: z.literal('timeline'),
    subtitle: z.string().max(240).optional(),
    items: z.array(LumyStageTimelineItem).min(1).max(20),
    activeIndex: z.number().int().min(0).optional(),
    caption: z.string().max(1_000).optional(),
  }),
  z.object({
    kind: z.literal('spotlight'),
    subtitle: z.string().max(240).optional(),
    headline: z.string().trim().min(1).max(240),
    body: z.string().max(10_000).default(''),
    svg: z.string().max(200_000).optional(),
    callouts: z.array(LumyStageCallout).max(8).optional(),
    steps: z.array(LumyStageStep).max(12).optional(),
    activeStep: z.number().int().min(0).optional(),
    caption: z.string().max(1_000).optional(),
  }),
  z.object({
    kind: z.literal('code'),
    subtitle: z.string().max(240).optional(),
    language: z.string().max(40).default('text'),
    filename: z.string().max(240).optional(),
    code: z.string().min(1).max(100_000),
    highlightLines: z.array(z.number().int().positive()).max(100).optional(),
    annotations: z
      .array(z.object({ line: z.number().int().positive(), text: z.string().max(300) }))
      .max(24)
      .optional(),
    caption: z.string().max(1_000).optional(),
  }),
]);
export type LumyStageScene = z.infer<typeof LumyStageScene>;
export type LumyStageSceneInput = z.input<typeof LumyStageScene>;

export const LumyRoute = z.enum([
  'chat',
  'projects',
  'lumy',
  'agents',
  'code',
  'kanban',
  'browser',
  'tools',
  'usage',
  'servers',
  'workflows',
  'artifacts',
  'memory',
  'settings',
]);
export type LumyRoute = z.infer<typeof LumyRoute>;

/** Source de données réelles d'une scène en direct : le cœur la rafraîchit tant qu'elle est affichée. */
export const LumyLiveSource = z.enum(['system', 'sessions', 'usage', 'quotas', 'kanban']);
export type LumyLiveSource = z.infer<typeof LumyLiveSource>;
export const LumyStageLive = z.object({
  source: LumyLiveSource,
  /** Kanban : projet affiché (absent : tous). */
  projectId: z.string().min(1).max(200).optional(),
});
export type LumyStageLive = z.infer<typeof LumyStageLive>;

/** Bouton d'une scène. `message` : envoyé à Lumy comme si l'utilisateur l'avait écrit (visible dans le fil). */
export const LumyStageAction = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('message'),
    label: z.string().trim().min(1).max(40),
    text: z.string().trim().min(1).max(1_000),
  }),
  z.object({
    type: z.literal('navigate'),
    label: z.string().trim().min(1).max(40),
    route: LumyRoute,
    sessionId: z.string().max(200).optional(),
  }),
]);
export type LumyStageAction = z.infer<typeof LumyStageAction>;
export const LumyStageActions = z.array(LumyStageAction).max(4);

/** Entrée de l'historique des projections (sans le contenu, qui peut être lourd). */
export const LumyStageSummary = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.enum(['html', 'diagram', 'telemetry', 'metrics', 'timeline', 'spotlight', 'code']),
  live: LumyStageLive.nullable(),
  pinned: z.boolean(),
  updatedAt: z.number().int(),
});
export type LumyStageSummary = z.infer<typeof LumyStageSummary>;

/** Image prise par l'interface à la demande de l'utilisateur (une seule image, jamais un flux). */
export const LumyCaptureImage = z.object({
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  dataBase64: z.string().min(1).max(7_000_000),
});
export type LumyCaptureImage = z.infer<typeof LumyCaptureImage>;

export const LumyStagePresentation = z.object({
  id: z.string(),
  title: z.string().trim().min(1).max(160),
  scene: LumyStageScene,
  live: LumyStageLive.nullable().default(null),
  actions: LumyStageActions.default([]),
  pinned: z.boolean().default(false),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type LumyStagePresentation = z.infer<typeof LumyStagePresentation>;

export const LumyAsk = z.object({
  id: z.string(),
  /** Faux : trop risqué ou trop long pour être compris à l'oreille. « Non » reste possible, « oui » exige l'écran. */
  canApprove: z.boolean(),
});
export type LumyAsk = z.infer<typeof LumyAsk>;

/** Action temps réel déclenchée par Lumy dans l'interface Lumio (navigation, synthèse vocale, alerte). */
export const LumyUiAction = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('navigate'),
    route: LumyRoute,
    sessionId: z.string().optional(),
    projectId: z.string().optional(),
  }),
  z.object({
    type: z.literal('speak'),
    text: z.string().trim().min(1).max(4_000),
    /** Conversation concernée : inutile d'annoncer ce que l'utilisateur est en train de regarder. */
    sessionId: z.string().optional(),
    /** Question fermée : l'utilisateur peut y répondre par oui ou non, à la voix (`lumy.ask.answer`). */
    ask: LumyAsk.optional(),
  }),
  /** Question réglée ailleurs (écran, autre appareil, délai) : ne plus la poser ni attendre de réponse. */
  z.object({ type: z.literal('ask.closed'), askId: z.string() }),
  /** Lumy demande à voir l'écran : l'utilisateur choisit quoi montrer, ou refuse. */
  z.object({
    type: z.literal('capture.request'),
    requestId: z.string(),
    reason: z.string().max(300),
  }),
  z.object({ type: z.literal('capture.closed'), requestId: z.string() }),
]);
export type LumyUiAction = z.infer<typeof LumyUiAction>;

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
  /** Scène holographique animée en cours de projection par Lumy (null = mode icône pure). */
  stage: LumyStagePresentation.nullable().default(null),
});
export type LumySnapshot = z.infer<typeof LumySnapshot>;

const listDelta = <T extends z.ZodType>(item: T) =>
  z.object({ order: z.array(z.string()), changed: z.array(item) });

/**
 * Changements entre deux instantanés : les listes ne portent que les éléments nouveaux ou modifiés (`changed`)
 * et l'ordre complet des identifiants (`order`). `stage` absent = inchangée, null = refermée.
 */
export const LumySnapshotDelta = LumySnapshot.omit({
  tasks: true,
  routines: true,
  approvals: true,
  inbox: true,
  spaces: true,
  stage: true,
}).extend({
  tasks: listDelta(LumyTask),
  routines: listDelta(LumyRoutine),
  approvals: listDelta(LumyApproval),
  inbox: listDelta(LumyInboxItem),
  spaces: listDelta(LumySpace),
  stage: LumyStagePresentation.nullable().optional(),
});
export type LumySnapshotDelta = z.infer<typeof LumySnapshotDelta>;

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function diffList<T extends { id: string }>(prev: readonly T[] | undefined, next: readonly T[]) {
  const before = new Map(prev?.map((x) => [x.id, x]));
  return { order: next.map((x) => x.id), changed: next.filter((x) => !same(before.get(x.id), x)) };
}

/** Changements à transmettre pour passer de `prev` à `next` (`prev` null : tout). */
export function diffLumySnapshot(prev: LumySnapshot | null, next: LumySnapshot): LumySnapshotDelta {
  const { stage, ...rest } = next;
  return {
    ...rest,
    tasks: diffList(prev?.tasks, next.tasks),
    routines: diffList(prev?.routines, next.routines),
    approvals: diffList(prev?.approvals, next.approvals),
    inbox: diffList(prev?.inbox, next.inbox),
    spaces: diffList(prev?.spaces, next.spaces),
    ...(prev && same(prev.stage, stage) ? {} : { stage }),
  };
}

/** Applique des changements ; null si un élément manque (l'appelant recharge alors l'instantané complet). */
export function applyLumyDelta(prev: LumySnapshot, delta: LumySnapshotDelta): LumySnapshot | null {
  let missing = false;
  const merge = <T extends { id: string }>(
    before: readonly T[],
    d: { order: readonly string[]; changed: readonly T[] },
  ): T[] => {
    const byId = new Map([...before, ...d.changed].map((x) => [x.id, x]));
    return d.order.flatMap((id) => {
      const item = byId.get(id);
      if (!item) missing = true;
      return item ? [item] : [];
    });
  };
  const next: LumySnapshot = {
    ...delta,
    tasks: merge(prev.tasks, delta.tasks),
    routines: merge(prev.routines, delta.routines),
    approvals: merge(prev.approvals, delta.approvals),
    inbox: merge(prev.inbox, delta.inbox),
    spaces: merge(prev.spaces, delta.spaces),
    stage: delta.stage === undefined ? prev.stage : delta.stage,
  };
  return missing ? null : next;
}
