import type {
  AgentEvent,
  Engine,
  KanbanDecision,
  KanbanPriority,
  KanbanProviderBudget,
  KanbanSupervisorState,
  KanbanTaskInfo,
  LumyKanbanSettings,
  Provider,
  ProviderModelInfo,
  UsageLimit,
} from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { AgentAdapter } from './adapter';
import type { KanbanService } from './kanban';
import {
  budgetOf,
  pickTarget,
  type BudgetInput,
  type Pick as Target,
  type RunningTask,
} from './kanban-budget';
import { triageIdea } from './kanban-triage';
import { silentLogger, type Logger } from './logger';
import type { PushEvent } from './push';
import type { SettingsService } from './settings';
import type { Repo } from './storage/repo';

/** Relit les quotas et réexamine le tableau même si rien ne bouge (remises à zéro, dépôt redevenu propre). */
const POLL_MS = 5 * 60_000;
const DEBOUNCE_MS = 250;
const MAX_DECISIONS = 40;
const PRIORITY_RANK: Record<KanbanPriority, number> = { high: 0, medium: 1, low: 2 };

export interface KanbanSupervisorOptions {
  settings: SettingsService;
  limits: () => UsageLimit[];
  models: (provider: Provider) => readonly ProviderModelInfo[];
  /** Fournisseur activé, installé et connecté. */
  available: (provider: Provider) => boolean;
  engineFor: (provider: Provider) => Engine;
  adapterFor: (engine: Engine) => AgentAdapter | undefined;
  providerLabel: (provider: Provider) => string;
  /** Demande une relecture des quotas que les CLI n'annoncent pas d'eux-mêmes. */
  refreshLimits?: () => void;
  notify?: (event: PushEvent) => void;
  /** Approuve une demande de permission de l'agent (mode champ libre). */
  approve?: (sessionId: string, requestId: string) => void;
  /** Refuse une demande de l'agent en lui expliquant quoi faire à la place. */
  decline?: (sessionId: string, requestId: string, message: string) => void;
  logger?: Logger;
  now?: () => number;
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/**
 * Lumy au-dessus du Kanban, tous projets confondus : elle cadre les idées, choisit abonnement et modèle, lance quand
 * les quotas le permettent et fusionne ce qui est vérifié. Le jugement (cadrage) vient d'un modèle ; les garde-fous
 * (quotas, fusion) sont du code, pour qu'aucune réponse d'IA ne puisse les contourner.
 *
 * Avec `autoMerge`, elle mène les cartes jusqu'à la branche de base sans l'utilisateur : elle tranche les questions
 * (sauf grosse tâche), fait relire ce que rien ne contrôle et relance une fois ce qui échoue.
 */
export class KanbanSupervisor {
  private readonly listeners = new Set<(s: KanbanSupervisorState) => void>();
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly offs: Array<() => void> = [];
  private decisions: KanbanDecision[] = [];
  private status = '';
  private triage: { taskId: string; ac: AbortController } | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private lastSent = '';
  /** Nouveaux essais déjà accordés (`review:` relecture, `fix:` correction) : au-delà, la carte revient à l'utilisateur. */
  private readonly retries = new Map<string, number>();
  private disposed = false;

  constructor(
    private readonly repo: Repo,
    private readonly kanban: KanbanService,
    private readonly options: KanbanSupervisorOptions,
  ) {
    this.logger = options.logger ?? silentLogger;
    this.now = options.now ?? Date.now;
  }

  private get config(): LumyKanbanSettings {
    return this.options.settings.get().lumyKanban;
  }

  start(): void {
    if (this.poll || this.disposed) return;
    this.offs.push(
      this.kanban.subscribe(() => this.schedule()),
      this.options.settings.subscribe(() => {
        if (!this.config.enabled) this.triage?.ac.abort();
        this.schedule();
      }),
    );
    this.poll = setInterval(() => {
      if (this.config.enabled && this.hasPendingWork()) this.options.refreshLimits?.();
      this.schedule();
    }, POLL_MS);
    this.poll.unref?.();
    this.schedule();
  }

  dispose(): void {
    this.disposed = true;
    for (const off of this.offs.splice(0)) off();
    if (this.debounce) clearTimeout(this.debounce);
    if (this.poll) clearInterval(this.poll);
    this.triage?.ac.abort();
  }

  subscribe(l: (s: KanbanSupervisorState) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Réexamine le tableau sous peu (carte modifiée, quota mis à jour, réglage changé). */
  schedule(): void {
    if (this.disposed || this.debounce) return;
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.tick();
    }, DEBOUNCE_MS);
    this.debounce.unref?.();
  }

  state(): KanbanSupervisorState {
    const input = this.budgetInput();
    return {
      status: this.status || (this.config.enabled ? 'J’examine le tableau…' : 'Supervision en pause.'),
      budgets: this.config.providers.map((p) => budgetOf(p, input)),
      triagingTaskId: this.triage?.taskId ?? null,
      decisions: this.decisions,
    };
  }

  /** Réserve intacte chez ce fournisseur ? Sert aussi au relais automatique en cours de tâche. */
  allows(provider: Provider): boolean {
    if (!this.config.enabled) return true;
    const { state } = budgetOf(provider, this.budgetInput());
    return state !== 'reserve' && state !== 'unavailable';
  }

  private emit(): void {
    const s = this.state();
    const key = JSON.stringify(s);
    if (key === this.lastSent) return;
    this.lastSent = key;
    for (const l of this.listeners) l(s);
  }

  private decide(kind: KanbanDecision['kind'], text: string, task?: KanbanTaskInfo): void {
    // Une même attente ne remplit pas le journal à chaque passage.
    const last = this.decisions[0];
    if (last && last.kind === kind && last.text === text && last.taskId === (task?.id ?? null)) return;
    this.decisions = [
      {
        id: randomUUID(),
        at: this.now(),
        kind,
        text,
        taskId: task?.id ?? null,
        projectId: task?.projectId ?? null,
      },
      ...this.decisions,
    ].slice(0, MAX_DECISIONS);
  }

  private notify(title: string, body: string, task: KanbanTaskInfo): void {
    this.options.notify?.({
      type: 'run_finished',
      title,
      body: body.slice(0, 200),
      url: '#/kanban',
      dedupKey: `kanban_lumy:${task.id}`,
    });
  }

  private budgetInput(): BudgetInput {
    return {
      limits: this.options.limits(),
      config: this.config,
      now: this.now(),
      available: this.options.available,
      blockedUntil: (p) => this.kanban.providerBlockedUntil(p),
    };
  }

  /** Cartes des projets que Lumy gère. */
  private tasks(): KanbanTaskInfo[] {
    const paused = new Set(this.config.pausedProjects);
    return this.repo
      .listProjects()
      .filter((p) => !paused.has(p.id) && existsSync(p.path))
      .flatMap((p) => this.repo.listKanbanTasks(p.id));
  }

  private get canAutoMerge(): boolean {
    return this.config.autoMerge || this.config.fullAutonomy;
  }

  private hasPendingWork(): boolean {
    return this.tasks().some(
      (t) =>
        !t.held &&
        (t.column === 'idea' ||
          t.column === 'todo' ||
          (this.canAutoMerge && t.column === 'review' && !t.prUrl)),
    );
  }

  /** Carte sur laquelle Lumy a champ libre complet (comme si c'était l'utilisateur). */
  private fullAutonomyOn(task: KanbanTaskInfo): boolean {
    const { enabled, fullAutonomy, pausedProjects } = this.config;
    return enabled && fullAutonomy && !task.held && !pausedProjects.includes(task.projectId);
  }

  /** Carte que Lumy mène seule jusqu'à la fusion. */
  private autonomousOn(task: KanbanTaskInfo): boolean {
    const { enabled, pausedProjects } = this.config;
    return enabled && this.canAutoMerge && !task.held && !pausedProjects.includes(task.projectId);
  }

  /** Une question ou validation d'agent bloquerait la carte : Lumy répond selon ses droits. */
  onEvent(event: AgentEvent): void {
    if (event.type !== 'permission.request') return;
    const { sessionId, requestId, tool } = event;
    const task = this.repo.getKanbanTaskBySession(sessionId);
    if (task?.column !== 'in_progress') return;
    const full = this.fullAutonomyOn(task);
    if (tool === 'AskUserQuestion') {
      if (!full && (task.complexity === 'large' || !this.autonomousOn(task))) return;
      // La session n'enregistre la demande qu'après avoir diffusé l'événement.
      queueMicrotask(() => {
        try {
          this.options.decline?.(sessionId, requestId, full ? DECIDE_FULL_AUTONOMY : DECIDE_ALONE);
        } catch (e) {
          this.logger.warn('question d’agent kanban', { taskId: task.id, error: errMessage(e) });
        }
      });
      return;
    }
    if (!full) return;
    // En champ libre, toute autre validation (ExitPlanMode, outil externe…) est approuvée d'office.
    queueMicrotask(() => {
      try {
        this.options.approve?.(sessionId, requestId);
      } catch (e) {
        this.logger.warn('approbation d’agent kanban', { taskId: task.id, error: errMessage(e) });
      }
    });
  }

  /** Tâches en cours dans tous les projets, y compris celles lancées à la main. */
  private active(): Array<RunningTask & { id: string; projectId: string }> {
    return this.repo
      .listProjects()
      .flatMap((p) => this.repo.listKanbanTasks(p.id))
      .filter((t) => t.column === 'in_progress' || this.kanban.isStarting(t.id))
      .map((t) => ({
        id: t.id,
        projectId: t.projectId,
        complexity: t.complexity,
        provider:
          (t.sessionId ? this.repo.getSession(t.sessionId)?.provider : undefined) ??
          t.provider ??
          this.options.settings.get().defaultCodeProvider,
      }));
  }

  /** Reste-t-il une place d'agent, au total et dans ce projet ? */
  private hasSlot(projectId: string, active: ReadonlyArray<{ projectId: string }>): boolean {
    const perProject = Math.min(
      4,
      Math.max(1, this.repo.getProject(projectId)?.maxConcurrentTasks ?? 2),
    );
    return (
      active.length < this.config.maxParallel &&
      active.filter((a) => a.projectId === projectId).length < perProject
    );
  }

  /** Un passage complet. Jamais deux à la fois ; une demande pendant un passage en déclenche un autre. */
  tick(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        try {
          await this.pass();
        } catch (e) {
          this.logger.warn('supervision kanban', { error: errMessage(e) });
        }
      } while (this.again && !this.disposed);
      this.running = null;
    })();
    return this.running;
  }

  private async pass(): Promise<void> {
    if (this.disposed) return;
    if (!this.config.enabled) {
      this.status = 'Supervision en pause.';
      this.emit();
      return;
    }
    if (this.canAutoMerge) await this.mergeReady();
    this.startTriage();
    await this.launchReady();
    this.emit();
  }

  // ---------- Cadrage ----------

  private startTriage(): void {
    if (this.triage || this.disposed) return;
    const waiting = this.tasks().filter(
      (t) => !t.held && t.complexity === null && (t.column === 'todo' || t.column === 'idea'),
    );
    const task = this.sorted(waiting)[0];
    if (!task) return;
    const pick = pickTarget({
      ...this.budgetInput(),
      complexity: 'small',
      models: this.options.models,
      running: this.active(),
    });
    if (!pick) return; // le quota manque aussi pour réfléchir
    const project = this.repo.getProject(task.projectId);
    const adapter = this.options.adapterFor(this.options.engineFor(pick.provider));
    if (!project || !adapter) return;

    const ac = new AbortController();
    this.triage = { taskId: task.id, ac };
    const decideAlone = this.autonomousOn(task);
    const fullAutonomy = this.fullAutonomyOn(task);
    const instructions = this.config.instructions.trim() || undefined;
    const current = () => {
      const t = this.repo.getKanbanTask(task.id);
      return t &&
        !t.held &&
        t.column === task.column &&
        t.title === task.title &&
        t.description === task.description
        ? t
        : null;
    };
    void triageIdea(adapter, {
      cwd: project.path,
      model: pick.model ?? undefined,
      projectName: project.name,
      title: task.title,
      description: task.description,
      decideAlone,
      fullAutonomy,
      ...(instructions ? { instructions } : {}),
      signal: ac.signal,
    })
      .then((r) => {
        const t = current();
        if (this.disposed || !t) return;
        // Question posée malgré la consigne : en champ libre on tranche toujours ; en autonome sur tâche simple.
        const settled =
          r.question !== null && (fullAutonomy || (decideAlone && r.complexity !== 'large'));
        const brief = settled
          ? [
              r.brief,
              `Point laissé ouvert : ${r.question}\n${fullAutonomy ? DECIDE_FULL_AUTONOMY : DECIDE_ALONE}`,
            ]
              .filter(Boolean)
              .join('\n\n')
          : r.brief;
        const sized = { complexity: r.complexity, brief: brief || null };
        // Déjà « Prête » : l'utilisateur a tranché, une question ne la fait pas reculer.
        if (r.question && !settled && t.column === 'idea') {
          this.decide('question', `J’ai une question sur « ${t.title} ».`, t);
          this.kanban.annotate(t.id, { ...sized, lumyNote: r.question, held: true });
          this.notify(`Question de Lumy : ${t.title}`, r.question, t);
          return;
        }
        this.decide('triaged', `« ${t.title} » est cadrée (${SIZE_LABEL[r.complexity]}).`, t);
        this.kanban.annotate(t.id, { ...sized, column: 'todo' });
      })
      .catch((e: unknown) => {
        const t = current();
        if (this.disposed || ac.signal.aborted || !t) return;
        this.logger.warn('cadrage kanban', { taskId: t.id, error: errMessage(e) });
        this.decide('problem', `Cadrage impossible de « ${t.title} » : ${errMessage(e)}`, t);
        if (t.column === 'todo' || decideAlone)
          this.kanban.annotate(t.id, { complexity: 'medium', column: 'todo' });
        else
          this.kanban.annotate(t.id, {
            lumyNote: `Je n’ai pas réussi à cadrer cette idée : ${errMessage(e)}`,
            held: true,
          });
      })
      .finally(() => {
        this.triage = null;
        this.schedule();
      });
  }

  private sorted(tasks: KanbanTaskInfo[]): KanbanTaskInfo[] {
    return [...tasks].sort(
      (a, b) =>
        // Les cartes prêtes passent avant les idées : finir avant de commencer.
        Number(a.column === 'idea') - Number(b.column === 'idea') ||
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        a.position - b.position ||
        a.createdAt - b.createdAt,
    );
  }

  // ---------- Lancement ----------

  private async launchReady(): Promise<void> {
    const ready = this.sorted(
      this.tasks().filter(
        (t) =>
          t.column === 'todo' &&
          !t.held &&
          t.complexity !== null &&
          (t.resumeAt === null || t.resumeAt <= this.now()),
      ),
    );
    let quotaWait = 0;
    let slotWait = 0;
    for (const listed of ready) {
      // L'état a pu changer pendant le lancement précédent (arrêt, réglage, carte déplacée).
      const config = this.config;
      const task = this.repo.getKanbanTask(listed.id);
      if (this.disposed || !config.enabled) return;
      if (!task || task.column !== 'todo' || task.held || task.complexity === null) continue;
      if (this.kanban.isStarting(task.id)) continue;
      const active = this.active();
      if (!this.hasSlot(task.projectId, active)) {
        slotWait++;
        continue;
      }
      const session = this.kanban.resumableSession(task);
      // Agent en train de s'arrêter : sa fin de tour ne touche pas la carte, on repasse un peu plus tard.
      if (session?.status === 'working' || session?.status === 'waiting') {
        this.schedule();
        continue;
      }
      const target = pickTarget({
        ...this.budgetInput(),
        complexity: task.complexity,
        models: this.options.models,
        running: active,
        provider: task.provider,
        model: task.model,
        effort: task.effort,
        resume: session ? { provider: session.provider, model: session.model } : undefined,
      });
      if (!target) {
        quotaWait++;
        continue;
      }
      try {
        const instructions = config.instructions.trim() || undefined;
        const fullAutonomy = this.fullAutonomyOn(task);
        await this.kanban.startTask(task.id, {
          target,
          ...(instructions ? { instructions } : {}),
          ...(fullAutonomy ? { fullAutonomy: true } : {}),
        });
        const label = this.options.providerLabel(target.provider);
        this.decide(
          'launched',
          `« ${task.title} » lancée avec ${label}${target.model ? ` · ${target.model}` : ''} (${SIZE_LABEL[task.complexity]}).`,
          task,
        );
      } catch (e) {
        if (this.disposed) return;
        this.logger.warn('lancement kanban', { taskId: task.id, error: errMessage(e) });
        this.decide('problem', `« ${task.title} » n’a pas pu démarrer : ${errMessage(e)}`, task);
        if (this.repo.getKanbanTask(task.id)?.column === 'todo') this.kanban.startFailed(task, e);
      }
    }
    this.describe(quotaWait, slotWait);
  }

  private describe(quotaWait: number, slotWait: number): void {
    const tasks = this.tasks();
    const running = tasks.filter((t) => t.column === 'in_progress').length;
    const ideas = tasks.filter((t) => t.column === 'idea' && !t.held).length;
    const budgets = this.state().budgets;
    const dry =
      budgets.length === 0 ||
      budgets.every((b) => b.state === 'reserve' || b.state === 'unavailable');
    const pending = quotaWait + slotWait + ideas;
    const parts: string[] = [];
    if (running) parts.push(`${plural(running, 'tâche')} en cours`);
    if (this.triage) parts.push('je cadre une idée');
    if (dry && pending > 0) {
      parts.push(`je ne lance rien de nouveau : ${this.whyDry(budgets)}`);
      this.decide('waiting', `Rien de nouveau lancé : ${this.whyDry(budgets)}.`);
    } else {
      if (quotaWait)
        parts.push(`${plural(quotaWait, 'tâche')} en attente d’un quota suffisant pour sa taille`);
      if (slotWait) parts.push(`${plural(slotWait, 'tâche')} en attente d’une place`);
    }
    const asking = tasks.filter((t) => t.held && t.lumyNote !== null).length;
    if (asking) parts.push(`${plural(asking, 'carte')} en attente de ta réponse`);
    const toReview = tasks.filter((t) => t.column === 'review' && t.lumyNote === null).length;
    if (toReview) parts.push(`${plural(toReview, 'tâche')} à relire`);
    const text = parts.join(' · ') || 'Rien à faire : ajoute une idée, je m’en occupe';
    this.status = `${text[0]!.toUpperCase()}${text.slice(1)}.`;
  }

  private whyDry(budgets: readonly KanbanProviderBudget[]): string {
    const reserved = budgets.filter((b) => b.state === 'reserve');
    if (reserved.length === 0) return 'aucun abonnement disponible';
    const names = reserved.map((b) => this.options.providerLabel(b.provider)).join(', ');
    const resets = reserved.flatMap((b) => (b.resetsAt ? [b.resetsAt] : []));
    const at = resets.length
      ? `, prochaine remise à zéro ${new Date(Math.min(...resets)).toLocaleString('fr-FR', {
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
        })}`
      : '';
    const reason = this.config.useAllQuota ? 'quota épuisé' : 'réserve de quota atteinte';
    return `${reason} (${names})${at}`;
  }

  // ---------- Contrôle & fusion ----------

  /**
   * Relecteur d'une tâche que ni test ni relecteur du projet ne contrôle : de préférence un autre abonnement que
   * celui de l'auteur, toujours parmi ceux autorisés et dans la limite des quotas.
   */
  pickReviewer(task: KanbanTaskInfo): Target | null {
    if (!this.autonomousOn(task)) return null;
    const author = task.sessionId ? this.repo.getSession(task.sessionId)?.provider : undefined;
    const pick = (providers: Provider[]) =>
      pickTarget({
        ...this.budgetInput(),
        config: { ...this.config, providers },
        complexity: task.complexity ?? 'medium',
        models: this.options.models,
        running: this.active().filter((a) => a.id !== task.id),
      });
    const { providers } = this.config;
    return pick(providers.filter((p) => p !== author)) ?? pick(providers);
  }

  /** Essais épuisés, ou obstacle que Lumy ne lève pas : la carte attend l'utilisateur. */
  private giveUp(task: KanbanTaskInfo, text: string): void {
    // « Rendre à Lumy » redonne droit aux essais.
    this.retries.delete(`review:${task.id}`);
    this.retries.delete(`fix:${task.id}`);
    this.decide('problem', `« ${task.title} » — ${text}`, task);
    this.kanban.annotate(task.id, { lumyNote: text, held: true });
    this.notify(`À régler : ${task.title}`, text, task);
  }

  /** Contrôles en échec : l'agent reprend avec ce qui reste à corriger (1 fois, ou 3 en champ libre). */
  private fixOnce(task: KanbanTaskInfo): void {
    const tests = task.verifyStatus === 'failed';
    const key = `fix:${task.id}`;
    const count = this.retries.get(key) ?? 0;
    const limit = this.fullAutonomyOn(task) ? 3 : 1;
    if (count >= limit) {
      return this.giveUp(
        task,
        tests
          ? 'Toujours en échec après un nouvel essai : lis le résultat de la vérification.'
          : 'Le relecteur a encore des remarques bloquantes après un nouvel essai : à toi de trancher.',
      );
    }
    this.retries.set(key, count + 1);
    this.retries.delete(`review:${task.id}`); // le travail va changer : nouvelle relecture, nouvel essai
    this.decide(
      'problem',
      `« ${task.title} » : ${tests ? 'vérification en échec' : 'remarques bloquantes du relecteur'}, je la relance.`,
      task,
    );
    this.kanban.requeue(task.id);
  }

  /** Rien ne permet encore de fusionner : rejoue les contrôles, avec un relecteur choisi par Lumy au besoin. */
  private controlOnce(task: KanbanTaskInfo): void {
    const project = this.repo.getProject(task.projectId);
    if (!project?.verifyCommand && !project?.reviewProvider && !this.pickReviewer(task)) {
      this.kanban.annotate(task.id, {
        lumyNote: 'Terminée ; j’attends un quota suffisant pour la faire relire avant de fusionner.',
      });
      return;
    }
    if (!this.hasSlot(task.projectId, this.active())) return; // la fin d'une autre tâche redéclenche un passage
    const key = `review:${task.id}`;
    const count = this.retries.get(key) ?? 0;
    const limit = this.fullAutonomyOn(task) ? 2 : 1;
    if (count >= limit) {
      const why = (task.reviewStatus === 'failed' && task.reviewOutput) || 'Relecture impossible';
      return this.giveUp(
        task,
        `${why.replace(/\.$/, '')}. Fusionne toi-même, ou ajoute une commande de vérification au projet.`,
      );
    }
    this.retries.set(key, count + 1);
    this.decide('launched', `Contrôle de « ${task.title} » avant fusion.`, task);
    this.kanban.recheck(task.id);
  }

  private async mergeReady(): Promise<void> {
    for (const listed of this.tasks()) {
      const task = this.repo.getKanbanTask(listed.id);
      if (task?.column !== 'review' || task.held || task.prUrl) continue; // une PR suit son cours sur GitHub
      if (task.verifyStatus === 'running' || task.reviewStatus === 'running') continue;
      const status = task.sessionId ? this.repo.getSession(task.sessionId)?.status : undefined;
      if (status === 'working' || status === 'waiting') continue; // l'utilisateur poursuit avec l'agent
      if (task.verifyStatus === 'failed' || task.reviewStatus === 'changes') {
        this.fixOnce(task);
        continue;
      }
      const controlled =
        task.reviewStatus === 'approved' ||
        (task.verifyStatus === 'passed' && task.reviewStatus === 'none');
      try {
        const obstacle = await this.kanban.mergeObstacle(task.id);
        const latest = this.repo.getKanbanTask(task.id);
        if (this.disposed || !this.config.enabled || !this.canAutoMerge) return;
        if (latest?.column !== 'review' || latest.held) continue;
        if (!controlled && (!obstacle || obstacle.retry)) {
          this.controlOnce(latest);
          continue;
        }
        if (obstacle) {
          this.kanban.annotate(task.id, {
            lumyNote: obstacle.text,
            ...(obstacle.retry ? {} : { held: true }),
          });
          continue;
        }
        const { targetBranch } = await this.kanban.mergeTask(task.id);
        this.decide('merged', `« ${task.title} » fusionnée dans ${targetBranch}.`, task);
        this.kanban.annotate(task.id, { lumyNote: null });
        this.retries.delete(`review:${task.id}`);
        this.retries.delete(`fix:${task.id}`);
        this.notify(`Fusionnée : ${task.title}`, `Sur ${targetBranch}, après vérification.`, task);
      } catch (e) {
        this.giveUp(task, `Fusion impossible : ${errMessage(e)}`);
      }
    }
  }
}

const SIZE_LABEL = { small: 'petite', medium: 'moyenne', large: 'grosse' } as const;

/** Consigne donnée à l'agent à la place d'une réponse de l'utilisateur. */
const DECIDE_ALONE =
  'L’utilisateur te laisse décider : prends l’option la plus simple et réversible, continue, et indique ton choix dans ta réponse finale.';

/** Consigne donnée en mode champ libre : carte blanche totale comme si l'agent agissait pour l'utilisateur. */
const DECIDE_FULL_AUTONOMY =
  'L’utilisateur t’a donné champ libre comme si tu agissais à sa place : tranche toi-même sans attendre, choisis la meilleure approche et mène la tâche jusqu’au bout.';
