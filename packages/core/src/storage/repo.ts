import type { AgentEvent, AgentEventDraft, SessionInfo, SessionStatus } from '@lumio/protocol';
import { AgentEventSchema } from '@lumio/protocol';
import { and, asc, desc, eq, gt, max, or } from 'drizzle-orm';
import type { LumioDb } from './db';
import { events, projects, sessions } from './schema';

type SessionRow = typeof sessions.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;

function toInfo(r: SessionRow): SessionInfo {
  return { ...r };
}

/** Accès aux sessions et au journal d'événements. Aucun secret ne transite par ici. */
export class Repo {
  /** Prochain `seq` par session (cache : le cœur est le seul écrivain). */
  private nextSeq = new Map<string, number>();

  constructor(private readonly db: LumioDb) {}

  insertSession(s: SessionInfo): void {
    this.db.insert(sessions).values(s).run();
  }

  getSession(id: string): SessionInfo | undefined {
    const r = this.db.select().from(sessions).where(eq(sessions.id, id)).get();
    return r ? toInfo(r) : undefined;
  }

  listSessions(): SessionInfo[] {
    return this.db.select().from(sessions).orderBy(desc(sessions.updatedAt)).all().map(toInfo);
  }

  updateSession(id: string, patch: Partial<Omit<SessionInfo, 'id'>>): void {
    this.db
      .update(sessions)
      .set({ ...patch, updatedAt: Date.now() })
      .where(eq(sessions.id, id))
      .run();
  }

  setStatus(id: string, status: SessionStatus): void {
    this.updateSession(id, { status });
  }

  // ---------- projets ----------

  insertProject(p: ProjectRow): void {
    this.db.insert(projects).values(p).run();
  }

  getProject(id: string): ProjectRow | undefined {
    return this.db.select().from(projects).where(eq(projects.id, id)).get();
  }

  listProjects(): ProjectRow[] {
    return this.db.select().from(projects).orderBy(asc(projects.createdAt)).all();
  }

  updateProject(id: string, patch: Partial<Omit<ProjectRow, 'id'>>): void {
    this.db.update(projects).set(patch).where(eq(projects.id, id)).run();
  }

  deleteProject(id: string): void {
    this.db.delete(projects).where(eq(projects.id, id)).run();
  }

  sessionIdsOfProject(projectId: string): string[] {
    return this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.projectId, projectId))
      .all()
      .map((r) => r.id);
  }

  /** Au démarrage du core, aucun adaptateur n'est vivant : « working/waiting » est obsolète. */
  resetStaleStatuses(): void {
    this.db
      .update(sessions)
      .set({ status: 'idle' })
      .where(or(eq(sessions.status, 'working'), eq(sessions.status, 'waiting')))
      .run();
  }

  deleteSession(id: string): void {
    this.db.delete(sessions).where(eq(sessions.id, id)).run();
    this.nextSeq.delete(id);
  }

  /** Persiste un brouillon d'adaptateur : attribue `seq` (strictement croissant) et `ts`. */
  appendEvent(sessionId: string, draft: AgentEventDraft, now = Date.now()): AgentEvent {
    let seq = this.nextSeq.get(sessionId);
    if (seq === undefined) {
      const row = this.db
        .select({ m: max(events.seq) })
        .from(events)
        .where(eq(events.sessionId, sessionId))
        .get();
      seq = row?.m === null || row?.m === undefined ? 0 : row.m + 1;
    }
    const { type, ...payload } = draft;
    this.db
      .insert(events)
      .values({ sessionId, seq, type, payload: JSON.stringify(payload), createdAt: now })
      .run();
    this.nextSeq.set(sessionId, seq + 1);
    return { type, sessionId, seq, ts: now, ...payload } as AgentEvent;
  }

  /** Rejoue les événements d'une session dans l'ordre (`afterSeq` exclu). */
  replay(sessionId: string, afterSeq?: number): AgentEvent[] {
    const where =
      afterSeq === undefined
        ? eq(events.sessionId, sessionId)
        : and(eq(events.sessionId, sessionId), gt(events.seq, afterSeq));
    return this.db
      .select()
      .from(events)
      .where(where)
      .orderBy(asc(events.seq))
      .all()
      .map((r) =>
        AgentEventSchema.parse({
          type: r.type,
          sessionId: r.sessionId,
          seq: r.seq,
          ts: r.createdAt,
          ...JSON.parse(r.payload),
        }),
      );
  }
}
