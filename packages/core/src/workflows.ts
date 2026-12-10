import {
  ProtocolError,
  childLists,
  cronMatches,
  nextCronRun,
  parseCron,
  validateStepTree,
  type AgentEvent,
  type Engine,
  type Provider,
  type WorkflowDraft,
  type WorkflowInfo,
  type WorkflowPatch,
  type WorkflowRun,
  type WorkflowRunStatus,
  type WorkflowOperator,
  type WorkflowRunTrigger,
  type WorkflowStep,
  type WorkflowStepInput,
  type WorkflowStepResult,
  type WorkflowTrigger,
  type WorkflowWaiting,
} from '@lumio/protocol';
import { and, desc, eq, gt, inArray, lte } from 'drizzle-orm';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { AgentService } from './agents';
import { extractJson, schemaInstruction, validateJson } from './json-schema';
import { silentLogger, type Logger } from './logger';
import type { SessionManager } from './session-manager';
import type { LumioDb } from './storage/db';
import { workflowRuns, workflows } from './storage/schema';

type WorkflowRow = typeof workflows.$inferSelect;
type RunRow = typeof workflowRuns.$inferSelect;

export type WorkflowChange =
  | { type: 'updated'; workflow: WorkflowInfo }
  | { type: 'removed'; workflowId: string }
  | { type: 'run'; run: WorkflowRun };

/** Durée maximale d'une étape IA. */
const AI_TIMEOUT_MS = 10 * 60_000;
const HTTP_TIMEOUT_MS = 30_000;
const MAX_OUTPUT = 100_000;
const KEEP_RUNS = 50;

export interface WorkflowServiceOptions {
  engineFor: (provider: Provider) => Engine;
  logger?: Logger;
  now?: () => number;
  /** Injectable pour les tests. */
  fetch?: typeof fetch;
  /** Échec de planification cron (lancement impossible) : alimente les notifications. */
  onCronError?: (workflow: WorkflowInfo, error: string) => void;
}

export interface RenderContext {
  triggerText: string;
  last: string;
  workflowName: string;
  outputs: Map<string, string>;
  now: number;
  /** Corps brut reçu (webhook). */
  triggerBody?: string;
  /** Corps analysé si JSON valide (webhook). */
  triggerJson?: unknown;
  /** Paramètres d'URL (webhook). */
  triggerQuery?: Record<string, string>;
  /** Objets JSON des étapes (`outputSchema`, `parseJson`, `parallel`). */
  jsons?: Map<string, unknown>;
  /** Objet JSON de la dernière étape. */
  lastJson?: unknown;
}

const stringify = (v: unknown): string =>
  v === undefined || v === null
    ? ''
    : typeof v === 'string'
      ? v
      : typeof v === 'object'
        ? JSON.stringify(v)
        : String(v);

/** Accès par chemin pointé (`a.b.0.c`) ; chemin introuvable → `undefined` (jamais d'exception, pas de prototype). */
export function getPath(root: unknown, parts: string[]): unknown {
  let cur = root;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) cur = /^\d+$/.test(p) ? cur[Number(p)] : undefined;
    else if (typeof cur === 'object')
      cur = Object.prototype.hasOwnProperty.call(cur, p)
        ? (cur as Record<string, unknown>)[p]
        : undefined;
    else return undefined;
  }
  return cur;
}

/**
 * Remplace `{{trigger.text}}`, `{{trigger.body}}`, `{{trigger.json.<chemin>}}`, `{{trigger.query.<clé>}}`, `{{last}}`,
 * `{{last.json.<chemin>}}`, `{{now}}`, `{{workflow.name}}`, `{{steps.<id>.output}}`, `{{steps.<id>.json.<chemin>}}` ;
 * inconnu ou chemin introuvable → vide.
 */
export function renderTemplate(tpl: string, ctx: RenderContext): string {
  return tpl.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, path: string) => {
    if (path === 'trigger.text') return ctx.triggerText;
    if (path === 'trigger.body') return ctx.triggerBody ?? ctx.triggerText;
    if (path === 'last') return ctx.last;
    if (path === 'workflow.name') return ctx.workflowName;
    if (path === 'now')
      return new Date(ctx.now).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' });
    const parts = path.split('.');
    if (parts[0] === 'trigger' && parts[1] === 'json')
      return stringify(getPath(ctx.triggerJson, parts.slice(2)));
    if (parts[0] === 'trigger' && parts[1] === 'query' && parts.length === 3)
      return ctx.triggerQuery?.[parts[2]!] ?? '';
    if (parts[0] === 'last' && parts[1] === 'json')
      return stringify(getPath(ctx.lastJson, parts.slice(2)));
    if (parts[0] === 'steps' && /^[a-z][a-z0-9_]*$/.test(parts[1] ?? '')) {
      const id = parts[1]!;
      if (parts[2] === 'output' && parts.length === 3) return ctx.outputs.get(id) ?? '';
      if (parts[2] === 'json') return stringify(getPath(ctx.jsons?.get(id), parts.slice(3)));
    }
    return '';
  });
}

/**
 * Donne un identifiant à chaque étape (`step1`… au premier niveau, `sub1`… dans les sous-étapes) et applique les
 * garde-fous de l'arbre (profondeur, total, identifiants uniques).
 */
export function normalizeSteps(steps: readonly WorkflowStepInput[]): WorkflowStep[] {
  const issue = validateStepTree(steps);
  if (issue) throw new ProtocolError('invalid_message', issue);
  const used = new Set<string>();
  const collect = (list: readonly unknown[]): void => {
    for (const s of list as Array<{ id?: string; type: string }>) {
      if (s.id) used.add(s.id);
      for (const l of childLists(s)) collect(l);
    }
  };
  collect(steps);
  let counter = 0;
  const assign = (list: readonly unknown[], top: boolean): unknown[] =>
    (list as Array<Record<string, unknown> & { id?: string; type: string }>).map((s, i) => {
      let id = s.id;
      if (!id) {
        if (top) {
          id = `step${i + 1}`;
          if (used.has(id))
            throw new ProtocolError('invalid_message', `Identifiant d'étape en double : « ${id} »`);
        } else {
          do id = `sub${++counter}`;
          while (used.has(id));
        }
        used.add(id);
      }
      const out: Record<string, unknown> = { ...s, id };
      if (s.type === 'branch') {
        out['then'] = assign((s['then'] as unknown[]) ?? [], false);
        if (s['else'] !== undefined) out['else'] = assign(s['else'] as unknown[], false);
      } else if (s.type === 'parallel')
        out['steps'] = assign((s['steps'] as unknown[]) ?? [], false);
      return out;
    });
  return assign(steps, true) as WorkflowStep[];
}

/** Opérateurs partagés par `condition` et `branch`. */
export function conditionHolds(
  operator: WorkflowOperator,
  value: string,
  operand: string,
): boolean {
  const num = (s: string) => (s.trim() === '' ? NaN : Number(s.trim().replace(',', '.')));
  switch (operator) {
    case 'contains':
      return value.toLowerCase().includes(operand.toLowerCase());
    case 'not_contains':
      return !value.toLowerCase().includes(operand.toLowerCase());
    case 'equals':
      return value.trim() === operand.trim();
    case 'not_equals':
      return value.trim() !== operand.trim();
    case 'matches':
      return new RegExp(operand, 'i').test(value);
    case 'empty':
      return value.trim() === '';
    case 'not_empty':
      return value.trim() !== '';
    case 'gt':
      return num(value) > num(operand);
    case 'lt':
      return num(value) < num(operand);
    case 'gte':
      return num(value) >= num(operand);
    case 'lte':
      return num(value) <= num(operand);
  }
}

const clip = (s: string) => (s.length > MAX_OUTPUT ? `${s.slice(0, MAX_OUTPUT)}\n…[tronqué]` : s);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Données du déclencheur, conservées pour les modèles `{{trigger.*}}` (et la reprise après validation humaine). */
export interface TriggerData {
  text: string;
  body: string;
  json?: unknown;
  query: Record<string, string>;
}

/** Entrée d'un appel webhook (déjà borné en taille par la route HTTP). */
export interface WebhookInput {
  body: string;
  query?: Record<string, string>;
}

/** Chemin d'une étape dans l'arbre : `[2, 'then', 0]` = 3ᵉ étape, branche `then`, 1ʳᵉ sous-étape. */
type StepPath = Array<number | 'then' | 'else'>;

interface ExecCtx extends RenderContext {
  outputs: Map<string, string>;
  jsons: Map<string, unknown>;
  trigger: TriggerData;
  /** Renseigné quand l'exécution s'arrête sur une validation humaine. */
  pending?: { pointer: StepPath; waiting: WorkflowWaiting };
}

/** Ce qui est persisté pour reprendre un run en attente (survit à un redémarrage). */
interface RunState {
  v: 1;
  workflowName: string;
  /** Arbre figé au moment du lancement : modifier le workflow ne perturbe pas un run en attente. */
  steps: WorkflowStep[];
  trigger: TriggerData;
  outputs: Record<string, string>;
  jsons: Record<string, unknown>;
  last: string;
  lastJson?: unknown;
  pointer: StepPath;
  waiting: WorkflowWaiting;
}

type Flow = 'ok' | 'stopped' | 'error' | 'waiting';

export const hashSecret = (secret: string): string =>
  createHash('sha256').update(secret).digest('hex');
const newSecret = (): string => `whsec_${randomBytes(32).toString('base64url')}`;

/** Chemin d'appel du webhook d'un workflow. */
export const webhookPath = (workflowId: string): string => `/api/webhooks/workflows/${workflowId}`;

/** Déduit `{{trigger.*}}` d'un appel webhook : corps brut, JSON éventuel, champ `text` s'il existe. */
export function triggerFromWebhook(input: WebhookInput): TriggerData {
  const body = input.body;
  let json: unknown;
  const t = body.trim();
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      json = JSON.parse(t);
    } catch {
      json = undefined;
    }
  }
  const field = (json as { text?: unknown } | undefined)?.text;
  return {
    text: typeof field === 'string' ? field : body,
    body,
    ...(json !== undefined ? { json } : {}),
    query: input.query ?? {},
  };
}

/**
 * Workflows : déclencheur (manuel, cron ou webhook) puis étapes. Les étapes IA tournent dans une conversation
 * éphémère (mode `auto`, outils MCP globaux), supprimée en fin d'étape. Un workflow créé par l'IA est toujours
 * désactivé : un humain doit l'activer (il s'exécute ensuite sans validation, comme un agent planifié).
 * v2 : `branch`, `parallel`, `approval` (le run est persisté en `waiting_approval` puis repris à l'étape suivante).
 */
export class WorkflowService {
  private readonly listeners = new Set<(change: WorkflowChange) => void>();
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly doFetch: typeof fetch;
  private readonly fired = new Map<string, number>();
  private readonly active = new Map<string, Promise<WorkflowRun>>();
  /** Conversations éphémères en cours d'exécution (elles n'ont pas accès au MCP des workflows : pas de récursion). */
  private readonly sessions = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly db: LumioDb,
    private readonly manager: SessionManager,
    private readonly agents: AgentService,
    private readonly options: WorkflowServiceOptions,
  ) {
    this.logger = options.logger ?? silentLogger;
    this.now = options.now ?? Date.now;
    this.doFetch = options.fetch ?? fetch;
    // Exécutions interrompues par un arrêt du cœur (celles qui attendent une validation survivent).
    const stale = this.db
      .select()
      .from(workflowRuns)
      .where(eq(workflowRuns.status, 'running'))
      .all();
    for (const r of stale) {
      this.db
        .update(workflowRuns)
        .set({ status: 'error', endedAt: this.now(), error: 'Interrompu (arrêt de Lumio)' })
        .where(eq(workflowRuns.id, r.id))
        .run();
      this.db
        .update(workflows)
        .set({ lastStatus: 'error' })
        .where(eq(workflows.id, r.workflowId))
        .run();
    }
    this.expireDue();
  }

  subscribe(listener: (change: WorkflowChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(change: WorkflowChange): void {
    for (const l of this.listeners) l(change);
  }

  /** La session appartient-elle à une exécution de workflow ? */
  isWorkflowSession(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  // ---------- lecture ----------

  private row(id: string): WorkflowRow {
    const r = this.db.select().from(workflows).where(eq(workflows.id, id)).get();
    if (!r) throw new ProtocolError('unknown_workflow', `Workflow inconnu : ${id}`);
    return r;
  }

  private pendingCount(workflowId: string): number {
    return this.db
      .select({ id: workflowRuns.id })
      .from(workflowRuns)
      .where(
        and(eq(workflowRuns.workflowId, workflowId), eq(workflowRuns.status, 'waiting_approval')),
      )
      .all().length;
  }

  private info(r: WorkflowRow): WorkflowInfo {
    const trigger = JSON.parse(r.triggerJson) as WorkflowTrigger;
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      enabled: r.enabled,
      trigger,
      steps: JSON.parse(r.stepsJson) as WorkflowStep[],
      origin: r.origin,
      lastRunAt: r.lastRunAt,
      lastStatus: r.lastStatus,
      nextRunAt:
        r.enabled && trigger.type === 'schedule'
          ? nextCronRun(trigger.cron, new Date(this.now()))
          : null,
      webhook:
        trigger.type === 'webhook'
          ? { path: webhookPath(r.id), hasSecret: !!r.webhookDigest }
          : null,
      pendingApprovals: this.pendingCount(r.id),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  list(): WorkflowInfo[] {
    return this.db
      .select()
      .from(workflows)
      .all()
      .map((r) => this.info(r))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }

  get(id: string): WorkflowInfo {
    return this.info(this.row(id));
  }

  /** Par identifiant ou nom (insensible à la casse). */
  find(query: string): WorkflowInfo | undefined {
    const q = query.trim();
    const all = this.list();
    return all.find((w) => w.id === q) ?? all.find((w) => w.name.toLowerCase() === q.toLowerCase());
  }

  runs(workflowId: string): WorkflowRun[] {
    this.row(workflowId);
    return this.db
      .select()
      .from(workflowRuns)
      .where(eq(workflowRuns.workflowId, workflowId))
      .orderBy(desc(workflowRuns.startedAt))
      .limit(KEEP_RUNS)
      .all()
      .map((r) => this.runInfo(r));
  }

  /** Exécutions en attente de validation humaine (tous workflows). */
  pendingRuns(): WorkflowRun[] {
    return this.db
      .select()
      .from(workflowRuns)
      .where(eq(workflowRuns.status, 'waiting_approval'))
      .all()
      .map((r) => this.runInfo(r));
  }

  /** Exécutions terminées en échec (erreur, expiration, rejet) depuis `since` (ms epoch). */
  recentErrorRuns(since: number): WorkflowRun[] {
    return this.db
      .select()
      .from(workflowRuns)
      .where(
        and(
          inArray(workflowRuns.status, ['error', 'timed_out', 'cancelled']),
          gt(workflowRuns.endedAt, since),
        ),
      )
      .orderBy(desc(workflowRuns.endedAt))
      .all()
      .map((r) => this.runInfo(r));
  }

  private runRow(runId: string): RunRow {
    const r = this.db.select().from(workflowRuns).where(eq(workflowRuns.id, runId)).get();
    if (!r) throw new ProtocolError('unknown_workflow', `Exécution inconnue : ${runId}`);
    return r;
  }

  private runInfo(r: RunRow, currentStepId: string | null = null): WorkflowRun {
    const run: WorkflowRun = {
      id: r.id,
      workflowId: r.workflowId,
      trigger: r.trigger,
      status: r.status,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      currentStepId,
      results: JSON.parse(r.resultsJson) as WorkflowStepResult[],
      error: r.error,
    };
    if (r.status === 'waiting_approval' && r.stateJson)
      run.waiting = (JSON.parse(r.stateJson) as RunState).waiting;
    return run;
  }

  // ---------- écriture ----------

  private ensureUniqueName(name: string, exceptId?: string): void {
    const other = this.find(name);
    if (other && other.id !== exceptId && other.name.toLowerCase() === name.trim().toLowerCase())
      throw new ProtocolError('invalid_message', `Un workflow s'appelle déjà « ${other.name} »`);
  }

  /** Le secret fourni dans le déclencheur est ignoré : il est toujours généré par le cœur. */
  private cleanTrigger(t: WorkflowTrigger): WorkflowTrigger {
    return t.type === 'webhook' ? { type: 'webhook', responseMode: t.responseMode } : t;
  }

  create(draft: WorkflowDraft, origin: 'user' | 'ai' = 'user'): WorkflowInfo {
    return this.createWithSecret(draft, origin).workflow;
  }

  /** Comme `create`, et renvoie le secret du webhook (une seule fois ; jamais pour une création par l'IA). */
  createWithSecret(
    draft: WorkflowDraft,
    origin: 'user' | 'ai' = 'user',
  ): { workflow: WorkflowInfo; webhookSecret?: string } {
    this.ensureUniqueName(draft.name);
    const now = this.now();
    const secret = draft.trigger.type === 'webhook' ? newSecret() : null;
    const row: WorkflowRow = {
      id: randomUUID(),
      name: draft.name.trim(),
      description: draft.description,
      // Garde-fou : ce que l'IA crée ne s'exécute pas seul tant qu'un humain ne l'a pas activé.
      enabled: origin === 'ai' ? false : draft.enabled,
      triggerJson: JSON.stringify(this.cleanTrigger(draft.trigger)),
      stepsJson: JSON.stringify(normalizeSteps(draft.steps)),
      origin,
      lastRunAt: null,
      lastStatus: null,
      webhookDigest: secret ? hashSecret(secret) : null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(workflows).values(row).run();
    const workflow = this.info(row);
    this.notify({ type: 'updated', workflow });
    return { workflow, ...(secret && origin === 'user' ? { webhookSecret: secret } : {}) };
  }

  update(id: string, patch: WorkflowPatch, byAi = false): WorkflowInfo {
    return this.updateWithSecret(id, patch, byAi).workflow;
  }

  updateWithSecret(
    id: string,
    patch: WorkflowPatch,
    byAi = false,
  ): { workflow: WorkflowInfo; webhookSecret?: string } {
    const current = this.row(id);
    if (patch.name !== undefined) this.ensureUniqueName(patch.name, id);
    const set: Partial<WorkflowRow> = { updatedAt: this.now() };
    if (patch.name !== undefined) set.name = patch.name.trim();
    if (patch.description !== undefined) set.description = patch.description;
    // L'IA ne peut pas activer un workflow, et toute modification par l'IA le désactive (à revalider).
    if (byAi) set.enabled = false;
    else if (patch.enabled !== undefined) set.enabled = patch.enabled;
    let secret: string | undefined;
    if (patch.trigger !== undefined) {
      set.triggerJson = JSON.stringify(this.cleanTrigger(patch.trigger));
      if (patch.trigger.type !== 'webhook') set.webhookDigest = null;
      else if (!current.webhookDigest) {
        // Nouveau webhook : secret généré ici ; si c'est l'IA qui l'a demandé, personne ne le connaît (rotation dans l'onglet).
        const fresh = newSecret();
        set.webhookDigest = hashSecret(fresh);
        if (!byAi) secret = fresh;
      }
    }
    if (patch.steps !== undefined) set.stepsJson = JSON.stringify(normalizeSteps(patch.steps));
    this.db.update(workflows).set(set).where(eq(workflows.id, id)).run();
    const workflow = this.get(id);
    this.notify({ type: 'updated', workflow });
    return { workflow, ...(secret ? { webhookSecret: secret } : {}) };
  }

  remove(id: string): void {
    this.row(id);
    this.db.delete(workflows).where(eq(workflows.id, id)).run();
    this.fired.delete(id);
    this.notify({ type: 'removed', workflowId: id });
  }

  // ---------- webhook ----------

  /** Régénère le secret (l'ancien cesse de fonctionner) ; le nouveau n'est renvoyé qu'ici. */
  rotateWebhookSecret(id: string): { workflow: WorkflowInfo; secret: string } {
    const r = this.row(id);
    if ((JSON.parse(r.triggerJson) as WorkflowTrigger).type !== 'webhook')
      throw new ProtocolError('invalid_message', "Ce workflow n'a pas de déclencheur webhook");
    const secret = newSecret();
    this.db
      .update(workflows)
      .set({ webhookDigest: hashSecret(secret) })
      .where(eq(workflows.id, id))
      .run();
    const workflow = this.get(id);
    this.notify({ type: 'updated', workflow });
    return { workflow, secret };
  }

  /** Vérifie le secret présenté (comparaison en temps constant des empreintes). */
  verifyWebhookSecret(id: string, presented: string): 'ok' | 'invalid' | 'unknown' {
    const r = this.db.select().from(workflows).where(eq(workflows.id, id)).get();
    const isWebhook = r && (JSON.parse(r.triggerJson) as WorkflowTrigger).type === 'webhook';
    const expected = Buffer.from(
      isWebhook && r.webhookDigest ? r.webhookDigest : hashSecret(randomUUID()),
      'hex',
    );
    const given = Buffer.from(hashSecret(presented), 'hex');
    const same = expected.length === given.length && timingSafeEqual(expected, given);
    if (!isWebhook) return 'unknown';
    return same && r.webhookDigest ? 'ok' : 'invalid';
  }

  /** Lance un workflow depuis un appel webhook (jamais si désactivé). */
  startWebhook(
    id: string,
    input: WebhookInput,
  ): { run: WorkflowRun; done: Promise<WorkflowRun>; responseMode: 'async' | 'sync' } {
    const wf = this.get(id);
    if (wf.trigger.type !== 'webhook')
      throw new ProtocolError('invalid_message', "Ce workflow n'a pas de déclencheur webhook");
    if (!wf.enabled) throw new ProtocolError('invalid_message', `« ${wf.name} » est désactivé`);
    return {
      ...this.start(id, 'webhook', '', triggerFromWebhook(input)),
      responseMode: wf.trigger.responseMode,
    };
  }

  // ---------- exécution ----------

  /** Démarre une exécution : renvoie tout de suite l'exécution en cours et une promesse de son résultat final. */
  start(
    id: string,
    trigger: WorkflowRunTrigger,
    text = '',
    data?: TriggerData,
  ): { run: WorkflowRun; done: Promise<WorkflowRun> } {
    const wf = this.get(id);
    if (this.active.has(id))
      throw new ProtocolError('invalid_message', `« ${wf.name} » est déjà en cours d'exécution`);
    if (wf.steps.length === 0)
      throw new ProtocolError('invalid_message', `« ${wf.name} » n'a aucune étape`);
    const startedAt = this.now();
    const row: RunRow = {
      id: randomUUID(),
      workflowId: id,
      trigger,
      status: 'running',
      startedAt,
      endedAt: null,
      resultsJson: '[]',
      error: null,
      stateJson: null,
      waitingUntil: null,
    };
    this.db.insert(workflowRuns).values(row).run();
    this.db
      .update(workflows)
      .set({ lastRunAt: startedAt, lastStatus: 'running' })
      .where(eq(workflows.id, id))
      .run();
    const run = this.runInfo(row, wf.steps[0]!.id);
    this.notify({ type: 'run', run });
    this.notify({ type: 'updated', workflow: this.get(id) });
    const triggerData: TriggerData = data ?? { text, body: text, query: {} };
    const ctx: ExecCtx = {
      triggerText: triggerData.text,
      triggerBody: triggerData.body,
      triggerJson: triggerData.json,
      triggerQuery: triggerData.query,
      trigger: triggerData,
      last: '',
      workflowName: wf.name,
      outputs: new Map(),
      jsons: new Map(),
      now: this.now(),
    };
    const done = this.execute(wf.id, wf.steps, run, ctx, null).finally(() =>
      this.active.delete(id),
    );
    this.active.set(id, done);
    return { run, done };
  }

  private save(
    run: WorkflowRun,
    extra?: { stateJson: string | null; waitingUntil: number | null },
  ): void {
    this.db
      .update(workflowRuns)
      .set({
        status: run.status,
        endedAt: run.endedAt,
        resultsJson: JSON.stringify(run.results),
        error: run.error,
        ...(extra ?? {}),
      })
      .where(eq(workflowRuns.id, run.id))
      .run();
    this.notify({ type: 'run', run: { ...run, results: [...run.results] } });
  }

  /** Exécute (ou reprend, si `resume` est donné) l'arbre d'étapes jusqu'à la fin ou jusqu'à une validation humaine. */
  private async execute(
    workflowId: string,
    steps: WorkflowStep[],
    run: WorkflowRun,
    ctx: ExecCtx,
    resume: StepPath | null,
  ): Promise<WorkflowRun> {
    const flow = await this.runList(steps, ctx, run, null, [], resume, null);
    const status: WorkflowRunStatus =
      flow === 'ok'
        ? 'success'
        : flow === 'waiting'
          ? 'waiting_approval'
          : flow === 'stopped'
            ? 'stopped'
            : 'error';
    run.status = status;
    run.currentStepId = null;
    if (flow === 'waiting' && ctx.pending) {
      run.endedAt = null;
      run.waiting = ctx.pending.waiting;
      const state: RunState = {
        v: 1,
        workflowName: ctx.workflowName,
        steps,
        trigger: ctx.trigger,
        outputs: Object.fromEntries(ctx.outputs),
        jsons: Object.fromEntries(ctx.jsons),
        last: ctx.last,
        ...(ctx.lastJson !== undefined ? { lastJson: ctx.lastJson } : {}),
        pointer: ctx.pending.pointer,
        waiting: ctx.pending.waiting,
      };
      this.save(run, {
        stateJson: JSON.stringify(state),
        waitingUntil: ctx.pending.waiting.expiresAt,
      });
    } else {
      run.endedAt = this.now();
      run.waiting = null;
      this.save(run, { stateJson: null, waitingUntil: null });
      this.prune(workflowId);
    }
    this.db.update(workflows).set({ lastStatus: status }).where(eq(workflows.id, workflowId)).run();
    this.notify({ type: 'updated', workflow: this.get(workflowId) });
    return run;
  }

  private prune(workflowId: string): void {
    const old = this.db
      .select({ id: workflowRuns.id, status: workflowRuns.status })
      .from(workflowRuns)
      .where(eq(workflowRuns.workflowId, workflowId))
      .orderBy(desc(workflowRuns.startedAt))
      .all()
      .slice(KEEP_RUNS);
    // Une exécution qui attend une validation n'est jamais purgée.
    for (const o of old)
      if (o.status !== 'waiting_approval')
        this.db.delete(workflowRuns).where(eq(workflowRuns.id, o.id)).run();
  }

  /**
   * Exécute une liste d'étapes. `resume` : reste du chemin vers l'étape `approval` déjà résolue (les étapes
   * précédentes sont sautées, l'étape résolue est considérée comme faite).
   */
  private async runList(
    steps: readonly WorkflowStep[],
    ctx: ExecCtx,
    run: WorkflowRun,
    parentId: string | null,
    path: StepPath,
    resume: StepPath | null,
    guard: { aborted: boolean } | null,
  ): Promise<Flow> {
    const from = resume ? (resume[0] as number) : 0;
    for (let i = from; i < steps.length; i++) {
      const rest = resume && i === from ? resume.slice(1) : null;
      const flow = await this.runOne(steps[i]!, ctx, run, parentId, [...path, i], rest, guard);
      if (flow !== 'ok') return flow;
    }
    return 'ok';
  }

  private record(ctx: ExecCtx, step: WorkflowStep, output: string, json: unknown): void {
    ctx.outputs.set(step.id, output);
    if (json !== undefined) ctx.jsons.set(step.id, json);
    else ctx.jsons.delete(step.id);
    ctx.last = output;
    ctx.lastJson = json;
    ctx.now = this.now();
  }

  private async runOne(
    step: WorkflowStep,
    ctx: ExecCtx,
    run: WorkflowRun,
    parentId: string | null,
    path: StepPath,
    resume: StepPath | null,
    guard: { aborted: boolean } | null,
  ): Promise<Flow> {
    // Reprise : l'étape `approval` visée est déjà résolue (sortie enregistrée par `resolveApproval`).
    if (resume && step.type === 'approval') return 'ok';
    const t0 = this.now();
    const base = (over: Partial<WorkflowStepResult>): WorkflowStepResult => ({
      stepId: step.id,
      status: 'success',
      output: '',
      error: null,
      durationMs: 0,
      ...(parentId ? { parentId } : {}),
      ...over,
    });
    const fail = (message: string): void => {
      run.error ??= `Étape « ${step.label || step.id} » : ${message}`;
    };

    if (step.type === 'branch' || step.type === 'parallel') {
      let entry: WorkflowStepResult;
      let flow: Flow;
      if (step.type === 'branch') {
        let taken: 'then' | 'else';
        if (resume) {
          taken = resume[0] as 'then' | 'else';
          entry = run.results.find((r) => r.stepId === step.id) ?? base({});
        } else {
          run.currentStepId = step.id;
          entry = base({ status: 'running' });
          try {
            const value = renderTemplate(step.value, ctx);
            const ok = conditionHolds(step.operator, value, renderTemplate(step.operand, ctx));
            taken = ok ? 'then' : 'else';
          } catch (e) {
            entry.status = 'error';
            entry.error = errMsg(e);
            entry.durationMs = Math.max(0, this.now() - t0);
            run.results.push(entry);
            fail(entry.error);
            this.save(run);
            return 'error';
          }
          entry.branch = taken;
          run.results.push(entry);
          this.save(run);
        }
        const list = (taken === 'then' ? step.then : step.else) ?? [];
        flow = await this.runList(
          list as WorkflowStep[],
          ctx,
          run,
          step.id,
          [...path, taken],
          resume ? resume.slice(1) : null,
          guard,
        );
      } else {
        run.currentStepId = step.id;
        entry = base({ status: 'running' });
        run.results.push(entry);
        this.save(run);
        flow = await this.runParallel(step, ctx, run, path, guard);
      }
      if (flow !== 'waiting') {
        const agg = step.type === 'parallel' ? this.parallelJson(step, ctx) : undefined;
        if (agg) {
          entry.output = clip(JSON.stringify(agg));
          entry.json = agg;
          this.record(ctx, step, entry.output, agg);
        } else {
          entry.output = ctx.last;
          if (ctx.lastJson !== undefined) entry.json = ctx.lastJson;
          this.record(ctx, step, ctx.last, ctx.lastJson);
        }
      }
      entry.status =
        flow === 'error'
          ? 'error'
          : flow === 'stopped'
            ? 'stopped'
            : flow === 'waiting'
              ? 'waiting'
              : 'success';
      if (flow === 'error') entry.error = 'Une sous-étape a échoué';
      entry.durationMs = Math.max(0, this.now() - t0);
      this.save(run);
      return flow;
    }

    // Étapes simples.
    run.currentStepId = step.id;
    this.save(run);
    if (step.type === 'approval') {
      if (guard) throw new Error("Une validation humaine n'est pas possible dans un « parallel »");
      const content = renderTemplate(step.content, ctx);
      const waiting: WorkflowWaiting = {
        stepId: step.id,
        prompt: renderTemplate(step.prompt, ctx),
        content,
        editable: step.editable,
        expiresAt: this.now() + step.timeoutMinutes * 60_000,
      };
      run.results.push(base({ status: 'waiting', output: clip(content) }));
      ctx.pending = { pointer: path, waiting };
      return 'waiting';
    }
    const result = base({});
    let stop = false;
    try {
      const out = await this.runStep(step, ctx);
      result.output = clip(out.output);
      if (out.json !== undefined) result.json = out.json;
      stop = !!out.stop;
      if (stop) result.status = 'stopped';
    } catch (e) {
      result.status = 'error';
      result.error = errMsg(e);
    }
    if (guard?.aborted) return 'ok'; // `parallel` en failFast déjà échoué : résultat ignoré.
    result.durationMs = Math.max(0, this.now() - t0);
    run.results.push(result);
    this.record(ctx, step, result.output, result.json);
    if (result.status === 'error') {
      fail(result.error ?? '');
      return 'error';
    }
    return stop ? 'stopped' : 'ok';
  }

  /** Sous-étapes concurrentes : chacune a son `{{last}}` (celui d'avant le `parallel`), les sorties sont partagées. */
  private async runParallel(
    step: Extract<WorkflowStep, { type: 'parallel' }>,
    ctx: ExecCtx,
    run: WorkflowRun,
    path: StepPath,
    outer: { aborted: boolean } | null,
  ): Promise<Flow> {
    const guard = outer ?? { aborted: false };
    const flows: Flow[] = [];
    await new Promise<void>((resolve) => {
      let pending = step.steps.length;
      step.steps.forEach((child, i) => {
        const sub: ExecCtx = { ...ctx };
        void this.runOne(child as WorkflowStep, sub, run, step.id, [...path, i], null, guard)
          .catch((e): Flow => {
            run.error ??= `Étape « ${(child as WorkflowStep).id} » : ${errMsg(e)}`;
            return 'error';
          })
          .then((f) => {
            flows.push(f);
            if (f === 'error' && step.failFast) {
              guard.aborted = true;
              resolve();
            }
            if (--pending === 0) resolve();
          });
      });
    });
    ctx.now = this.now();
    if (flows.includes('error')) return 'error';
    if (flows.includes('stopped')) return 'stopped';
    return 'ok';
  }

  private parallelJson(
    step: Extract<WorkflowStep, { type: 'parallel' }>,
    ctx: ExecCtx,
  ): Record<string, unknown> {
    const agg: Record<string, unknown> = {};
    for (const c of step.steps as WorkflowStep[]) {
      if (!ctx.outputs.has(c.id)) continue;
      agg[c.id] = ctx.jsons.has(c.id) ? ctx.jsons.get(c.id) : ctx.outputs.get(c.id);
    }
    return agg;
  }

  private async runStep(
    step: Exclude<WorkflowStep, { type: 'branch' | 'parallel' | 'approval' }>,
    ctx: ExecCtx,
  ): Promise<{ output: string; json?: unknown; stop?: boolean }> {
    const r = (tpl: string) => renderTemplate(tpl, ctx);
    switch (step.type) {
      case 'ai': {
        const prompt = r(step.prompt);
        return step.outputSchema
          ? this.structured(step.outputSchema, prompt, (p) => this.runAi(ctx.workflowName, step, p))
          : { output: await this.runAi(ctx.workflowName, step, prompt) };
      }
      case 'agent': {
        const message = r(step.message);
        const ask = (m: string) => this.agents.ask(null, step.agent, m);
        return step.outputSchema
          ? this.structured(step.outputSchema, message, ask)
          : { output: await ask(message) };
      }
      case 'transform':
        return { output: r(step.template) };
      case 'condition': {
        const value = r(step.value);
        const ok = conditionHolds(step.operator, value, r(step.operand));
        return { output: value, stop: !ok };
      }
      case 'http': {
        const body = await this.runHttp(step, r);
        if (!step.parseJson) return { output: body };
        try {
          return { output: body, json: JSON.parse(body) as unknown };
        } catch {
          throw new Error('La réponse HTTP n’est pas du JSON valide');
        }
      }
    }
  }

  /**
   * Sortie structurée : consigne JSON ajoutée au prompt, validation contre le schéma, un seul nouvel essai avec
   * l'erreur de validation avant d'échouer. `output` = JSON canonique, `json` = objet parsé.
   */
  private async structured(
    schema: unknown,
    prompt: string,
    ask: (prompt: string) => Promise<string>,
  ): Promise<{ output: string; json: unknown }> {
    const check = (text: string): { ok: true; json: unknown } | { ok: false; error: string } => {
      const parsed = extractJson(text);
      if (!parsed.ok) return parsed;
      const errors = validateJson(schema, parsed.value);
      if (errors.length) return { ok: false, error: errors.slice(0, 5).join(' ; ') };
      const size = JSON.stringify(parsed.value).length;
      if (size > MAX_OUTPUT)
        return { ok: false, error: `JSON trop volumineux (${size} caractères)` };
      return { ok: true, json: parsed.value };
    };
    const full = prompt + schemaInstruction(schema);
    const first = await ask(full);
    let res = check(first);
    if (!res.ok) {
      const retry = await ask(
        `${full}\n\nTa réponse précédente est invalide : ${res.error}.\nRéponse précédente :\n${first.slice(0, 2_000)}\n\nCorrige-la et réponds de nouveau UNIQUEMENT avec le JSON conforme.`,
      );
      res = check(retry);
      if (!res.ok) throw new Error(`Sortie JSON invalide après nouvel essai : ${res.error}`);
    }
    return { output: JSON.stringify(res.json), json: res.json };
  }

  private async runHttp(
    step: Extract<WorkflowStep, { type: 'http' }>,
    r: (tpl: string) => string,
  ): Promise<string> {
    const url = new URL(r(step.url));
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new Error('Seules les adresses http(s) sont autorisées');
    const headers = Object.fromEntries(Object.entries(step.headers).map(([k, v]) => [k, r(v)]));
    const res = await this.doFetch(url, {
      method: step.method,
      headers,
      ...(step.method !== 'GET' && step.body ? { body: r(step.body) } : {}),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} : ${body.slice(0, 500)}`);
    return body;
  }

  /** Conversation éphémère : envoie la consigne, renvoie le dernier message de l'IA, puis supprime la conversation. */
  private async runAi(
    workflowName: string,
    step: Extract<WorkflowStep, { type: 'ai' }>,
    prompt: string,
  ): Promise<string> {
    const session = this.manager.create({
      kind: 'chat',
      provider: step.provider,
      engine: this.options.engineFor(step.provider),
      title: `Workflow · ${workflowName}`,
      ...(step.model ? { model: step.model } : {}),
      ...(step.effort ? { effort: step.effort } : {}),
      permissionMode: 'auto',
    });
    this.sessions.add(session.id);
    const texts: string[] = [];
    let unsubscribe = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const done = new Promise<string>((resolve, reject) => {
        timer = setTimeout(() => reject(new Error("L'IA n'a pas répondu à temps")), AI_TIMEOUT_MS);
        unsubscribe = this.manager.subscribe((e: AgentEvent) => {
          if (e.sessionId !== session.id) return;
          if (e.type === 'message.completed') texts.push(e.text);
          else if (e.type === 'turn.completed') resolve(texts.at(-1) ?? '(pas de réponse)');
          else if (e.type === 'error') {
            if (texts.length === 0) reject(new Error(e.message));
            else resolve(texts.at(-1)!);
          }
        });
      });
      done.catch(() => undefined);
      await this.manager.prepareMcp(session.id);
      this.manager.send(session.id, prompt);
      return await done;
    } finally {
      clearTimeout(timer);
      unsubscribe();
      this.sessions.delete(session.id);
      await this.manager.delete(session.id).catch(() => undefined);
    }
  }

  // ---------- validation humaine ----------

  private endWaitingRun(
    row: RunRow,
    state: RunState,
    status: 'cancelled' | 'timed_out',
    message: string,
  ): WorkflowRun {
    const run = this.runInfo(row);
    run.status = status;
    run.endedAt = this.now();
    run.error = message;
    run.waiting = null;
    const entry = run.results.find((r) => r.stepId === state.waiting.stepId);
    if (entry) {
      entry.status = 'stopped';
      entry.error = message;
    }
    this.save(run, { stateJson: null, waitingUntil: null });
    this.db
      .update(workflows)
      .set({ lastStatus: status })
      .where(eq(workflows.id, row.workflowId))
      .run();
    this.prune(row.workflowId);
    this.notify({ type: 'updated', workflow: this.get(row.workflowId) });
    return run;
  }

  /** Passe en `timed_out` les validations dont l'échéance est dépassée ; renvoie les exécutions concernées. */
  expireDue(): WorkflowRun[] {
    const due = this.db
      .select()
      .from(workflowRuns)
      .where(
        and(
          eq(workflowRuns.status, 'waiting_approval'),
          lte(workflowRuns.waitingUntil, this.now()),
        ),
      )
      .all();
    return due.map((row) =>
      this.endWaitingRun(
        row,
        JSON.parse(row.stateJson ?? '{}') as RunState,
        'timed_out',
        'Validation humaine expirée',
      ),
    );
  }

  /**
   * Résout une validation humaine. `approve` : le contenu (éventuellement édité si l'étape est `editable`) devient la
   * sortie de l'étape et le workflow reprend à l'étape suivante ; `reject` : l'exécution est annulée.
   */
  resolveApproval(
    runId: string,
    decision:
      | { action: 'approve'; content?: string | undefined }
      | { action: 'reject'; reason?: string | undefined },
  ): { run: WorkflowRun; done: Promise<WorkflowRun> } {
    let row = this.runRow(runId);
    if (row.status !== 'waiting_approval' || !row.stateJson)
      throw new ProtocolError('invalid_message', "Cette exécution n'attend pas de validation");
    const state = JSON.parse(row.stateJson) as RunState;
    if (state.waiting.expiresAt <= this.now()) {
      const run = this.endWaitingRun(row, state, 'timed_out', 'Validation humaine expirée');
      return { run, done: Promise.resolve(run) };
    }
    if (decision.action === 'reject') {
      const reason = decision.reason?.trim();
      const run = this.endWaitingRun(
        row,
        state,
        'cancelled',
        reason ? `Rejeté : ${reason}` : 'Rejeté par l’utilisateur',
      );
      return { run, done: Promise.resolve(run) };
    }
    if (decision.content !== undefined && !state.waiting.editable)
      throw new ProtocolError(
        'invalid_message',
        "Cette étape n'autorise pas la modification du contenu",
      );
    const content = decision.content ?? state.waiting.content;
    const run = this.runInfo(row);
    run.status = 'running';
    run.waiting = null;
    run.currentStepId = state.waiting.stepId;
    const entry = run.results.find((r) => r.stepId === state.waiting.stepId);
    if (entry) {
      entry.status = 'success';
      entry.output = clip(content);
    }
    const t = content.trim();
    let json: unknown;
    if (t.startsWith('{') || t.startsWith('[')) {
      try {
        json = JSON.parse(t);
      } catch {
        json = undefined;
      }
    }
    if (entry && json !== undefined) entry.json = json;
    const ctx: ExecCtx = {
      triggerText: state.trigger.text,
      triggerBody: state.trigger.body,
      triggerJson: state.trigger.json,
      triggerQuery: state.trigger.query,
      trigger: state.trigger,
      workflowName: state.workflowName,
      outputs: new Map(Object.entries(state.outputs)),
      jsons: new Map(Object.entries(state.jsons)),
      last: state.last,
      lastJson: state.lastJson,
      now: this.now(),
    };
    ctx.outputs.set(state.waiting.stepId, content);
    if (json !== undefined) ctx.jsons.set(state.waiting.stepId, json);
    else ctx.jsons.delete(state.waiting.stepId);
    ctx.last = content;
    ctx.lastJson = json;
    this.db
      .update(workflows)
      .set({ lastStatus: 'running' })
      .where(eq(workflows.id, row.workflowId))
      .run();
    this.save(run, { stateJson: null, waitingUntil: null });
    this.notify({ type: 'updated', workflow: this.get(row.workflowId) });
    row = this.runRow(runId);
    const key = `run:${runId}`;
    const done = this.execute(row.workflowId, state.steps, run, ctx, state.pointer).finally(() =>
      this.active.delete(key),
    );
    this.active.set(key, done);
    return { run, done };
  }

  // ---------- planification ----------

  /** Lance les workflows planifiés (et activés) dont l'échéance tombe maintenant ; expire les validations échues. */
  tick(at: Date = new Date(this.now())): string[] {
    this.expireDue();
    const minute = Math.floor(at.getTime() / 60_000);
    const launched: string[] = [];
    for (const w of this.list()) {
      if (!w.enabled || w.trigger.type !== 'schedule') continue;
      const fields = parseCron(w.trigger.cron);
      if (!fields || !cronMatches(fields, at) || this.fired.get(w.id) === minute) continue;
      this.fired.set(w.id, minute);
      try {
        const { done } = this.start(w.id, 'schedule');
        done.catch((e) => {
          this.logger.warn('workflow : échec', { workflow: w.name, error: errMsg(e) });
          this.options.onCronError?.(w, errMsg(e));
        });
        launched.push(w.id);
      } catch (e) {
        this.logger.warn('exécution planifiée ignorée', { workflow: w.name, error: errMsg(e) });
        this.options.onCronError?.(w, errMsg(e));
      }
    }
    return launched;
  }

  startScheduler(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 20_000);
    this.timer.unref?.();
  }

  stopScheduler(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** Sortie finale d'une exécution (dernière étape de premier niveau), pour la réponse webhook synchrone. */
export function finalOutput(run: WorkflowRun): { output: string; json?: unknown } {
  const last = run.results.filter((r) => !r.parentId).at(-1);
  return { output: last?.output ?? '', ...(last?.json !== undefined ? { json: last.json } : {}) };
}
