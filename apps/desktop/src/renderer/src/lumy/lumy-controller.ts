import {
  applyLumyDelta,
  LumySpaceDraft,
  LumyRoutineDraft,
  LumyTaskDraft,
  type ArtifactDetail,
  type LumyApproval,
  type LumyCaptureImage,
  type LumyInboxItem,
  type LumyProfile,
  type LumyProfilePatch,
  type LumyRoutine,
  type LumyRoutineDraftInput,
  type LumyRoutinePatch,
  type LumySnapshot,
  type LumySpace,
  type LumySpaceDraftInput,
  type LumyStageLive,
  type LumyStagePresentation,
  type LumyStageSummary,
  type LumyTask,
  type LumyTaskDraftInput,
  type LumyUiAction,
} from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CoreClient } from '../core/client';
import { navigate, type Route } from '../router';
import type { ChatStore } from '../store';

export interface LumyState {
  snapshot: LumySnapshot | null;
  loaded: boolean;
  /** Une commande Lumy est en cours. */
  busy: boolean;
  error: string | null;
  /** Lumy demande à voir l'écran : en attente du choix de l'utilisateur. */
  capture: { requestId: string; reason: string } | null;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Lumy : profil, tâches de fond, routines, approbations, boîte de réception, espaces. Tout passe par le cœur. */
export class LumyController {
  readonly store: StoreApi<LumyState> = createStore<LumyState>(() => ({
    snapshot: null,
    loaded: false,
    busy: false,
    error: null,
    capture: null,
  }));

  private stop: (() => void) | null = null;
  private pending = 0;

  constructor(
    private readonly client: CoreClient,
    private readonly chat: ChatStore,
    /** Sélection d'une conversation avec chargement de l'historique (ChatController.select). */
    private readonly select: (sessionId: string) => Promise<void>,
    private readonly onUiAction?: (action: LumyUiAction) => void,
  ) {}

  /** Abonne le contrôleur au cœur ; recharge l'état à chaque (re)connexion. Idempotent. */
  start(): () => void {
    if (this.stop) return this.stop;
    const offMsg = this.client.subscribe((m) => {
      if (m.type === 'lumy.updated') this.setSnapshot(m.snapshot);
      else if (m.type === 'lumy.delta') {
        const prev = this.store.getState().snapshot;
        // Sans instantané de départ, celui demandé à la connexion est en route.
        if (!prev) return;
        const next = applyLumyDelta(prev, m.delta);
        if (next) this.setSnapshot(next);
        else void this.refresh();
      } else if (m.type === 'lumy.action') this.handleAction(m.action);
    });
    const offLink = this.chat.subscribe((s, prev) => {
      if (s.link === 'open' && prev.link !== 'open') void this.refresh();
    });
    if (this.chat.getState().link === 'open') void this.refresh();
    this.stop = () => {
      offMsg();
      offLink();
      this.stop = null;
    };
    return this.stop;
  }

  private handleAction(action: LumyUiAction): void {
    if (action.type === 'navigate') {
      navigate(action.route as Route);
      if (action.sessionId) void this.select(action.sessionId);
    }
    if (action.type === 'capture.request')
      this.store.setState({ capture: { requestId: action.requestId, reason: action.reason } });
    if (
      action.type === 'capture.closed' &&
      this.store.getState().capture?.requestId === action.requestId
    )
      this.store.setState({ capture: null });
    this.onUiAction?.(action);
  }

  destroy(): void {
    this.stop?.();
  }

  private setSnapshot(snapshot: LumySnapshot): void {
    this.store.setState({ snapshot, loaded: true, error: null });
  }

  /** Exécute une commande en gérant `busy` et `error` ; relance l'erreur à l'appelant. */
  private async run<T>(fn: () => Promise<T>): Promise<T> {
    this.pending += 1;
    this.store.setState({ busy: true });
    try {
      const out = await fn();
      this.store.setState({ error: null });
      return out;
    } catch (e) {
      const message = errText(e);
      this.store.setState({ error: message });
      throw e instanceof Error ? e : new Error(message);
    } finally {
      this.pending -= 1;
      if (this.pending === 0) this.store.setState({ busy: false });
    }
  }

  private patchProfile(profile: LumyProfile): void {
    this.store.setState((s) => (s.snapshot ? { snapshot: { ...s.snapshot, profile } } : s));
  }

  async refresh(): Promise<void> {
    try {
      const r = await this.client
        .request({ type: 'lumy.get', delta: true })
        // Serveur distant plus ancien : il refuse l'option et diffuse des instantanés complets.
        .catch(() => this.client.request({ type: 'lumy.get' }));
      if (r.command === 'lumy.get') this.setSnapshot(r.data.snapshot);
    } catch (e) {
      this.store.setState({ error: errText(e) });
    }
  }

  /** Crée au besoin la conversation principale de Lumy et l'affiche. Renvoie son identifiant. */
  async ensureSession(): Promise<string> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.session' });
      if (r.command !== 'lumy.session') throw new Error('Réponse inattendue');
      this.patchProfile(r.data.profile);
      this.chat.actions.upsertSession(r.data.session);
      await this.select(r.data.session.id);
      return r.data.session.id;
    });
  }

  /** Identifiant de la conversation principale, sans changer la conversation affichée. */
  async mainSessionId(): Promise<string> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.session' });
      if (r.command !== 'lumy.session') throw new Error('Réponse inattendue');
      this.patchProfile(r.data.profile);
      this.chat.actions.upsertSession(r.data.session);
      return r.data.session.id;
    });
  }

  /** Affiche une conversation Lumy (tâche, routine…) avec son historique. */
  async openSession(sessionId: string): Promise<void> {
    await this.select(sessionId);
  }

  /** Repart d'une conversation principale neuve (mémoire, routines, tâches et espaces conservés). */
  async resetSession(): Promise<string> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.resetSession' });
      if (r.command !== 'lumy.resetSession') throw new Error('Réponse inattendue');
      this.patchProfile(r.data.profile);
      this.chat.actions.upsertSession(r.data.session);
      await this.select(r.data.session.id);
      return r.data.session.id;
    });
  }

  async updateProfile(patch: LumyProfilePatch): Promise<LumyProfile> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.updateProfile', patch });
      if (r.command !== 'lumy.updateProfile') throw new Error('Réponse inattendue');
      this.patchProfile(r.data.profile);
      return r.data.profile;
    });
  }

  // --- Tâches de fond ---

  async createTask(draft: LumyTaskDraftInput): Promise<LumyTask> {
    return this.run(async () => {
      const r = await this.client.request({
        type: 'lumy.task.create',
        draft: LumyTaskDraft.parse(draft),
      });
      if (r.command !== 'lumy.task.create') throw new Error('Réponse inattendue');
      return r.data.task;
    });
  }

  async runTask(taskId: string): Promise<LumyTask> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.task.run', taskId });
      if (r.command !== 'lumy.task.run') throw new Error('Réponse inattendue');
      return r.data.task;
    });
  }

  async steerTask(taskId: string, message: string): Promise<LumyTask> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.task.steer', taskId, message });
      if (r.command !== 'lumy.task.steer') throw new Error('Réponse inattendue');
      return r.data.task;
    });
  }

  async cancelTask(taskId: string): Promise<LumyTask> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.task.cancel', taskId });
      if (r.command !== 'lumy.task.cancel') throw new Error('Réponse inattendue');
      return r.data.task;
    });
  }

  async removeTask(taskId: string): Promise<void> {
    await this.run(() => this.client.request({ type: 'lumy.task.remove', taskId }));
  }

  async promoteTaskToRoutine(taskId: string, name: string, schedule: string): Promise<LumyRoutine> {
    return this.run(async () => {
      const r = await this.client.request({
        type: 'lumy.task.promoteToRoutine',
        taskId,
        name,
        schedule,
      });
      if (r.command !== 'lumy.task.promoteToRoutine') throw new Error('Réponse inattendue');
      return r.data.routine;
    });
  }

  // --- Routines ---

  async createRoutine(draft: LumyRoutineDraftInput): Promise<LumyRoutine> {
    return this.run(async () => {
      const r = await this.client.request({
        type: 'lumy.routine.create',
        draft: LumyRoutineDraft.parse(draft),
      });
      if (r.command !== 'lumy.routine.create') throw new Error('Réponse inattendue');
      return r.data.routine;
    });
  }

  async updateRoutine(routineId: string, patch: LumyRoutinePatch): Promise<LumyRoutine> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.routine.update', routineId, patch });
      if (r.command !== 'lumy.routine.update') throw new Error('Réponse inattendue');
      return r.data.routine;
    });
  }

  async removeRoutine(routineId: string): Promise<void> {
    await this.run(() => this.client.request({ type: 'lumy.routine.remove', routineId }));
  }

  async runRoutine(routineId: string): Promise<{ routine: LumyRoutine; task: LumyTask }> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.routine.run', routineId });
      if (r.command !== 'lumy.routine.run') throw new Error('Réponse inattendue');
      return r.data;
    });
  }

  // --- Approbations ---

  async decideApproval(
    approvalId: string,
    decision: 'approved' | 'rejected',
    note?: string,
  ): Promise<LumyApproval> {
    return this.run(async () => {
      const trimmed = note?.trim();
      const r = await this.client.request({
        type: 'lumy.approval.decide',
        approvalId,
        decision,
        ...(trimmed ? { note: trimmed } : {}),
      });
      if (r.command !== 'lumy.approval.decide') throw new Error('Réponse inattendue');
      return r.data.approval;
    });
  }

  // --- Boîte de réception ---

  async markInboxRead(itemId?: string, all?: boolean): Promise<void> {
    await this.run(() =>
      this.client.request({
        type: 'lumy.inbox.markRead',
        ...(itemId ? { itemId } : {}),
        ...(all ? { all } : {}),
      }),
    );
  }

  async updateInbox(
    itemId: string,
    patch: { pinned?: boolean; archived?: boolean },
  ): Promise<LumyInboxItem> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.inbox.update', itemId, ...patch });
      if (r.command !== 'lumy.inbox.update') throw new Error('Réponse inattendue');
      return r.data.item;
    });
  }

  async removeInbox(itemId: string): Promise<void> {
    await this.run(() => this.client.request({ type: 'lumy.inbox.remove', itemId }));
  }

  // --- Espaces ---

  async upsertSpace(space: LumySpaceDraftInput): Promise<LumySpace> {
    return this.run(async () => {
      const r = await this.client.request({
        type: 'lumy.space.upsert',
        space: LumySpaceDraft.parse(space),
      });
      if (r.command !== 'lumy.space.upsert') throw new Error('Réponse inattendue');
      return r.data.space;
    });
  }

  async removeSpace(spaceId: string): Promise<void> {
    await this.run(() => this.client.request({ type: 'lumy.space.remove', spaceId }));
  }

  // --- Heartbeat ---

  async runHeartbeat(): Promise<LumyTask> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.heartbeat.run' });
      if (r.command !== 'lumy.heartbeat.run') throw new Error('Réponse inattendue');
      return r.data.task;
    });
  }

  // --- Scène holographique en direct ---

  async clearStage(): Promise<void> {
    await this.run(() => this.client.request({ type: 'lumy.stage.clear' }));
  }

  async setStageStep(step: number): Promise<LumyStagePresentation | null> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.stage.setStep', step });
      if (r.command !== 'lumy.stage.setStep') throw new Error('Réponse inattendue');
      return r.data.stage;
    });
  }

  async saveStageAsArtifact(): Promise<ArtifactDetail> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.stage.saveArtifact' });
      if (r.command !== 'lumy.stage.saveArtifact') throw new Error('Réponse inattendue');
      return r.data.artifact;
    });
  }

  /** Ouvre un panneau alimenté par les données réelles de Lumio (sans passer par le modèle). */
  async openLiveStage(live: LumyStageLive): Promise<LumyStagePresentation> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.stage.live', live });
      if (r.command !== 'lumy.stage.live') throw new Error('Réponse inattendue');
      return r.data.stage;
    });
  }

  async stageHistory(): Promise<LumyStageSummary[]> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.stage.history' });
      if (r.command !== 'lumy.stage.history') throw new Error('Réponse inattendue');
      return r.data.stages;
    });
  }

  async restoreStage(stageId: string): Promise<LumyStagePresentation> {
    return this.run(async () => {
      const r = await this.client.request({ type: 'lumy.stage.restore', stageId });
      if (r.command !== 'lumy.stage.restore') throw new Error('Réponse inattendue');
      return r.data.stage;
    });
  }

  async forgetStage(stageId: string): Promise<void> {
    await this.run(() => this.client.request({ type: 'lumy.stage.forget', stageId }));
  }

  // --- Vision ---

  /** Répond à la demande de capture en cours ; sans image : refus. */
  async submitCapture(image: LumyCaptureImage | null, error?: string): Promise<void> {
    const capture = this.store.getState().capture;
    if (!capture) return;
    this.store.setState({ capture: null });
    await this.run(() =>
      this.client.request(
        {
          type: 'lumy.capture.submit',
          requestId: capture.requestId,
          ...(image ? { image } : {}),
          ...(error ? { error: error.slice(0, 300) } : {}),
        },
        { timeoutMs: 60_000 },
      ),
    );
  }

  clearError(): void {
    this.store.setState({ error: null });
  }
}
