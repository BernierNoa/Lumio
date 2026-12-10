import {
  WorkflowDraft,
  type WorkflowDraftInput,
  type WorkflowInfo,
  type WorkflowPatch,
  type WorkflowRun,
} from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';

export interface WorkflowsUiState {
  workflows: Record<string, WorkflowInfo>;
  /** Historique par workflow (plus récent d'abord), tenu à jour par les événements d'exécution. */
  runs: Record<string, WorkflowRun[]>;
  loaded: boolean;
  openId: string | null;
  error: string | null;
  /**
   * Secrets de webhook, gardés en mémoire seulement : le cœur n'en conserve que l'empreinte, un secret n'est donc
   * visible qu'à sa création ou à sa rotation.
   */
  webhookSecrets: Record<string, string>;
}

/** Workflows : liste, création, édition, lancement, historique. Tout passe par le WebSocket du cœur. */
export class WorkflowsController {
  readonly store: StoreApi<WorkflowsUiState> = createStore<WorkflowsUiState>(() => ({
    workflows: {},
    runs: {},
    loaded: false,
    openId: null,
    error: null,
    webhookSecrets: {},
  }));

  constructor(
    private readonly client: CoreClient,
    private readonly chat: ChatStore,
  ) {}

  start(): () => void {
    const offMsg = this.client.subscribe((m) => {
      if (m.type === 'workflow.updated') this.upsert(m.workflow);
      else if (m.type === 'workflow.removed') {
        const workflows = { ...this.store.getState().workflows };
        const runs = { ...this.store.getState().runs };
        delete workflows[m.workflowId];
        delete runs[m.workflowId];
        this.store.setState({ workflows, runs });
        if (this.store.getState().openId === m.workflowId) this.store.setState({ openId: null });
      } else if (m.type === 'workflow.run.updated') this.upsertRun(m.run);
    });
    const offLink = this.chat.subscribe((s, prev) => {
      if (s.link === 'open' && prev.link !== 'open') void this.refresh();
    });
    if (this.chat.getState().link === 'open') void this.refresh();
    return () => {
      offMsg();
      offLink();
    };
  }

  /** Adresse de base du cœur (pour afficher l'URL d'un webhook). */
  get webhookBase(): string {
    return this.client.httpBase.replace(/\/+$/, '');
  }

  private keepSecret(id: string, secret: string | undefined): void {
    if (secret)
      this.store.setState((s) => ({ webhookSecrets: { ...s.webhookSecrets, [id]: secret } }));
  }

  private upsert(workflow: WorkflowInfo): void {
    this.store.setState((s) => ({ workflows: { ...s.workflows, [workflow.id]: workflow } }));
  }

  private upsertRun(run: WorkflowRun): void {
    this.store.setState((s) => {
      const list = s.runs[run.workflowId] ?? [];
      const next = list.some((r) => r.id === run.id)
        ? list.map((r) => (r.id === run.id ? run : r))
        : [run, ...list];
      return { runs: { ...s.runs, [run.workflowId]: next.slice(0, 50) } };
    });
  }

  private fail(e: unknown): never {
    const message = e instanceof Error ? e.message : String(e);
    this.store.setState({ error: message });
    throw e instanceof Error ? e : new Error(message);
  }

  async refresh(): Promise<void> {
    try {
      const r = await this.client.request({ type: 'workflow.list' });
      if (r.command !== 'workflow.list') return;
      this.store.setState({
        workflows: Object.fromEntries(r.data.workflows.map((w) => [w.id, w])),
        loaded: true,
        error: null,
      });
    } catch (e) {
      this.store.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Affiche un workflow et charge son historique. */
  async open(id: string | null): Promise<void> {
    this.store.setState({ openId: id, error: null });
    if (!id) return;
    try {
      const r = await this.client.request({ type: 'workflow.runs', workflowId: id });
      if (r.command === 'workflow.runs')
        this.store.setState((s) => ({ runs: { ...s.runs, [id]: r.data.runs } }));
    } catch (e) {
      this.store.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  async create(draft: WorkflowDraftInput): Promise<WorkflowInfo> {
    try {
      const r = await this.client.request({
        type: 'workflow.create',
        draft: WorkflowDraft.parse(draft),
      });
      if (r.command !== 'workflow.create') throw new Error('Réponse inattendue');
      this.upsert(r.data.workflow);
      this.keepSecret(r.data.workflow.id, r.data.webhookSecret);
      return r.data.workflow;
    } catch (e) {
      return this.fail(e);
    }
  }

  async update(id: string, patch: WorkflowPatch): Promise<void> {
    try {
      const r = await this.client.request({ type: 'workflow.update', workflowId: id, patch });
      if (r.command === 'workflow.update') {
        this.upsert(r.data.workflow);
        this.keepSecret(id, r.data.webhookSecret);
      }
      this.store.setState({ error: null });
    } catch (e) {
      this.fail(e);
    }
  }

  async remove(id: string): Promise<void> {
    try {
      await this.client.request({ type: 'workflow.remove', workflowId: id });
      if (this.store.getState().openId === id) this.store.setState({ openId: null });
    } catch (e) {
      this.fail(e);
    }
  }

  async run(id: string, text?: string): Promise<void> {
    try {
      const r = await this.client.request({
        type: 'workflow.run',
        workflowId: id,
        ...(text?.trim() ? { text: text.trim() } : {}),
      });
      if (r.command === 'workflow.run') this.upsertRun(r.data.run);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Régénère le secret du webhook : l'ancien cesse de fonctionner, le nouveau n'est montré qu'ici. */
  async rotateWebhook(id: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'workflow.webhook.rotate', workflowId: id });
      if (r.command !== 'workflow.webhook.rotate') return;
      this.upsert(r.data.workflow);
      this.keepSecret(id, r.data.secret);
    } catch (e) {
      this.fail(e);
    }
  }

  /** Approuve (contenu éventuellement édité) ou rejette une exécution en attente de validation humaine. */
  async resolveApproval(
    runId: string,
    decision: { action: 'approve'; content?: string } | { action: 'reject'; reason?: string },
  ): Promise<void> {
    try {
      const r = await this.client.request({
        type: 'workflow.approval.resolve',
        runId,
        decision: decision.action,
        ...(decision.action === 'approve' && decision.content !== undefined
          ? { content: decision.content }
          : {}),
        ...(decision.action === 'reject' && decision.reason?.trim()
          ? { reason: decision.reason.trim() }
          : {}),
      });
      if (r.command === 'workflow.approval.resolve') this.upsertRun(r.data.run);
      this.store.setState({ error: null });
    } catch (e) {
      this.fail(e);
    }
  }
}
