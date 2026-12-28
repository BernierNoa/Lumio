import type {
  AgentEvent,
  AgentEventDraft,
  CheckpointInfo,
  KanbanTaskInfo,
  OrchestratorRunInfo,
  OrchestratorSessionState,
  OrchestratorTaskInfo,
  SessionInfo,
  SessionStatus,
} from '@lumio/protocol';
import { OrchestratorRunInfo as OrchestratorRunSchema, OrchestratorTaskInfo as OrchestratorTaskSchema } from '@lumio/protocol';
import type Database from 'better-sqlite3';
import { and, asc, desc, eq, gt, isNotNull, isNull, max, or } from 'drizzle-orm';
import type { LumioDb } from './db';
import {
  checkpoints,
  events,
  kanbanTasks,
  mcpBindings,
  mcpServers,
  orchestratorStates,
  projects,
  sessions,
  settings,
} from './schema';

type SessionRow = typeof sessions.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type ProjectInsert = typeof projects.$inferInsert;
export type KanbanTaskRow = typeof kanbanTasks.$inferSelect;
export type McpRow = typeof mcpServers.$inferSelect;
export type McpBindingRow = typeof mcpBindings.$inferSelect;

function toInfo(r: SessionRow): SessionInfo {
  const { compactedSummary, lastMemorySeq, ...info } = r;
  void compactedSummary;
  void lastMemorySeq;
  return info;
}

/** Accès aux sessions et au journal d'événements. Aucun secret ne transite par ici. */
export class Repo {
  /** Prochain `seq` par session (cache : le cœur est le seul écrivain). */
  private nextSeq = new Map<string, number>();
  /** Compteur monotone incrémenté à chaque écriture dans `settings` (invalidation du cache). */
  settingsVersion = 0;
  private readonly raw: Database.Database | undefined;
  private stmtReplayAll: Database.Statement | undefined;
  private stmtReplayAfter: Database.Statement | undefined;
  private stmtMaxSeq: Database.Statement | undefined;
  private stmtInsertEvent: Database.Statement | undefined;

  constructor(private readonly db: LumioDb) {
    this.raw = (db as unknown as { $client?: Database.Database }).$client;
  }

  private replayRows(
    sessionId: string,
    afterSeq?: number,
  ): Array<{ seq: number; type: string; payload: string; created_at: number }> {
    if (this.raw) {
      if (afterSeq === undefined) {
        this.stmtReplayAll ??= this.raw.prepare(
          'SELECT seq, type, payload, created_at FROM events WHERE session_id = ? ORDER BY seq ASC',
        );
        return this.stmtReplayAll.all(sessionId) as Array<{
          seq: number;
          type: string;
          payload: string;
          created_at: number;
        }>;
      }
      this.stmtReplayAfter ??= this.raw.prepare(
        'SELECT seq, type, payload, created_at FROM events WHERE session_id = ? AND seq > ? ORDER BY seq ASC',
      );
      return this.stmtReplayAfter.all(sessionId, afterSeq) as Array<{
        seq: number;
        type: string;
        payload: string;
        created_at: number;
      }>;
    }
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
      .map((r) => ({ seq: r.seq, type: r.type, payload: r.payload, created_at: r.createdAt }));
  }

  insertSession(s: SessionInfo, compactedSummary: string | null = null): void {
    this.db
      .insert(sessions)
      .values({
        ...s,
        toolsEnabled: s.toolsEnabled ?? null,
        browserEnabled: s.browserEnabled ?? null,
        memoryEnabled: s.memoryEnabled ?? null,
        orchestratorEnabled: s.orchestratorEnabled ?? null,
        worktreePath: s.worktreePath ?? null,
        worktreeBranch: s.worktreeBranch ?? null,
        worktreeBaseBranch: s.worktreeBaseBranch ?? null,
        worktreeMergedAt: s.worktreeMergedAt ?? null,
        compactedSummary,
      })
      .run();
  }

  getCompactedSummary(id: string): string | null {
    const r = this.db
      .select({ compactedSummary: sessions.compactedSummary })
      .from(sessions)
      .where(eq(sessions.id, id))
      .get();
    return r?.compactedSummary ?? null;
  }

  setCompactedSummary(id: string, summary: string | null): void {
    this.db
      .update(sessions)
      .set({ compactedSummary: summary, updatedAt: Date.now() })
      .where(eq(sessions.id, id))
      .run();
  }

  getLastMemorySeq(id: string): number {
    const r = this.db
      .select({ lastMemorySeq: sessions.lastMemorySeq })
      .from(sessions)
      .where(eq(sessions.id, id))
      .get();
    return r?.lastMemorySeq ?? 0;
  }

  setLastMemorySeq(id: string, seq: number): void {
    this.db
      .update(sessions)
      .set({ lastMemorySeq: seq })
      .where(eq(sessions.id, id))
      .run();
  }

  getSession(id: string): SessionInfo | undefined {
    const r = this.db.select().from(sessions).where(eq(sessions.id, id)).get();
    return r ? toInfo(r) : undefined;
  }

  listSessions(): SessionInfo[] {
    return this.db.select().from(sessions).orderBy(desc(sessions.updatedAt)).all().map(toInfo);
  }

  /** Sessions de code d'un projet ayant un worktree actif (non encore fusionné/supprimé). */
  listActiveWorktreeSessions(projectId: string): SessionInfo[] {
    return this.db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.projectId, projectId),
          isNotNull(sessions.worktreePath),
          isNotNull(sessions.worktreeBranch),
          isNull(sessions.worktreeMergedAt),
        ),
      )
      .orderBy(asc(sessions.createdAt))
      .all()
      .map(toInfo);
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

  // ---------- réglages globaux (clé → JSON) ----------

  listSettings(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const r of this.db.select().from(settings).all()) {
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {
        /* valeur illisible : ignorée, le défaut s'applique */
      }
    }
    return out;
  }

  setSetting(key: string, value: unknown): void {
    const json = JSON.stringify(value);
    this.db
      .insert(settings)
      .values({ key, value: json })
      .onConflictDoUpdate({ target: settings.key, set: { value: json } })
      .run();
    this.settingsVersion++;
  }

  // ---------- serveurs MCP (aucune valeur secrète : seulement des noms de clés) ----------

  listMcp(): McpRow[] {
    return this.db.select().from(mcpServers).orderBy(asc(mcpServers.createdAt)).all();
  }

  getMcp(id: string): McpRow | undefined {
    return this.db.select().from(mcpServers).where(eq(mcpServers.id, id)).get();
  }

  insertMcp(row: McpRow): void {
    this.db.insert(mcpServers).values(row).run();
  }

  updateMcp(id: string, patch: Partial<Omit<McpRow, 'id'>>): void {
    this.db.update(mcpServers).set(patch).where(eq(mcpServers.id, id)).run();
  }

  /** Les liaisons partent avec le serveur (clé étrangère en cascade). */
  deleteMcp(id: string): void {
    this.db.delete(mcpServers).where(eq(mcpServers.id, id)).run();
  }

  listMcpBindings(): McpBindingRow[] {
    return this.db.select().from(mcpBindings).all();
  }

  /** `enabled: null` retire la liaison. Une seule liaison par (serveur, projet) ou (serveur, session). */
  setMcpBinding(
    serverId: string,
    target: { projectId: string } | { sessionId: string },
    enabled: boolean | null,
  ): void {
    const where =
      'projectId' in target
        ? and(eq(mcpBindings.mcpServerId, serverId), eq(mcpBindings.projectId, target.projectId))
        : and(eq(mcpBindings.mcpServerId, serverId), eq(mcpBindings.sessionId, target.sessionId));
    this.db.delete(mcpBindings).where(where).run();
    if (enabled === null) return;
    this.db
      .insert(mcpBindings)
      .values({
        mcpServerId: serverId,
        projectId: 'projectId' in target ? target.projectId : null,
        sessionId: 'sessionId' in target ? target.sessionId : null,
        enabled,
      })
      .run();
  }

  // ---------- projets ----------

  insertProject(p: ProjectInsert): void {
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
      seq = this.getLastEventSeq(sessionId) + 1;
    }
    const { type, ...payload } = draft;
    const json = JSON.stringify(payload);
    if (this.raw) {
      this.stmtInsertEvent ??= this.raw.prepare(
        'INSERT INTO events (session_id, seq, type, payload, created_at) VALUES (?, ?, ?, ?, ?)',
      );
      this.stmtInsertEvent.run(sessionId, seq, type, json, now);
    } else {
      this.db.insert(events).values({ sessionId, seq, type, payload: json, createdAt: now }).run();
    }
    this.nextSeq.set(sessionId, seq + 1);
    return { type, sessionId, seq, ts: now, ...payload } as AgentEvent;
  }

  /** Rejoue les événements d'une session dans l'ordre (`afterSeq` exclu). */
  replay(sessionId: string, afterSeq?: number): AgentEvent[] {
    const rows = this.replayRows(sessionId, afterSeq);
    const out: AgentEvent[] = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      const body = JSON.parse(r.payload) as Record<string, unknown>;
      out[i] = {
        ...body,
        type: r.type,
        sessionId,
        seq: r.seq,
        ts: r.created_at,
      } as AgentEvent;
    }
    return out;
  }

  /**
   * Sérialise directement le tableau JSON des événements d'une session sans `JSON.parse` / `JSON.stringify`
   * des gros payloads (ex. `tool.result` de plusieurs Mo) : identique au fil près à `JSON.stringify(replay())`.
   */
  replayEventsJson(sessionId: string, afterSeq?: number): string {
    const rows = this.replayRows(sessionId, afterSeq);
    if (rows.length === 0) return '[]';
    const sidJson = JSON.stringify(sessionId);
    const parts: string[] = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      const p = r.payload;
      if (p.length >= 2 && p.charCodeAt(0) === 123 && p.charCodeAt(p.length - 1) === 125) {
        const prefix = `{"type":${JSON.stringify(r.type)},"sessionId":${sidJson},"seq":${r.seq},"ts":${r.created_at}`;
        parts[i] = p.length === 2 ? `${prefix}}` : `${prefix},${p.slice(1)}`;
      } else {
        parts[i] = JSON.stringify({
          ...(JSON.parse(p) as Record<string, unknown>),
          type: r.type,
          sessionId,
          seq: r.seq,
          ts: r.created_at,
        });
      }
    }
    return `[${parts.join(',')}]`;
  }

  /** Dernier numéro de séquence enregistré pour une session (-1 si aucun événement). */
  getLastEventSeq(sessionId: string): number {
    if (this.raw) {
      this.stmtMaxSeq ??= this.raw.prepare(
        'SELECT MAX(seq) AS m FROM events WHERE session_id = ?',
      );
      const row = this.stmtMaxSeq.get(sessionId) as { m: number | null } | undefined;
      return row?.m ?? -1;
    }
    const row = this.db
      .select({ m: max(events.seq) })
      .from(events)
      .where(eq(events.sessionId, sessionId))
      .get();
    return row?.m ?? -1;
  }

  /** Supprime les événements et checkpoints postérieurs à `maxSeq` (inclus? non, strictement > maxSeq). */
  truncateEventsAfter(sessionId: string, maxSeq: number): void {
    this.db
      .delete(events)
      .where(and(eq(events.sessionId, sessionId), gt(events.seq, maxSeq)))
      .run();
    this.db
      .delete(checkpoints)
      .where(and(eq(checkpoints.sessionId, sessionId), gt(checkpoints.eventSeq, maxSeq)))
      .run();
    this.nextSeq.set(sessionId, maxSeq + 1);
  }

  insertCheckpoint(cp: CheckpointInfo): void {
    this.db.insert(checkpoints).values(cp).run();
  }

  listCheckpoints(sessionId: string): CheckpointInfo[] {
    return this.db
      .select()
      .from(checkpoints)
      .where(eq(checkpoints.sessionId, sessionId))
      .orderBy(asc(checkpoints.eventSeq))
      .all();
  }

  getCheckpoint(id: string): CheckpointInfo | undefined {
    return this.db.select().from(checkpoints).where(eq(checkpoints.id, id)).get();
  }

  // ---------- Kanban ----------

  listKanbanTasks(projectId: string): KanbanTaskInfo[] {
    return this.db
      .select()
      .from(kanbanTasks)
      .where(eq(kanbanTasks.projectId, projectId))
      .orderBy(asc(kanbanTasks.position), asc(kanbanTasks.createdAt))
      .all();
  }

  getKanbanTask(id: string): KanbanTaskInfo | undefined {
    return this.db.select().from(kanbanTasks).where(eq(kanbanTasks.id, id)).get();
  }

  getKanbanTaskBySession(sessionId: string): KanbanTaskInfo | undefined {
    return this.db.select().from(kanbanTasks).where(eq(kanbanTasks.sessionId, sessionId)).get();
  }

  getKanbanTaskByExternalRef(projectId: string, externalRef: string): KanbanTaskInfo | undefined {
    return this.db
      .select()
      .from(kanbanTasks)
      .where(
        and(eq(kanbanTasks.projectId, projectId), eq(kanbanTasks.externalRef, externalRef)),
      )
      .get();
  }

  insertKanbanTask(task: KanbanTaskInfo): void {
    this.db.insert(kanbanTasks).values(task).run();
  }

  updateKanbanTask(id: string, patch: Partial<Omit<KanbanTaskInfo, 'id' | 'projectId'>>): void {
    this.db
      .update(kanbanTasks)
      .set({ ...patch, updatedAt: patch.updatedAt ?? Date.now() })
      .where(eq(kanbanTasks.id, id))
      .run();
  }

  deleteKanbanTask(id: string): void {
    this.db.delete(kanbanTasks).where(eq(kanbanTasks.id, id)).run();
  }

  // ---------- Orchestrateur ----------

  getOrchestratorState(sessionId: string): OrchestratorSessionState {
    const row = this.db
      .select()
      .from(orchestratorStates)
      .where(eq(orchestratorStates.sessionId, sessionId))
      .get();
    if (!row) return { sessionId, tasks: [], runs: [] };
    let tasks: OrchestratorTaskInfo[] = [];
    let runs: OrchestratorRunInfo[] = [];
    try {
      const parsed = JSON.parse(row.tasksJson) as unknown;
      if (Array.isArray(parsed)) {
        tasks = parsed
          .map((t) => OrchestratorTaskSchema.safeParse(t))
          .filter((r): r is { success: true; data: OrchestratorTaskInfo } => r.success)
          .map((r) => r.data);
      }
    } catch {
      tasks = [];
    }
    try {
      const parsed = JSON.parse(row.runsJson) as unknown;
      if (Array.isArray(parsed)) {
        runs = parsed
          .map((item) => OrchestratorRunSchema.safeParse(item))
          .filter((r): r is { success: true; data: OrchestratorRunInfo } => r.success)
          .map((r) => r.data);
      }
    } catch {
      runs = [];
    }
    return { sessionId, tasks, runs };
  }

  saveOrchestratorState(state: OrchestratorSessionState): void {
    const now = Date.now();
    const tasksJson = JSON.stringify(state.tasks);
    const runsJson = JSON.stringify(state.runs);
    this.db
      .insert(orchestratorStates)
      .values({
        sessionId: state.sessionId,
        tasksJson,
        runsJson,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: orchestratorStates.sessionId,
        set: { tasksJson, runsJson, updatedAt: now },
      })
      .run();
  }

  clearOrchestratorState(sessionId: string): void {
    this.db.delete(orchestratorStates).where(eq(orchestratorStates.sessionId, sessionId)).run();
  }
}
