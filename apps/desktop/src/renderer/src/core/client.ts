import {
  decodeServerMessage,
  encodeClientMessage,
  ProtocolError,
  type ClientMessage,
  type CoreConnection,
  type ServerMessage,
} from '@lumio/protocol';
import type { ChatStore } from '../store';

/** Sous-ensemble de WebSocket utilisé ici (permet un faux socket en test). */
export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
}

export interface ClientOptions {
  store: ChatStore;
  /** Adresse + jeton du core (fournis par le main via le preload). */
  getConnection: () => Promise<CoreConnection>;
  createSocket?: (url: string) => SocketLike;
  /** Délai avant la n-ième tentative de reconnexion (ms). */
  backoffMs?: (attempt: number) => number;
  requestTimeoutMs?: number;
}

type CommandInput = {
  [K in ClientMessage['type']]: Omit<Extract<ClientMessage, { type: K }>, 'id'>;
}[ClientMessage['type']];
type Reply = Extract<ServerMessage, { type: 'reply' }>;

const OPEN = 1;

/**
 * Client WebSocket du core : reconnexion automatique, requêtes corrélées par id, validation zod de
 * chaque message reçu (un message invalide est signalé, jamais ignoré en silence).
 */
export class CoreClient {
  private socket: SocketLike | undefined;
  private attempt = 0;
  private closedByUser = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private counter = 0;
  private unwatch: (() => void) | undefined;
  private resyncing = new Set<string>();
  /** Événements d'agent reçus, appliqués en un seul rendu par image (le streaming ne bloque pas l'interface). */
  private pendingEvents: Extract<ServerMessage, { type: 'event' }>['event'][] = [];
  private frame: number | undefined;
  private readonly listeners = new Set<(m: ServerMessage) => void>();
  private pending = new Map<
    string,
    {
      resolve: (r: Reply) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  /** Adresse HTTP du cœur (même hôte et port que le WebSocket) : aperçus de pages. */
  httpBase = '';

  constructor(private readonly o: ClientOptions) {}

  connect(): void {
    this.closedByUser = false;
    // Trou de séquence détecté par le store : on recharge depuis le dernier seq connu.
    this.unwatch ??= this.o.store.subscribe((state) => {
      if (state.link !== 'open') return;
      for (const id of Object.keys(state.stale)) {
        if (this.resyncing.has(id)) continue;
        this.resyncing.add(id);
        void this.loadHistory(id)
          .catch(() => undefined)
          .finally(() => this.resyncing.delete(id));
      }
    });
    void this.open();
  }

  /** Abonnement aux messages poussés (flux de terminal, fin de tour…) : hors store, pour les gros volumes. */
  subscribe(listener: (m: ServerMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    this.closedByUser = true;
    this.unwatch?.();
    this.unwatch = undefined;
    clearTimeout(this.timer);
    this.socket?.close();
    this.socket = undefined;
    this.rejectAll(new Error('Connexion fermée'));
  }

  private async open(): Promise<void> {
    const { store } = this.o;
    store.actions.setLink('connecting');
    let connection: CoreConnection;
    try {
      connection = await this.o.getConnection();
    } catch (e) {
      store.actions.addNotice(
        'request',
        `Connexion au cœur impossible : ${e instanceof Error ? e.message : String(e)}`,
      );
      return this.scheduleReconnect();
    }
    this.httpBase = connection.url.replace(/^ws/, 'http');
    const url = `${connection.url}/?token=${encodeURIComponent(connection.token)}`;
    const socket = (
      this.o.createSocket ??
      ((u: string) => new WebSocket(`${u}&caps=push-refresh`) as unknown as SocketLike)
    )(url);
    this.socket = socket;

    socket.onopen = () => {
      this.attempt = 0;
      store.actions.setLink('open');
      void this.resync();
    };
    socket.onmessage = (e) => this.onRaw(String(e.data));
    socket.onerror = () => undefined; // onclose suit toujours : la reconnexion s'y fait
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      store.actions.setLink('closed');
      this.rejectAll(new Error('Le cœur est injoignable'));
      if (!this.closedByUser) this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    clearTimeout(this.timer);
    const delay = (this.o.backoffMs ?? ((n) => Math.min(400 * 2 ** n, 5000)))(this.attempt++);
    this.timer = setTimeout(() => void this.open(), delay);
  }

  private onRaw(raw: string): void {
    let message: ServerMessage;
    try {
      message = decodeServerMessage(raw);
    } catch (e) {
      const detail = e instanceof ProtocolError ? e.message : String(e);
      this.o.store.actions.addNotice('protocol', `Message du cœur invalide (${detail})`);
      return;
    }
    if (message.type === 'event') {
      this.queueEvent(message.event);
      for (const l of this.listeners) l(message);
      return;
    }
    this.flushEvents(); // l'ordre relatif aux autres messages est conservé
    if (message.type === 'reply' || (message.type === 'error' && message.id)) {
      const p = this.pending.get(message.id!);
      if (!p) return;
      this.pending.delete(message.id!);
      clearTimeout(p.timer);
      if (message.type === 'error')
        p.reject(new CoreError(message.error.code, message.error.message, message.error.details));
      else p.resolve(message);
      return;
    }
    if (message.type === 'error') {
      this.o.store.actions.addNotice('request', `${message.error.code} : ${message.error.message}`);
      return;
    }
    this.o.store.actions.applyServerMessage(message);
    for (const l of this.listeners) l(message);
  }

  private queueEvent(event: Extract<ServerMessage, { type: 'event' }>['event']): void {
    this.pendingEvents.push(event);
    if (typeof requestAnimationFrame === 'undefined') return this.flushEvents(); // tests (Node)
    this.frame ??= requestAnimationFrame(() => {
      this.frame = undefined;
      this.flushEvents();
    });
  }

  private flushEvents(): void {
    if (this.frame !== undefined && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.frame);
      this.frame = undefined;
    }
    if (this.pendingEvents.length === 0) return;
    const batch = this.pendingEvents;
    this.pendingEvents = [];
    this.o.store.actions.pushEvents(batch);
  }

  /** Après (re)connexion : listes en parallèle (mises à jour dès réception), puis rattrapage des sessions ouvertes. */
  private async resync(): Promise<void> {
    const { store } = this.o;
    try {
      await Promise.all([
        this.request({ type: 'session.list' }).then((r) => {
          if (r.command === 'session.list') store.actions.setSessions(r.data.sessions);
        }),
        this.request({ type: 'project.list' }).then((r) => {
          if (r.command === 'project.list') store.actions.setProjects(r.data.projects);
        }),
      ]);
      const s = store.getState();
      await Promise.all([
        ...Object.keys(s.loaded).map((id) => this.loadHistory(id)),
        this.request({ type: 'settings.get' }).then((r) => {
          if (r.command === 'settings.get') store.actions.setSettings(r.data.settings);
        }),
        this.request({ type: 'mcp.list' }).then((r) => {
          if (r.command === 'mcp.list') store.actions.setMcpServers(r.data.servers);
        }),
      ]);
    } catch {
      /* la perte du lien relancera resync à la reconnexion */
    }
  }

  /** Charge (ou complète) l'historique d'une session depuis le dernier seq connu. */
  async loadHistory(sessionId: string): Promise<void> {
    const { store } = this.o;
    const known = store.getState().events[sessionId];
    const afterSeq = known?.length ? known.at(-1)!.seq : undefined;
    const r = await this.request({
      type: 'session.get',
      sessionId,
      ...(afterSeq === undefined ? {} : { afterSeq }),
    });
    if (r.command === 'session.get') store.actions.setHistory(r.data.session, r.data.events);
  }

  /** `timeoutMs` : délai propre à une commande longue (ex. installation sur un serveur distant). */
  request(cmd: CommandInput, opts: { timeoutMs?: number } = {}): Promise<Reply> {
    const socket = this.socket;
    if (!socket || socket.readyState !== OPEN)
      return Promise.reject(new CoreError('unavailable', 'Le cœur est injoignable'));
    const id = `r${++this.counter}`;
    return new Promise<Reply>((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.pending.delete(id);
          reject(new CoreError('timeout', 'Le cœur ne répond pas'));
        },
        opts.timeoutMs ?? this.o.requestTimeoutMs ?? 15_000,
      );
      this.pending.set(id, { resolve, reject, timer });
      try {
        socket.send(encodeClientMessage({ ...cmd, id } as ClientMessage));
      } catch (e) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  private rejectAll(error: Error): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(error);
      this.pending.delete(id);
    }
  }
}

export class CoreError extends Error {
  constructor(
    readonly code: string,
    message: string,
    /** Détails structurés fournis par le cœur (ex. empreinte d'une clé d'hôte). */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'CoreError';
  }
}
