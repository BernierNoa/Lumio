import {
  ProtocolError,
  cronMatches,
  nextCronRun,
  parseCron,
  type AgentEvent,
  type Engine,
  type Provider,
  type WorkflowDraft,
  type WorkflowInfo,
  type WorkflowPatch,
  type WorkflowRun,
  type WorkflowRunStatus,
  type WorkflowRunTrigger,
  type WorkflowStep,
  type WorkflowStepInput,
  type WorkflowStepResult,
  type WorkflowTrigger,
} from '@lumio/protocol';
import { desc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { AgentService } from './agents';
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
}

interface RenderContext {
  triggerText: string;
  last: string;
  workflowName: string;
  outputs: Map<string, string>;
  now: number;
}

/** Remplace `{{trigger.text}}`, `{{last}}`, `{{now}}`, `{{workflow.name}}`, `{{steps.<id>.output}}` ; inconnu → vide. */
export function renderTemplate(tpl: string, ctx: RenderContext): string {
  return tpl.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, path: string) => {
    if (path === 'trigger.text') return ctx.triggerText;
    if (path === 'last') return ctx.last;
    if (path === 'workflow.name') return ctx.workflowName;
    if (path === 'now')
      return new Date(ctx.now).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' });
    const m = /^steps\.([a-z][a-z0-9_]*)\.output$/.exec(path);
    return m ? (ctx.outputs.get(m[1]!) ?? '') : '';
  });
}

/** Donne un identifiant à chaque étape (`step1`…) et vérifie leur unicité. */
export function normalizeSteps(steps: WorkflowStepInput[]): WorkflowStep[] {
  const seen = new Set<string>();
  const out = steps.map((s, i) => {
    const id = s.id ?? `step${i + 1}`;
    if (seen.has(id))
      throw new ProtocolError('invalid_message', `Identifiant d'étape en double : « ${id} »`);
    seen.add(id);
    return { ...s, id } as WorkflowStep;
  });
  return out;
}

function conditionHolds(
  step: Extract<WorkflowStep, { type: 'condition' }>,
  value: string,
  operand: string,
): boolean {
  switch (step.operator) {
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
  }
}

const clip = (s: string) => (s.length > MAX_OUTPUT ? `${s.slice(0, MAX_OUTPUT)}\n…[tronqué]` : s);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Workflows : déclencheur (manuel ou cron) puis étapes séquentielles. Les étapes IA tournent dans une conversation
 * éphémère (mode `auto`, outils MCP globaux), supprimée en fin d'étape. Un workflow créé par l'IA est toujours
 * désactivé : un humain doit l'activer (il s'exécute ensuite sans validation, comme un agent planifié).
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
    // Exécutions interrompues par un arrêt du cœur.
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

  private runInfo(r: RunRow, currentStepId: string | null = null): WorkflowRun {
    return {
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
  }

  // ---------- écriture ----------

  private ensureUniqueName(name: string, exceptId?: string): void {
    const other = this.find(name);
    if (other && other.id !== exceptId && other.name.toLowerCase() === name.trim().toLowerCase())
      throw new ProtocolError('invalid_message', `Un workflow s'appelle déjà « ${other.name} »`);
  }

  create(draft: WorkflowDraft, origin: 'user' | 'ai' = 'user'): WorkflowInfo {
    this.ensureUniqueName(draft.name);
    const now = this.now();
    const row: WorkflowRow = {
      id: randomUUID(),
      name: draft.name.trim(),
      description: draft.description,
      // Garde-fou : ce que l'IA crée ne s'exécute pas seul tant qu'un humain ne l'a pas activé.
      enabled: origin === 'ai' ? false : draft.enabled,
      triggerJson: JSON.stringify(draft.trigger),
      stepsJson: JSON.stringify(normalizeSteps(draft.steps)),
      origin,
      lastRunAt: null,
      lastStatus: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(workflows).values(row).run();
    const workflow = this.info(row);
    this.notify({ type: 'updated', workflow });
    return workflow;
  }

  update(id: string, patch: WorkflowPatch, byAi = false): WorkflowInfo {
    this.row(id);
    if (patch.name !== undefined) this.ensureUniqueName(patch.name, id);
    const set: Partial<WorkflowRow> = { updatedAt: this.now() };
    if (patch.name !== undefined) set.name = patch.name.trim();
    if (patch.description !== undefined) set.description = patch.description;
    // L'IA ne peut pas activer un workflow, et toute modification par l'IA le désactive (à revalider).
    if (byAi) set.enabled = false;
    else if (patch.enabled !== undefined) set.enabled = patch.enabled;
    if (patch.trigger !== undefined) set.triggerJson = JSON.stringify(patch.trigger);
    if (patch.steps !== undefined) set.stepsJson = JSON.stringify(normalizeSteps(patch.steps));
    this.db.update(workflows).set(set).where(eq(workflows.id, id)).run();
    const workflow = this.get(id);
    this.notify({ type: 'updated', workflow });
    return workflow;
  }

  remove(id: string): void {
    this.row(id);
    this.db.delete(workflows).where(eq(workflows.id, id)).run();
    this.fired.delete(id);
    this.notify({ type: 'removed', workflowId: id });
  }

  // ---------- exécution ----------

  /** Démarre une exécution : renvoie tout de suite l'exécution en cours et une promesse de son résultat final. */
  start(
    id: string,
    trigger: WorkflowRunTrigger,
    text = '',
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
    const done = this.execute(wf, run, text).finally(() => this.active.delete(id));
    this.active.set(id, done);
    return { run, done };
  }

  private save(run: WorkflowRun): void {
    this.db
      .update(workflowRuns)
      .set({
        status: run.status,
        endedAt: run.endedAt,
        resultsJson: JSON.stringify(run.results),
        error: run.error,
      })
      .where(eq(workflowRuns.id, run.id))
      .run();
    this.notify({ type: 'run', run: { ...run, results: [...run.results] } });
  }

  private async execute(wf: WorkflowInfo, run: WorkflowRun, text: string): Promise<WorkflowRun> {
    const ctx: RenderContext = {
      triggerText: text,
      last: '',
      workflowName: wf.name,
      outputs: new Map(),
      now: this.now(),
    };
    let status: WorkflowRunStatus = 'success';
    for (const step of wf.steps) {
      run.currentStepId = step.id;
      this.save(run);
      const t0 = this.now();
      const result: WorkflowStepResult = {
        stepId: step.id,
        status: 'success',
        output: '',
        error: null,
        durationMs: 0,
      };
      try {
        const out = await this.runStep(wf, step, ctx);
        result.output = clip(out.output);
        if (out.stop) result.status = 'stopped';
      } catch (e) {
        result.status = 'error';
        result.error = errMsg(e);
      }
      result.durationMs = Math.max(0, this.now() - t0);
      run.results.push(result);
      ctx.outputs.set(step.id, result.output);
      ctx.last = result.output;
      ctx.now = this.now();
      if (result.status === 'error') {
        status = 'error';
        run.error = `Étape « ${step.label || step.id} » : ${result.error}`;
        break;
      }
      if (result.status === 'stopped') {
        status = 'stopped';
        break;
      }
    }
    run.status = status;
    run.currentStepId = null;
    run.endedAt = this.now();
    this.save(run);
    this.db.update(workflows).set({ lastStatus: status }).where(eq(workflows.id, wf.id)).run();
    this.prune(wf.id);
    this.notify({ type: 'updated', workflow: this.get(wf.id) });
    return run;
  }

  private prune(workflowId: string): void {
    const old = this.db
      .select({ id: workflowRuns.id })
      .from(workflowRuns)
      .where(eq(workflowRuns.workflowId, workflowId))
      .orderBy(desc(workflowRuns.startedAt))
      .all()
      .slice(KEEP_RUNS);
    for (const o of old) this.db.delete(workflowRuns).where(eq(workflowRuns.id, o.id)).run();
  }

  private async runStep(
    wf: WorkflowInfo,
    step: WorkflowStep,
    ctx: RenderContext,
  ): Promise<{ output: string; stop?: boolean }> {
    const r = (tpl: string) => renderTemplate(tpl, ctx);
    switch (step.type) {
      case 'ai':
        return { output: await this.runAi(wf, step, r(step.prompt)) };
      case 'agent':
        return { output: await this.agents.ask(null, step.agent, r(step.message)) };
      case 'transform':
        return { output: r(step.template) };
      case 'condition': {
        const value = r(step.value);
        const ok = conditionHolds(step, value, r(step.operand));
        return { output: value, stop: !ok };
      }
      case 'http':
        return { output: await this.runHttp(step, r) };
    }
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
    wf: WorkflowInfo,
    step: Extract<WorkflowStep, { type: 'ai' }>,
    prompt: string,
  ): Promise<string> {
    const session = this.manager.create({
      kind: 'chat',
      provider: step.provider,
      engine: this.options.engineFor(step.provider),
      title: `Workflow · ${wf.name}`,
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

  // ---------- planification ----------

  /** Lance les workflows planifiés (et activés) dont l'échéance tombe maintenant. */
  tick(at: Date = new Date(this.now())): string[] {
    const minute = Math.floor(at.getTime() / 60_000);
    const launched: string[] = [];
    for (const w of this.list()) {
      if (!w.enabled || w.trigger.type !== 'schedule') continue;
      const fields = parseCron(w.trigger.cron);
      if (!fields || !cronMatches(fields, at) || this.fired.get(w.id) === minute) continue;
      this.fired.set(w.id, minute);
      try {
        const { done } = this.start(w.id, 'schedule');
        done.catch((e) =>
          this.logger.warn('workflow : échec', { workflow: w.name, error: errMsg(e) }),
        );
        launched.push(w.id);
      } catch (e) {
        this.logger.warn('exécution planifiée ignorée', { workflow: w.name, error: errMsg(e) });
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
