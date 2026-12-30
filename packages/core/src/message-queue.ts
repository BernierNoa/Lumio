import {
  ProtocolError,
  QUEUE_MAX_MESSAGES,
  type QueuedMessage,
  type SessionInfo,
} from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import type { Logger } from './logger';
import type { MediaStore } from './media';
import { validateMentions } from './projects';
import type { SessionManager } from './session-manager';

export interface MessageQueueOptions {
  manager: Pick<SessionManager, 'find' | 'setQueue' | 'compactionSettled'>;
  media: Pick<MediaStore, 'resolveIds'>;
  logger: Logger;
  /** Même chemin qu'un message envoyé à la main (checkpoint compris). */
  deliver: (sessionId: string, message: QueuedMessage) => Promise<void>;
  /** Un tour s'était terminé avec une file non vide, mais finalement rien n'est parti (message retiré ou refusé). */
  onDrained?: (session: SessionInfo) => void;
}

const isBusy = (s: SessionInfo) => s.status === 'working' || s.status === 'waiting';
const errMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Messages écrits pendant un tour. Un seul part à la fin de chaque tour réussi. Après une interruption, une erreur ou
 * un redémarrage du cœur, la file reste en base mais ne repart pas seule : elle est « en pause » (session au repos).
 */
export class MessageQueue {
  /** Session → message en cours d'envoi (ni modifiable ni supprimable). */
  private readonly sending = new Map<string, string>();
  /** Session → message en cours de modification dans l'interface. */
  private readonly held = new Map<string, string>();
  /** Sessions dont le tour est fini et dont la suite dépend encore de la file. */
  private readonly awaiting = new Set<string>();
  private readonly draining = new Set<string>();
  private readonly again = new Set<string>();
  private disposed = false;

  constructor(private readonly options: MessageQueueOptions) {}

  add(
    sessionId: string,
    text: string,
    attachments: readonly string[] = [],
    mediaIds: readonly string[] = [],
  ): void {
    const session = this.require(sessionId);
    if (session.archivedAt !== null)
      throw new ProtocolError('invalid_message', 'Session archivée : désarchive-la pour continuer');
    const queue = session.queue ?? [];
    if (queue.length >= QUEUE_MAX_MESSAGES)
      throw new ProtocolError(
        'invalid_message',
        `La file est pleine (${QUEUE_MAX_MESSAGES} messages maximum)`,
      );
    const trimmed = text.trim();
    const media = this.options.media.resolveIds(mediaIds).map((m) => m.ref);
    this.validate(session, trimmed, attachments, media.length > 0);
    this.options.manager.setQueue(sessionId, [
      ...queue,
      {
        id: randomUUID(),
        text: trimmed,
        attachments: [...attachments],
        media,
        createdAt: Date.now(),
      },
    ]);
    // Le tour s'est terminé pendant la saisie : rien ne viendrait déclencher l'envoi.
    if (!isBusy(session) && queue.length === 0) this.drain(sessionId);
  }

  update(sessionId: string, messageId: string, text: string): void {
    const session = this.require(sessionId);
    const queue = session.queue ?? [];
    const message = queue.find((m) => m.id === messageId);
    if (!message || this.sending.get(sessionId) === messageId)
      throw new ProtocolError('invalid_message', 'Ce message est déjà parti');
    const trimmed = text.trim();
    // Une mention effacée du texte ne doit pas être rajoutée à l'envoi.
    const attachments = message.attachments.filter((a) => trimmed.includes(`@${a}`));
    this.validate(session, trimmed, attachments, message.media.length > 0);
    const { error, ...rest } = message;
    void error;
    this.options.manager.setQueue(
      sessionId,
      queue.map((m) => (m.id === messageId ? { ...rest, text: trimmed, attachments } : m)),
    );
    this.hold(sessionId, messageId, false);
  }

  remove(sessionId: string, messageId: string): void {
    this.require(sessionId);
    if (this.sending.get(sessionId) === messageId)
      throw new ProtocolError('invalid_message', 'Ce message est déjà parti');
    this.drop(sessionId, messageId);
    this.hold(sessionId, messageId, false);
    if (this.awaiting.has(sessionId)) this.drain(sessionId);
  }

  hold(sessionId: string, messageId: string, held: boolean): void {
    const session = this.require(sessionId);
    if (held) {
      if (
        this.sending.get(sessionId) === messageId ||
        !session.queue?.some((m) => m.id === messageId)
      )
        throw new ProtocolError('invalid_message', 'Ce message est déjà parti');
      this.held.set(sessionId, messageId);
      return;
    }
    if (this.held.get(sessionId) !== messageId) return;
    this.held.delete(sessionId);
    if (this.awaiting.has(sessionId)) this.drain(sessionId);
  }

  /** Reprend une file en pause. Sans effet pendant un tour : la file partira à sa fin. */
  run(sessionId: string): void {
    const session = this.require(sessionId);
    if (session.archivedAt !== null)
      throw new ProtocolError('invalid_message', 'Session archivée : désarchive-la pour continuer');
    this.held.delete(sessionId);
    if (!isBusy(session)) this.drain(sessionId);
  }

  /** Renvoie `true` si la file prend la suite : l'appelant ne traite pas encore la session comme terminée. */
  handleTurnCompleted(session: SessionInfo, reason: string): boolean {
    if (reason !== 'completed' || !session.queue?.length) {
      this.awaiting.delete(session.id);
      return false;
    }
    this.awaiting.add(session.id);
    this.drain(session.id);
    return true;
  }

  dispose(): void {
    this.disposed = true;
  }

  private drain(sessionId: string): void {
    if (this.draining.has(sessionId)) {
      this.again.add(sessionId);
      return;
    }
    this.draining.add(sessionId);
    void this.sendNext(sessionId)
      .catch((e: unknown) => {
        if (!this.disposed)
          this.options.logger.warn('file de messages en erreur', {
            sessionId,
            error: errMessage(e),
          });
      })
      .finally(() => {
        this.draining.delete(sessionId);
        if (this.again.delete(sessionId) && !this.disposed) this.drain(sessionId);
      });
  }

  private async sendNext(sessionId: string): Promise<void> {
    // Laisse l'adaptateur finir de clore son tour, et le manager lancer une éventuelle compaction.
    await new Promise((r) => setImmediate(r));
    await this.options.manager.compactionSettled(sessionId);
    if (this.disposed) return;
    const session = this.options.manager.find(sessionId);
    if (!session) {
      this.awaiting.delete(sessionId);
      this.held.delete(sessionId);
      return;
    }
    if (isBusy(session)) return; // un autre tour a démarré : sa fin relancera la file
    const next = session.queue?.[0];
    if (!next) return this.drained(session);
    if (this.held.get(sessionId) === next.id) return; // repart quand la modification se termine

    this.sending.set(sessionId, next.id);
    try {
      await this.options.deliver(sessionId, next);
      this.awaiting.delete(sessionId);
      this.drop(sessionId, next.id);
    } catch (e) {
      if (this.disposed) return;
      if (e instanceof ProtocolError && e.code === 'session_busy') return;
      const current = this.options.manager.find(sessionId);
      if (!current) return;
      this.options.manager.setQueue(
        sessionId,
        (current.queue ?? []).map((m) => (m.id === next.id ? { ...m, error: errMessage(e) } : m)),
      );
      this.drained(current);
    } finally {
      this.sending.delete(sessionId);
    }
  }

  private drained(session: SessionInfo): void {
    if (this.awaiting.delete(session.id)) this.options.onDrained?.(session);
  }

  private drop(sessionId: string, messageId: string): void {
    const queue = this.options.manager.find(sessionId)?.queue ?? [];
    if (queue.some((m) => m.id === messageId))
      this.options.manager.setQueue(
        sessionId,
        queue.filter((m) => m.id !== messageId),
      );
  }

  private validate(
    session: SessionInfo,
    text: string,
    attachments: readonly string[],
    hasMedia: boolean,
  ): void {
    if (!text && !hasMedia)
      throw new ProtocolError('invalid_message', 'Un message ou une pièce jointe est requis');
    if (session.kind === 'code') validateMentions(text, attachments, session.cwd);
  }

  private require(sessionId: string): SessionInfo {
    const session = this.options.manager.find(sessionId);
    if (!session) throw new ProtocolError('unknown_session', `Session inconnue : ${sessionId}`);
    return session;
  }
}
