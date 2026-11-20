import {
  ProtocolError,
  type AgentEvent,
  type AgentEventDraft,
  type Engine,
  type PermissionDecision,
  type PermissionMode,
  type SessionInfo,
  type SessionKind,
  type SessionStatus,
} from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import type { AdapterSession, AgentAdapter } from './adapter';
import { silentLogger, type Logger } from './logger';
import type { Repo } from './storage/repo';

export interface CreateSessionParams {
  kind: SessionKind;
  engine: Engine;
  cwd: string;
  title?: string | undefined;
  projectId?: string | undefined;
  model?: string | undefined;
  permissionMode: PermissionMode;
}

interface Live {
  adapterSession: AdapterSession;
  pendingPermissions: Set<string>;
}

export type EventListener = (event: AgentEvent) => void;

/**
 * Orchestre les sessions : crée, démarre, interrompt, reprend, ferme. Chaque session a son propre
 * adaptateur vivant ; une panne d'un adaptateur est isolée (événement `error`, statut `error`) et ne
 * touche jamais les autres sessions. Tout événement est persisté AVANT d'être diffusé.
 */
export class SessionManager {
  private readonly live = new Map<string, Live>();
  private readonly listeners = new Set<EventListener>();

  constructor(
    private readonly repo: Repo,
    private readonly adapters: Partial<Record<Engine, AgentAdapter>>,
    private readonly logger: Logger = silentLogger,
  ) {}

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---------- lecture ----------

  list(): SessionInfo[] {
    return this.repo.listSessions();
  }

  get(sessionId: string, afterSeq?: number): { session: SessionInfo; events: AgentEvent[] } {
    return { session: this.require(sessionId), events: this.repo.replay(sessionId, afterSeq) };
  }

  isRunning(sessionId: string): boolean {
    return this.live.has(sessionId);
  }

  // ---------- cycle de vie ----------

  create(params: CreateSessionParams): SessionInfo {
    if (!this.adapters[params.engine]) {
      throw new ProtocolError('adapter_error', `Moteur indisponible : ${params.engine}`);
    }
    const now = Date.now();
    const session: SessionInfo = {
      id: randomUUID(),
      kind: params.kind,
      projectId: params.projectId ?? null,
      title: params.title ?? (params.kind === 'chat' ? 'Nouveau chat' : 'Nouvelle session'),
      engine: params.engine,
      model: params.model ?? null,
      permissionMode: params.permissionMode,
      cwd: params.cwd,
      branch: null,
      engineSessionId: null,
      status: 'idle',
      createdAt: now,
      updatedAt: now,
    };
    this.repo.insertSession(session);
    return session;
  }

  /** Démarre l'adaptateur de la session ; reprend (`resume`) si elle a déjà un identifiant moteur. Idempotent. */
  start(sessionId: string): SessionInfo {
    const session = this.require(sessionId);
    if (this.live.has(sessionId)) return session;
    const adapter = this.adapters[session.engine];
    if (!adapter)
      throw new ProtocolError('adapter_error', `Moteur indisponible : ${session.engine}`);

    const live = { pendingPermissions: new Set<string>() } as Live;
    const alive = () => this.live.get(sessionId) === live;
    // Enregistré AVANT adapter.start : un adaptateur peut émettre (ex. identifiant moteur) dès son constructeur.
    this.live.set(sessionId, live);
    try {
      live.adapterSession = adapter.start(
        {
          cwd: session.cwd,
          model: session.model,
          permissionMode: session.permissionMode,
          resume: session.engineSessionId,
        },
        {
          emit: (draft) => {
            if (alive()) this.emit(sessionId, draft, live);
          },
          setEngineSessionId: (id) => {
            if (alive()) this.repo.updateSession(sessionId, { engineSessionId: id });
          },
          crash: (error) => {
            if (alive()) this.crash(sessionId, live, error);
          },
        },
      );
    } catch (e) {
      this.live.delete(sessionId);
      this.crashEvent(sessionId, e);
      throw new ProtocolError('adapter_error', `Échec du démarrage : ${errMessage(e)}`);
    }
    return this.require(sessionId);
  }

  /** Alias explicite pour la commande `session.resume`. */
  resume(sessionId: string): SessionInfo {
    return this.start(sessionId);
  }

  send(sessionId: string, text: string): void {
    const session = this.require(sessionId);
    if (session.status === 'working' || session.status === 'waiting') {
      throw new ProtocolError('session_busy', 'Un tour est déjà en cours');
    }
    this.start(sessionId);
    const live = this.live.get(sessionId);
    if (!live) throw new ProtocolError('session_not_running', 'Session non démarrée');
    this.emit(sessionId, { type: 'message.user', text }, live);
    this.setStatus(sessionId, 'working', live);
    try {
      live.adapterSession.send(text);
    } catch (e) {
      this.crash(sessionId, live, e);
    }
  }

  async interrupt(sessionId: string): Promise<void> {
    this.require(sessionId);
    const live = this.requireLive(sessionId);
    await this.guard(sessionId, live, () => live.adapterSession.interrupt());
  }

  async setMode(sessionId: string, mode: PermissionMode): Promise<void> {
    this.require(sessionId);
    this.repo.updateSession(sessionId, { permissionMode: mode });
    const live = this.live.get(sessionId);
    if (live) await this.guard(sessionId, live, () => live.adapterSession.setMode(mode));
  }

  async setModel(sessionId: string, model: string): Promise<void> {
    this.require(sessionId);
    this.repo.updateSession(sessionId, { model });
    const live = this.live.get(sessionId);
    if (live) await this.guard(sessionId, live, () => live.adapterSession.setModel(model));
  }

  respondPermission(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
    message?: string,
  ): void {
    this.require(sessionId);
    const live = this.requireLive(sessionId);
    if (!live.pendingPermissions.has(requestId)) {
      throw new ProtocolError('unknown_request', `Demande de permission inconnue : ${requestId}`);
    }
    live.pendingPermissions.delete(requestId);
    this.emit(
      sessionId,
      {
        type: 'permission.response',
        requestId,
        decision,
        ...(message === undefined ? {} : { message }),
      },
      live,
    );
    if (live.pendingPermissions.size === 0) this.setStatus(sessionId, 'working', live);
    try {
      live.adapterSession.respondPermission(requestId, decision, message);
    } catch (e) {
      this.crash(sessionId, live, e);
    }
  }

  rename(sessionId: string, title: string): void {
    this.require(sessionId);
    this.repo.updateSession(sessionId, { title });
  }

  /** Ferme l'adaptateur (la session et son historique restent en base, reprenables). */
  async close(sessionId: string): Promise<void> {
    this.require(sessionId);
    const live = this.live.get(sessionId);
    if (!live) return;
    this.live.delete(sessionId);
    await live.adapterSession
      .close()
      .catch((e: unknown) => this.logger.warn('close adaptateur', { error: errMessage(e) }));
    this.setStatusRaw(sessionId, 'idle');
  }

  async delete(sessionId: string): Promise<void> {
    this.require(sessionId);
    const live = this.live.get(sessionId);
    this.live.delete(sessionId);
    if (live) await live.adapterSession.close().catch(() => undefined);
    this.repo.deleteSession(sessionId);
  }

  async shutdown(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.close(id).catch(() => undefined)));
  }

  // ---------- interne ----------

  private require(sessionId: string): SessionInfo {
    const s = this.repo.getSession(sessionId);
    if (!s) throw new ProtocolError('unknown_session', `Session inconnue : ${sessionId}`);
    return s;
  }

  private requireLive(sessionId: string): Live {
    const live = this.live.get(sessionId);
    if (!live) throw new ProtocolError('session_not_running', "La session n'est pas démarrée");
    return live;
  }

  /** Persiste puis diffuse. Met à jour le statut en fonction de l'événement. */
  private emit(sessionId: string, draft: AgentEventDraft, live: Live): void {
    const event = this.repo.appendEvent(sessionId, draft);
    this.broadcast(event);
    switch (draft.type) {
      case 'permission.request':
        live.pendingPermissions.add(draft.requestId);
        this.setStatus(sessionId, 'waiting', live);
        break;
      case 'turn.completed':
        live.pendingPermissions.clear();
        this.setStatus(sessionId, draft.reason === 'error' ? 'error' : 'idle', live);
        break;
      default:
        break;
    }
  }

  private setStatus(sessionId: string, status: SessionStatus, live: Live): void {
    const current = this.repo.getSession(sessionId)?.status;
    if (current === status) return;
    this.repo.setStatus(sessionId, status);
    const event = this.repo.appendEvent(sessionId, { type: 'session.status', status });
    this.broadcast(event);
    void live;
  }

  /** Change le statut sans passer par un adaptateur (fermeture, crash) mais en journalisant. */
  private setStatusRaw(sessionId: string, status: SessionStatus): void {
    if (!this.repo.getSession(sessionId)) return;
    if (this.repo.getSession(sessionId)?.status === status) return;
    this.repo.setStatus(sessionId, status);
    this.broadcast(this.repo.appendEvent(sessionId, { type: 'session.status', status }));
  }

  private broadcast(event: AgentEvent): void {
    for (const l of this.listeners) {
      try {
        l(event);
      } catch (e) {
        this.logger.error('listener', { error: errMessage(e) });
      }
    }
  }

  private async guard(sessionId: string, live: Live, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (e) {
      this.crash(sessionId, live, e);
      throw new ProtocolError('adapter_error', errMessage(e));
    }
  }

  private crash(sessionId: string, live: Live, error: unknown): void {
    if (this.live.get(sessionId) !== live) return;
    this.live.delete(sessionId);
    void live.adapterSession.close().catch(() => undefined);
    this.crashEvent(sessionId, error);
  }

  private crashEvent(sessionId: string, error: unknown): void {
    this.logger.error('crash adaptateur', { sessionId, error: errMessage(error) });
    try {
      if (!this.repo.getSession(sessionId)) return;
      this.broadcast(
        this.repo.appendEvent(sessionId, {
          type: 'error',
          code: 'adapter_crash',
          message: errMessage(error),
        }),
      );
      this.setStatusRaw(sessionId, 'error');
    } catch (e) {
      // Base fermée ou session supprimée pendant le crash : on ne relance jamais une exception depuis un handler d'adaptateur.
      this.logger.error('journalisation du crash impossible', { sessionId, error: errMessage(e) });
    }
  }
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
