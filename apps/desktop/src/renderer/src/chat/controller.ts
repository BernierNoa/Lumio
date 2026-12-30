import type {
  CoreConnection,
  Effort,
  MediaRef,
  MediaType,
  PermissionMode,
  ProjectInfo,
  Provider,
  SessionInfo,
  WorktreeMergeResult,
} from '@lumio/protocol';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';
import { visibleCodeSessionIds } from '../code/workspace-logic';
import { fileToBase64 } from './media';

const MODEL_KEY = 'lumio.chat.model';
export function saveModel(model: string): void {
  try {
    localStorage.setItem(MODEL_KEY, model);
  } catch {
    /* stockage indisponible : le modèle par défaut s'applique */
  }
}

/** Actions de l'onglet Chat : orchestre le client WebSocket et le store. Aucune logique d'affichage. */
export class ChatController {
  constructor(
    private readonly client: CoreClient,
    private readonly store: ChatStore,
    private readonly engine: () => CoreConnection['engine'],
    /** Choix d'un dossier : sélecteur natif (ce PC) ou navigateur de dossiers du serveur distant. */
    private readonly pickFolder: () => Promise<string | null> = () => window.lumio.pickFolder(),
  ) {}

  private fail(e: unknown): void {
    this.store.actions.addNotice('request', e instanceof Error ? e.message : String(e));
  }

  async select(sessionId: string | null): Promise<void> {
    this.store.actions.select(sessionId);
    if (sessionId && !this.store.getState().loaded[sessionId]) {
      try {
        await this.client.loadHistory(sessionId);
      } catch (e) {
        this.fail(e);
      }
    }
  }

  /** Nouveau chat vide, sélectionné ; la session n'existe côté core qu'au premier message. */
  newChat(): void {
    this.store.actions.select(null);
  }

  /** Mode de permission du prochain chat (avant que la conversation n'existe) : « default » ou « auto ». */
  draftMode: PermissionMode = 'default';

  setDraftMode(mode: PermissionMode): void {
    this.draftMode = mode;
  }

  private async createSession(
    model: string,
    provider?: Provider,
    effort?: Effort | null,
  ): Promise<SessionInfo> {
    const state = this.store.getState();
    const settings = state.settings;
    const prov = provider ?? settings.defaultChatProvider ?? 'claude';
    const eff = effort ?? settings.defaultChatEffort ?? undefined;
    const r = await this.client.request({
      type: 'session.create',
      kind: 'chat',
      provider: prov,
      engine: this.engine() === 'fake' ? 'fake' : prov,
      permissionMode: this.draftMode, // explicite (le moteur choisit sinon son propre défaut)
      model,
      ...(eff ? { effort: eff } : {}),
      ...(state.draftChatTools !== null ? { toolsEnabled: state.draftChatTools } : {}),
      ...(state.draftChatBrowser !== null ? { browserEnabled: state.draftChatBrowser } : {}),
      ...(state.draftChatMemory !== null ? { memoryEnabled: state.draftChatMemory } : {}),
    });
    if (r.command !== 'session.create') throw new Error('Réponse inattendue');
    const session = r.data.session;
    this.store.actions.setHistory(session, []);
    this.store.actions.select(session.id);
    return session;
  }

  /** Dépose une image ou un PDF auprès du cœur ; renvoie la référence légère à joindre à `session.send`. */
  async uploadMedia(file: File, name: string, mediaType: MediaType): Promise<MediaRef> {
    const dataBase64 = await fileToBase64(file);
    const r = await this.client.request(
      { type: 'media.upload', name, mediaType, dataBase64 },
      { timeoutMs: 60_000 },
    );
    if (r.command !== 'media.upload') throw new Error('Réponse inattendue');
    return r.data.media;
  }

  /** Envoie un message ; crée la conversation si aucune n'est sélectionnée. */
  /** Renvoie false si le message n'a pas été envoyé (la cause est déjà affichée). */
  async send(
    text: string,
    model: string,
    provider?: Provider,
    effort?: Effort | null,
    mediaIds: string[] = [],
    voiceMode?: boolean,
  ): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed && mediaIds.length === 0) return false;
    try {
      const { selectedId, sessions } = this.store.getState();
      const session =
        selectedId && sessions[selectedId]
          ? sessions[selectedId]
          : await this.createSession(model, provider, effort);
      await this.client.request({
        type: 'session.send',
        sessionId: session.id,
        text: trimmed,
        ...(mediaIds.length ? { media: mediaIds } : {}),
        ...(voiceMode ? { voiceMode: true } : {}),
      });
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  // ---------- file de messages (l'état revient par `session.updated`) ----------

  /** Renvoie false si le message n'a pas été mis en attente (la cause est déjà affichée). */
  async queueMessage(
    sessionId: string,
    text: string,
    attachments: string[] = [],
    mediaIds: string[] = [],
  ): Promise<boolean> {
    return this.attempt({
      type: 'session.queue.add',
      sessionId,
      text: text.trim(),
      ...(attachments.length ? { attachments } : {}),
      ...(mediaIds.length ? { media: mediaIds } : {}),
    });
  }

  updateQueued(sessionId: string, messageId: string, text: string): Promise<boolean> {
    return this.attempt({ type: 'session.queue.update', sessionId, messageId, text });
  }

  removeQueued(sessionId: string, messageId: string): Promise<boolean> {
    return this.attempt({ type: 'session.queue.remove', sessionId, messageId });
  }

  holdQueued(sessionId: string, messageId: string, held: boolean): Promise<boolean> {
    return this.attempt({ type: 'session.queue.hold', sessionId, messageId, held });
  }

  runQueue(sessionId: string): Promise<boolean> {
    return this.attempt({ type: 'session.queue.run', sessionId });
  }

  private async attempt(command: Parameters<CoreClient['request']>[0]): Promise<boolean> {
    try {
      await this.client.request(command);
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  async interrupt(sessionId: string): Promise<void> {
    try {
      await this.client.request({ type: 'session.interrupt', sessionId });
    } catch (e) {
      this.fail(e);
    }
  }

  async respondPermission(
    sessionId: string,
    requestId: string,
    decision: 'allow' | 'allowAlways' | 'deny',
  ): Promise<void> {
    try {
      await this.client.request({ type: 'permission.respond', sessionId, requestId, decision });
    } catch (e) {
      this.fail(e);
    }
  }

  async rename(sessionId: string, title: string): Promise<void> {
    const t = title.trim();
    if (!t) return;
    try {
      await this.client.request({ type: 'session.rename', sessionId, title: t });
    } catch (e) {
      this.fail(e);
    }
  }

  async remove(sessionId: string): Promise<void> {
    try {
      await this.client.request({ type: 'session.delete', sessionId });
    } catch (e) {
      this.fail(e);
    }
  }

  async setModel(sessionId: string | null, model: string): Promise<void> {
    saveModel(model);
    if (!sessionId) return;
    try {
      await this.client.request({ type: 'session.setModel', sessionId, model });
    } catch (e) {
      this.fail(e);
    }
  }

  async setEffort(sessionId: string | null, effort: Effort): Promise<void> {
    this.store.actions.setDraftChatEffort(effort);
    if (!sessionId) return;
    try {
      await this.client.request({ type: 'session.setEffort', sessionId, effort });
    } catch (e) {
      this.fail(e);
    }
  }

  /** Résume la conversation (natif sur Claude, synthétique sur Codex / Antigravity / Ollama). */
  async compact(sessionId: string): Promise<void> {
    try {
      await this.client.request({ type: 'session.compact', sessionId }, { timeoutMs: 60_000 });
    } catch (e) {
      this.fail(e);
    }
  }

  /** Crée une nouvelle session neuve pré-remplie avec un résumé concis de la conversation courante. */
  async continueFresh(sessionId: string): Promise<SessionInfo | null> {
    try {
      const r = await this.client.request(
        { type: 'session.continueFresh', sessionId },
        { timeoutMs: 60_000 },
      );
      if (r.command !== 'session.continueFresh') return null;
      const created = r.data.session;
      this.store.actions.upsertSession(created);
      await this.client.loadHistory(created.id);
      if (created.kind === 'chat') {
        this.store.actions.select(created.id);
      } else {
        this.store.actions.openCodeSession(created.id, 'tab');
      }
      return created;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  /** Limite d'usage atteinte : continue chez un autre fournisseur, dans une nouvelle session qu'on ouvre aussitôt. */
  async relaySession(sessionId: string, provider: Provider): Promise<SessionInfo | null> {
    try {
      const r = await this.client.request(
        { type: 'session.relay', sessionId, provider },
        { timeoutMs: 90_000 },
      );
      if (r.command !== 'session.relay') return null;
      const created = r.data.session;
      this.store.actions.upsertSession(created);
      await this.client.loadHistory(created.id);
      if (created.kind === 'chat') this.store.actions.select(created.id);
      else this.store.actions.openCodeSession(created.id, 'tab');
      return created;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  /** Active ou coupe les serveurs MCP, le navigateur intégré, la mémoire et/ou l'orchestrateur pour cette session. */
  async setSessionTools(
    sessionId: string | null,
    patch: {
      toolsEnabled?: boolean | null;
      browserEnabled?: boolean | null;
      memoryEnabled?: boolean | null;
      orchestratorEnabled?: boolean | null;
    },
  ): Promise<void> {
    if (!sessionId) {
      if (patch.toolsEnabled !== undefined)
        this.store.actions.setDraftChatTools(patch.toolsEnabled);
      if (patch.browserEnabled !== undefined)
        this.store.actions.setDraftChatBrowser(patch.browserEnabled);
      if (patch.memoryEnabled !== undefined)
        this.store.actions.setDraftChatMemory(patch.memoryEnabled);
      return;
    }
    try {
      const r = await this.client.request({ type: 'session.setTools', sessionId, ...patch });
      if (r.command === 'session.setTools') this.store.actions.upsertSession(r.data.session);
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------- onglet Code ----------

  /** Ouvre le sélecteur de dossier (natif, ou celui du serveur distant), puis le core valide et enregistre. */
  async addProject(): Promise<ProjectInfo | null> {
    try {
      const folder = await this.pickFolder();
      if (!folder) return null;
      const r = await this.client.request({ type: 'project.add', path: folder });
      if (r.command !== 'project.add') return null;
      this.store.actions.upsertProject(r.data.project);
      return r.data.project;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  async updateProject(
    projectId: string,
    patch: {
      name?: string;
      useClaudeSettings?: boolean;
      claudeSettings?: 'inherit' | 'on' | 'off';
      connectors?: 'inherit' | 'on' | 'off';
    },
  ): Promise<void> {
    try {
      const r = await this.client.request({ type: 'project.update', projectId, ...patch });
      if (r.command === 'project.update') this.store.actions.upsertProject(r.data.project);
    } catch (e) {
      this.fail(e);
    }
  }

  async removeProject(projectId: string): Promise<void> {
    try {
      await this.client.request({ type: 'project.remove', projectId });
    } catch (e) {
      this.fail(e);
    }
  }

  async selectCode(
    sessionId: string | null,
    opts?: { mode?: 'tab' | 'split'; targetPaneId?: string },
  ): Promise<void> {
    if (sessionId === null) {
      this.store.actions.selectCode(null);
      return;
    }
    this.store.actions.openCodeSession(sessionId, opts?.mode ?? 'tab', opts?.targetPaneId);
    if (!this.store.getState().loaded[sessionId]) {
      try {
        await this.client.loadHistory(sessionId);
      } catch (e) {
        this.fail(e);
      }
    }
  }

  /** Charge l'historique de toutes les sessions de code visibles (restauration multi-volets ou changement d'onglet). */
  async ensureVisibleCodeHistories(): Promise<void> {
    const state = this.store.getState();
    const visible = [...visibleCodeSessionIds(state.codeWorkspace)];
    await Promise.all(
      visible.map(async (id) => {
        const cur = this.store.getState();
        if (!cur.sessions[id] || cur.loaded[id]) return;
        try {
          await this.client.loadHistory(id);
        } catch (e) {
          this.fail(e);
        }
      }),
    );
  }

  /** Nouvelle session de code dans un projet : le core fixe le cwd (dossier du projet) et la branche. */
  async newCodeSession(
    projectId: string,
    mode: PermissionMode = this.store.getState().settings.defaultPermissionMode,
    provider?: Provider,
    model?: string,
    opts?: { split?: boolean; targetPaneId?: string; open?: boolean; useWorktree?: boolean },
  ): Promise<SessionInfo | null> {
    try {
      const s = this.store.getState().settings;
      const prov = provider ?? s.defaultCodeProvider ?? 'claude';
      const chosenModel =
        model ?? (prov === s.defaultCodeProvider ? s.defaultCodeModel : undefined);
      const chosenEffort = s.defaultCodeEffort ?? undefined;
      const r = await this.client.request({
        type: 'session.create',
        kind: 'code',
        provider: prov,
        engine: this.engine() === 'fake' ? 'fake' : prov,
        projectId,
        ...(chosenModel ? { model: chosenModel } : {}),
        ...(chosenEffort ? { effort: chosenEffort } : {}),
        ...(opts?.useWorktree ? { useWorktree: true } : {}),
        permissionMode: mode,
      });
      if (r.command !== 'session.create') return null;
      this.store.actions.setHistory(r.data.session, []);
      if (opts?.open !== false) {
        this.store.actions.openCodeSession(
          r.data.session.id,
          opts?.split ? 'split' : 'tab',
          opts?.targetPaneId,
        );
      }
      return r.data.session;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  /**
   * Change le CLI (ou le modèle, pour un CLI qui le fixe par session) d'une session de code pas encore
   * lancée : le fournisseur est fixé à la création,
   * on recrée donc une session vide (même projet, même mode) et on remplace l'ancienne à la même position d'onglet.
   */
  async switchCodeProvider(sessionId: string, provider: Provider, model?: string): Promise<void> {
    const old = this.store.getState().sessions[sessionId];
    if (!old?.projectId) return;
    if (old.provider === provider && (!model || model === old.model)) return;
    if ((this.store.getState().events[sessionId] ?? []).length > 0) return;
    const created = await this.newCodeSession(old.projectId, old.permissionMode, provider, model, {
      open: false,
    });
    if (created) {
      this.store.actions.replaceCodeSession(sessionId, created.id);
      await this.remove(sessionId);
    }
  }

  /** Renvoie false si le message n'a pas été envoyé (la cause est déjà affichée). */
  async sendCode(
    sessionId: string,
    text: string,
    attachments: string[] = [],
    mediaIds: string[] = [],
    voiceMode?: boolean,
  ): Promise<boolean> {
    const t = text.trim();
    if (!t && mediaIds.length === 0) return false;
    try {
      await this.client.request({
        type: 'session.send',
        sessionId,
        text: t,
        ...(attachments.length ? { attachments } : {}),
        ...(mediaIds.length ? { media: mediaIds } : {}),
        ...(voiceMode ? { voiceMode: true } : {}),
      });
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  async setMode(sessionId: string, mode: PermissionMode): Promise<void> {
    try {
      await this.client.request({ type: 'session.setMode', sessionId, mode });
    } catch (e) {
      this.fail(e);
    }
  }

  async archive(sessionId: string, archived: boolean): Promise<void> {
    try {
      await this.client.request({
        type: archived ? 'session.archive' : 'session.unarchive',
        sessionId,
      });
    } catch (e) {
      this.fail(e);
    }
  }

  /** Fichiers du projet pour l'auto-complétion `@` (listés par le core, jamais par le renderer). */
  async listFiles(projectId: string, query: string): Promise<string[]> {
    try {
      const r = await this.client.request({ type: 'project.files', projectId, query, limit: 30 });
      return r.command === 'project.files' ? r.data.files : [];
    } catch {
      return [];
    }
  }

  async loadCheckpoints(sessionId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'checkpoint.list', sessionId });
      if (r.command === 'checkpoint.list') {
        this.store.actions.setCheckpoints(sessionId, r.data.checkpoints);
      }
    } catch {
      /* silencieux */
    }
  }

  async loadOrchestratorState(sessionId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'orchestrator.state', sessionId });
      if (r.command === 'orchestrator.state') {
        this.store.actions.setOrchestratorState(r.data.state);
      }
    } catch {
      /* silencieux */
    }
  }

  async stopOrchestratorRun(sessionId: string, runId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'orchestrator.stopRun', sessionId, runId });
      if (r.command === 'orchestrator.stopRun') {
        this.store.actions.setOrchestratorState(r.data.state);
      }
    } catch (e) {
      this.fail(e);
    }
  }

  async clearOrchestrator(sessionId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'orchestrator.clear', sessionId });
      if (r.command === 'orchestrator.clear') {
        this.store.actions.setOrchestratorState(r.data.state);
      }
    } catch (e) {
      this.fail(e);
    }
  }

  async rewindToCheckpoint(sessionId: string, checkpointId: string): Promise<boolean> {
    try {
      const r = await this.client.request({
        type: 'checkpoint.rewind',
        sessionId,
        checkpointId,
      });
      if (r.command === 'checkpoint.rewind') {
        this.store.actions.setHistory(r.data.session, r.data.events);
        this.store.actions.setCheckpoints(sessionId, r.data.checkpoints);
        return true;
      }
      return false;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  async loadWorktreeStatus(projectId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'worktree.status', projectId });
      if (r.command === 'worktree.status' && r.data.branches.length > 0) {
        this.store.actions.setWorktreeMergePrompt(r.data);
      }
    } catch (e) {
      this.fail(e);
    }
  }

  async mergeWorktreeBranches(
    projectId: string,
    sessionIds?: string[],
    deleteAfterMerge = true,
  ): Promise<WorktreeMergeResult | null> {
    try {
      const r = await this.client.request({
        type: 'worktree.mergeAll',
        projectId,
        ...(sessionIds ? { sessionIds } : {}),
        deleteAfterMerge,
      });
      if (r.command !== 'worktree.mergeAll') return null;
      const res = r.data;
      if (res.conflicts.length === 0) {
        this.store.actions.setWorktreeMergePrompt(null);
      }
      if (res.conflicts.length > 0) {
        this.store.actions.addNotice(
          'request',
          `${res.conflicts.length} conflit(s) lors de la fusion — worktree(s) conservé(s).`,
        );
      }
      return res;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  async discardWorktree(sessionId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'worktree.discard', sessionId });
      if (r.command === 'worktree.discard') {
        this.store.actions.upsertSession(r.data.session);
      }
    } catch (e) {
      this.fail(e);
    }
  }
}
