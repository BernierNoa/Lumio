import type {
  Effort,
  KanbanCiResult,
  KanbanColumn,
  KanbanPriority,
  KanbanQueueConfig,
  KanbanSupervisorState,
  KanbanTaskInfo,
  KanbanTaskPatch,
  Provider,
  SessionInfo,
} from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';

export interface KanbanUiState {
  tasksByProject: Record<string, KanbanTaskInfo[]>;
  queueByProject: Record<string, KanbanQueueConfig>;
  ciByTask: Record<string, KanbanCiResult>;
  /** Secrets webhook générés dans cette session navigateur (le cœur ne stocke que le digest). */
  webhookSecrets: Record<string, string>;
  /** Action asynchrone en cours sur une tâche (start, stop, merge, pr, ci, fixCi). */
  busyTasks: Record<string, string>;
  /** Lumy : quotas, attente et décisions ; null tant que la page n'a rien chargé. */
  supervisor: KanbanSupervisorState | null;
  error: string | null;
}

/** Contrôleur du tableau Kanban & File autonome : 100 % WebSocket via `CoreClient`. */
export class KanbanController {
  readonly store: StoreApi<KanbanUiState> = createStore<KanbanUiState>(() => ({
    tasksByProject: {},
    queueByProject: {},
    ciByTask: {},
    webhookSecrets: {},
    busyTasks: {},
    supervisor: null,
    error: null,
  }));

  constructor(
    private readonly client: CoreClient,
    private readonly chat: ChatStore,
  ) {}

  start(): () => void {
    const offMsg = this.client.subscribe((m) => {
      if (m.type === 'kanban.updated') {
        this.applyBoard(m.projectId, m.tasks, m.queue);
      } else if (m.type === 'kanban.supervisor') {
        this.store.setState({ supervisor: m.supervisor });
      } else if (m.type === 'project.removed') {
        this.store.setState((s) => {
          const tasksByProject = { ...s.tasksByProject };
          const queueByProject = { ...s.queueByProject };
          delete tasksByProject[m.projectId];
          delete queueByProject[m.projectId];
          return { tasksByProject, queueByProject };
        });
      }
    });
    const offLink = this.chat.subscribe((s, prev) => {
      if (s.link === 'open' && prev.link !== 'open') {
        if (this.store.getState().supervisor) void this.load();
      }
    });
    return () => {
      offMsg();
      offLink();
    };
  }

  webhookUrl(projectId: string): string {
    const base = this.client.httpBase.replace(/\/+$/, '');
    return `${base}/api/webhooks/kanban/${projectId}`;
  }

  private applyBoard(
    projectId: string,
    tasks: KanbanTaskInfo[],
    queue: KanbanQueueConfig,
  ): void {
    this.store.setState((s) => ({
      tasksByProject: { ...s.tasksByProject, [projectId]: tasks },
      queueByProject: { ...s.queueByProject, [projectId]: queue },
      error: null,
    }));
  }

  private setBusy(taskId: string, label: string | null): void {
    this.store.setState((s) => {
      const busyTasks = { ...s.busyTasks };
      if (label === null) delete busyTasks[taskId];
      else busyTasks[taskId] = label;
      return { busyTasks };
    });
  }

  private fail(e: unknown): void {
    const msg = e instanceof Error ? e.message : String(e);
    this.store.setState({ error: msg });
    this.chat.actions.addNotice('request', msg);
  }

  clearError(): void {
    this.store.setState({ error: null });
  }

  /** Tous les projets et l'état de Lumy, en une requête. */
  async load(): Promise<void> {
    try {
      const r = await this.client.request({ type: 'kanban.overview' });
      if (r.command !== 'kanban.overview') return;
      const { boards, supervisor } = r.data;
      this.store.setState({
        tasksByProject: Object.fromEntries(boards.map((b) => [b.queue.projectId, b.tasks])),
        queueByProject: Object.fromEntries(boards.map((b) => [b.queue.projectId, b.queue])),
        supervisor,
        error: null,
      });
    } catch (e) {
      this.fail(e);
    }
  }

  async create(input: {
    projectId: string;
    title: string;
    description?: string;
    column?: KanbanColumn;
    priority?: KanbanPriority;
    provider?: Provider | null;
    model?: string | null;
    effort?: Effort | null;
    maxRetries?: number;
  }): Promise<KanbanTaskInfo | null> {
    try {
      const r = await this.client.request({
        type: 'kanban.create',
        projectId: input.projectId,
        title: input.title,
        description: input.description ?? '',
        column: input.column ?? 'todo',
        priority: input.priority ?? 'medium',
        ...(input.provider !== undefined ? { provider: input.provider } : {}),
        ...(input.model !== undefined ? { model: input.model } : {}),
        ...(input.effort !== undefined ? { effort: input.effort } : {}),
        maxRetries: input.maxRetries ?? 2,
        source: 'manual',
      });
      if (r.command !== 'kanban.create') return null;
      this.store.setState({ error: null });
      return r.data.task;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  async update(taskId: string, patch: KanbanTaskPatch): Promise<KanbanTaskInfo | null> {
    try {
      const r = await this.client.request({ type: 'kanban.update', taskId, patch });
      if (r.command !== 'kanban.update') return null;
      this.store.setState({ error: null });
      return r.data.task;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  async move(taskId: string, column: KanbanColumn, position?: number): Promise<void> {
    try {
      await this.client.request({
        type: 'kanban.move',
        taskId,
        column,
        ...(position !== undefined ? { position } : {}),
      });
    } catch (e) {
      this.fail(e);
    }
  }

  async remove(taskId: string): Promise<void> {
    this.setBusy(taskId, 'remove');
    try {
      await this.client.request({ type: 'kanban.remove', taskId });
    } catch (e) {
      this.fail(e);
    } finally {
      this.setBusy(taskId, null);
    }
  }

  async startTask(taskId: string): Promise<{ task: KanbanTaskInfo; session: SessionInfo } | null> {
    this.setBusy(taskId, 'start');
    try {
      const r = await this.client.request(
        { type: 'kanban.startTask', taskId },
        { timeoutMs: 60_000 },
      );
      if (r.command !== 'kanban.startTask') return null;
      this.chat.actions.upsertSession(r.data.session);
      this.store.setState({ error: null });
      return r.data;
    } catch (e) {
      this.fail(e);
      return null;
    } finally {
      this.setBusy(taskId, null);
    }
  }

  async stopTask(taskId: string): Promise<void> {
    this.setBusy(taskId, 'stop');
    try {
      await this.client.request({ type: 'kanban.stopTask', taskId });
    } catch (e) {
      this.fail(e);
    } finally {
      this.setBusy(taskId, null);
    }
  }

  async setQueue(
    projectId: string,
    patch: {
      queueActive?: boolean;
      verifyCommand?: string | null;
      maxConcurrentTasks?: number;
      rotateWebhookSecret?: boolean;
      reviewProvider?: Provider | null;
      reviewModel?: string | null;
    },
  ): Promise<{ webhookSecret?: string } | null> {
    try {
      const r = await this.client.request({
        type: 'kanban.setQueue',
        projectId,
        ...patch,
      });
      if (r.command !== 'kanban.setQueue') return null;
      this.chat.actions.upsertProject(r.data.project);
      this.store.setState((s) => ({
        queueByProject: { ...s.queueByProject, [projectId]: r.data.queue },
        webhookSecrets: r.data.webhookSecret
          ? { ...s.webhookSecrets, [projectId]: r.data.webhookSecret }
          : s.webhookSecrets,
        error: null,
      }));
      return r.data.webhookSecret ? { webhookSecret: r.data.webhookSecret } : {};
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  async mergeTask(taskId: string, targetBranch?: string): Promise<boolean> {
    this.setBusy(taskId, 'merge');
    try {
      const r = await this.client.request(
        {
          type: 'kanban.mergeTask',
          taskId,
          ...(targetBranch ? { targetBranch } : {}),
        },
        { timeoutMs: 60_000 },
      );
      if (r.command !== 'kanban.mergeTask') return false;
      this.store.setState({ error: null });
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    } finally {
      this.setBusy(taskId, null);
    }
  }

  async createPr(taskId: string, opts?: { draft?: boolean; baseBranch?: string }): Promise<string | null> {
    this.setBusy(taskId, 'pr');
    try {
      const r = await this.client.request(
        {
          type: 'kanban.createPr',
          taskId,
          ...(opts?.draft !== undefined ? { draft: opts.draft } : {}),
          ...(opts?.baseBranch ? { baseBranch: opts.baseBranch } : {}),
        },
        { timeoutMs: 120_000 },
      );
      if (r.command !== 'kanban.createPr') return null;
      this.store.setState({ error: null });
      return r.data.prUrl;
    } catch (e) {
      this.fail(e);
      return null;
    } finally {
      this.setBusy(taskId, null);
    }
  }

  async checkCi(taskId: string): Promise<KanbanCiResult | null> {
    this.setBusy(taskId, 'ci');
    try {
      const r = await this.client.request(
        { type: 'kanban.checkCi', taskId },
        { timeoutMs: 45_000 },
      );
      if (r.command !== 'kanban.checkCi') return null;
      this.store.setState((s) => ({
        ciByTask: { ...s.ciByTask, [taskId]: r.data.ci },
        error: null,
      }));
      return r.data.ci;
    } catch (e) {
      this.fail(e);
      return null;
    } finally {
      this.setBusy(taskId, null);
    }
  }

  async fixCi(taskId: string): Promise<boolean> {
    this.setBusy(taskId, 'fixCi');
    try {
      const r = await this.client.request(
        { type: 'kanban.fixCi', taskId },
        { timeoutMs: 90_000 },
      );
      if (r.command !== 'kanban.fixCi') return false;
      this.store.setState((s) => ({
        ciByTask: { ...s.ciByTask, [taskId]: r.data.ci },
        error: null,
      }));
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    } finally {
      this.setBusy(taskId, null);
    }
  }
}
