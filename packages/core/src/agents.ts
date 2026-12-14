import {
  ProtocolError,
  cronMatches,
  nextCronRun,
  parseCron,
  type AgentDraft,
  type AgentEvent,
  type AgentInfo,
  type AgentPatch,
  type AgentRunTrigger,
  type Engine,
  type Provider,
  type SessionInfo,
} from '@lumio/protocol';
import { asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { silentLogger, type Logger } from './logger';
import type { SessionManager } from './session-manager';
import type { LumioDb } from './storage/db';
import { agents, projects } from './storage/schema';

type AgentRow = typeof agents.$inferSelect;

export type AgentChange =
  { type: 'updated'; agent: AgentInfo } | { type: 'removed'; agentId: string };

/** Délai maximal d'attente de la réponse d'un agent interrogé par un autre. */
const ASK_TIMEOUT_MS = 10 * 60_000;
/** Profondeur maximale d'une chaîne d'échanges (A → B → C…) : évite les boucles entre agents. */
const MAX_DEPTH = 3;

const escapeTag = (s: string) =>
  s.replace(/<\/(agent|instructions|mission|context|team)>/gi, '<\\/$1>');
const escapeAttr = (s: string) => s.replace(/["<>&]/g, (c) => `&#${c.charCodeAt(0)};`);
const fmtDate = (t: number) =>
  new Date(t).toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' });

export interface AgentServiceOptions {
  /** Moteur à utiliser pour un fournisseur (adaptateur réel, ou `fake` en test). */
  engineFor: (provider: Provider) => Engine;
  logger?: Logger;
  now?: () => number;
  /** Échec de planification cron (agent occupé, session indisponible…) : alimente les notifications. */
  onCronError?: (agent: AgentInfo, error: string) => void;
}

/**
 * Agents : chaque agent a sa conversation (session de chat dédiée, mode `auto` : outils MCP acceptés sans
 * demander), un contexte injecté au démarrage (rôle, instructions, mission, connaissances, équipe), une
 * planification cron facultative et peut écrire aux autres agents (MCP `lumio_agents`, voir agents-mcp.ts).
 */
export class AgentService {
  private readonly listeners = new Set<(change: AgentChange) => void>();
  private readonly logger: Logger;
  private readonly now: () => number;
  /** Dernière minute déclenchée par agent (évite un double déclenchement dans la même minute). */
  private readonly fired = new Map<string, number>();
  /** Profondeur d'échange en cours par session d'agent (chaîne de `ask`). */
  private readonly depth = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly db: LumioDb,
    private readonly manager: SessionManager,
    private readonly options: AgentServiceOptions,
  ) {
    this.logger = options.logger ?? silentLogger;
    this.now = options.now ?? Date.now;
  }

  subscribe(listener: (change: AgentChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(change: AgentChange): void {
    for (const l of this.listeners) l(change);
  }

  // ---------- lecture ----------

  private row(id: string): AgentRow {
    const r = this.db.select().from(agents).where(eq(agents.id, id)).get();
    if (!r) throw new ProtocolError('unknown_agent', `Agent inconnu : ${id}`);
    return r;
  }

  private info(r: AgentRow): AgentInfo {
    const nextRunAt =
      r.scheduleEnabled && r.schedule ? nextCronRun(r.schedule, new Date(this.now())) : null;
    return { ...r, nextRunAt };
  }

  list(): AgentInfo[] {
    return this.db
      .select()
      .from(agents)
      .orderBy(asc(agents.name))
      .all()
      .map((r) => this.info(r));
  }

  get(id: string): AgentInfo {
    return this.info(this.row(id));
  }

  byName(name: string): AgentInfo | undefined {
    const n = name.trim().toLowerCase();
    return this.list().find((a) => a.name.toLowerCase() === n);
  }

  /** Agent propriétaire d'une session (conversation d'agent), sinon undefined. */
  ofSession(sessionId: string): AgentInfo | undefined {
    const r = this.db.select().from(agents).where(eq(agents.sessionId, sessionId)).get();
    return r ? this.info(r) : undefined;
  }

  // ---------- écriture ----------

  /** Un agent « code » doit pointer un projet existant (le chemin, lui, est revalidé à la création de la session). */
  private ensureProject(projectId: string | null | undefined): void {
    if (!projectId) return;
    const p = this.db.select().from(projects).where(eq(projects.id, projectId)).get();
    if (!p) throw new ProtocolError('unknown_project', `Projet inconnu : ${projectId}`);
  }

  private ensureUniqueName(name: string, exceptId?: string): void {
    const other = this.byName(name);
    if (other && other.id !== exceptId)
      throw new ProtocolError('invalid_message', `Un agent s'appelle déjà « ${other.name} »`);
  }

  create(
    draft: Omit<AgentDraft, 'memoryMode'> & { memoryMode?: AgentInfo['memoryMode'] },
  ): AgentInfo {
    this.ensureUniqueName(draft.name);
    this.ensureProject(draft.projectId);
    const now = this.now();
    const row: AgentRow = {
      id: randomUUID(),
      ...draft,
      memoryMode: draft.memoryMode ?? 'none',
      freshSessionOnCron: draft.freshSessionOnCron ?? false,
      name: draft.name.trim(),
      role: draft.role.trim(),
      sessionId: null,
      lastRunAt: null,
      lastRunTrigger: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(agents).values(row).run();
    const agent = this.info(row);
    this.notify({ type: 'updated', agent });
    return agent;
  }

  private touch(id: string, set: Partial<AgentRow> = {}): AgentInfo {
    this.db
      .update(agents)
      .set({ ...set, updatedAt: this.now() })
      .where(eq(agents.id, id))
      .run();
    const agent = this.get(id);
    this.notify({ type: 'updated', agent });
    return agent;
  }

  async update(id: string, patch: AgentPatch): Promise<AgentInfo> {
    const current = this.row(id);
    if (patch.name !== undefined) this.ensureUniqueName(patch.name, id);
    this.ensureProject(patch.projectId);
    const set: Partial<AgentRow> = { ...patch };
    if (patch.name !== undefined) set.name = patch.name.trim();
    if (patch.role !== undefined) set.role = patch.role.trim();
    const agent = this.touch(id, set);
    const sid = current.sessionId;
    if (sid && this.manager.list().some((s) => s.id === sid)) {
      // Moteur ou modèle changés : appliqués à la conversation (un changement de fournisseur repart de zéro).
      // Un changement de projet (ou le passage agent classique ↔ agent code) change la nature de la conversation.
      const projectChanged = patch.projectId !== undefined && patch.projectId !== current.projectId;
      if (projectChanged || (patch.provider !== undefined && patch.provider !== current.provider)) {
        await this.manager.delete(sid);
        return this.touch(id, { sessionId: null });
      }
      if (patch.model !== undefined && patch.model)
        await this.manager.setModel(sid, patch.model).catch(() => undefined);
      if (patch.effort !== undefined) await this.manager.setEffort(sid, patch.effort);
      if (patch.name !== undefined) this.manager.rename(sid, `Agent · ${agent.name}`);
      // Nouveau contexte (instructions, mission…) au prochain message.
      await this.manager.refreshContext(sid);
    }
    // Les autres agents voient l'équipe dans leur contexte : nom et rôle changés → à rafraîchir.
    if (patch.name !== undefined || patch.role !== undefined || patch.talk !== undefined)
      await this.refreshOthers(id);
    return agent;
  }

  async remove(id: string): Promise<void> {
    const r = this.row(id);
    if (r.sessionId && this.manager.list().some((s) => s.id === r.sessionId))
      await this.manager.delete(r.sessionId);
    this.db.delete(agents).where(eq(agents.id, id)).run();
    this.fired.delete(id);
    this.notify({ type: 'removed', agentId: id });
    await this.refreshOthers(id);
  }

  private async refreshOthers(exceptId: string): Promise<void> {
    for (const a of this.list())
      if (a.id !== exceptId && a.sessionId) await this.manager.refreshContext(a.sessionId);
  }

  // ---------- conversation ----------

  /** Conversation de l'agent, créée au besoin (chat isolé, mode auto). */
  ensureSession(id: string): { agent: AgentInfo; session: SessionInfo } {
    const r = this.row(id);
    const existing = r.sessionId
      ? this.manager.list().find((s) => s.id === r.sessionId)
      : undefined;
    if (existing) return { agent: this.info(r), session: existing };
    const session = this.manager.create({
      // Agent code : vraie conversation de code dans le projet (le cwd est résolu par le core), sinon chat isolé.
      kind: r.projectId ? 'code' : 'chat',
      ...(r.projectId ? { projectId: r.projectId } : {}),
      provider: r.provider,
      engine: this.options.engineFor(r.provider),
      title: `Agent · ${r.name}`,
      model: r.model ?? undefined,
      effort: r.effort ?? undefined,
      permissionMode: 'auto',
    });
    const agent = this.touch(id, { sessionId: session.id });
    return { agent, session };
  }

  /** Contexte injecté dans la conversation d'un agent (prompt système pour Claude, 1er message sinon). */
  contextOf(sessionId: string): string | undefined {
    const a = this.ofSession(sessionId);
    if (!a) return undefined;
    const parts = [
      `Tu es « ${a.name} », un agent autonome de Lumio.${a.projectId ? ' Tu travailles dans le dossier du projet (ton répertoire courant) : tu peux lire, chercher, modifier le code et lancer des commandes.' : ''} Tu as ta propre mémoire de conversation, tu peux ` +
        "agir sans que l'utilisateur te le demande (exécutions planifiées) et tu rends compte de ce que tu as fait, " +
        'brièvement et en français.',
      `<agent name="${escapeAttr(a.name)}">`,
    ];
    if (a.role) parts.push(`<role>${escapeTag(a.role)}</role>`);
    if (a.instructions.trim())
      parts.push(`<instructions>\n${escapeTag(a.instructions.trim())}\n</instructions>`);
    if (a.mission.trim()) parts.push(`<mission>\n${escapeTag(a.mission.trim())}\n</mission>`);
    if (a.context.trim()) parts.push(`<context>\n${escapeTag(a.context.trim())}\n</context>`);
    parts.push('</agent>');
    if (a.talk) {
      const team = this.list().filter((o) => o.id !== a.id && o.talk);
      if (team.length) {
        parts.push(
          "Autres agents joignables avec l'outil `ask_agent` du serveur `lumio_agents` (ils répondent dans leur " +
            'propre conversation ; ne leur écris que si leur aide est utile à ta mission) :',
          '<team>',
          ...team.map((o) => `- ${escapeTag(o.name)}${o.role ? ` : ${escapeTag(o.role)}` : ''}`),
          '</team>',
        );
      }
    }
    return parts.join('\n');
  }

  /** L'agent de cette session a-t-il accès aux MCP globaux et à la mémoire ? (undefined : pas une session d'agent) */
  mcpOf(sessionId: string): { id: string; mcp: boolean; talk: boolean; memoryMode: AgentInfo['memoryMode'] } | undefined {
    const a = this.ofSession(sessionId);
    return a ? { id: a.id, mcp: a.mcp, talk: a.talk, memoryMode: a.memoryMode } : undefined;
  }

  /** Envoie un message dans la conversation de l'agent (démarrée au besoin). */
  private async deliver(id: string, text: string): Promise<SessionInfo> {
    const { session } = this.ensureSession(id);
    const current = this.manager.list().find((s) => s.id === session.id) ?? session;
    if (current.status === 'working' || current.status === 'waiting')
      throw new ProtocolError('session_busy', `« ${this.row(id).name} » est déjà occupé`);
    await this.manager.prepareMcp(session.id);
    this.manager.send(session.id, text);
    return session;
  }

  /** Exécute la mission (bouton « Lancer » ou échéance cron). */
  async run(
    id: string,
    trigger: AgentRunTrigger,
    note?: string,
  ): Promise<{ agent: AgentInfo; session: SessionInfo }> {
    const r = this.row(id);
    const now = this.now();
    // Mode économique cron : repart d'un contexte moteur neuf en ne gardant que le dernier compte rendu (~300 tok.).
    if (trigger === 'schedule' && r.freshSessionOnCron && r.sessionId) {
      const existing = this.manager.list().find((s) => s.id === r.sessionId);
      if (existing && existing.status !== 'working' && existing.status !== 'waiting') {
        const { events } = this.manager.get(existing.id);
        let lastReport = '';
        let lastTokens: number | undefined;
        for (let i = events.length - 1; i >= 0; i--) {
          const e = events[i]!;
          if (!lastReport && e.type === 'message.completed' && e.text.trim()) {
            lastReport = e.text.trim().slice(0, 1200);
          }
          if (lastTokens === undefined && e.type === 'turn.completed' && e.contextTokens) {
            lastTokens = e.contextTokens;
          }
          if (lastReport && lastTokens !== undefined) break;
        }
        if (lastReport) {
          await this.manager.resetWithSummary(
            existing.id,
            `Dernier compte rendu précédent :\n${lastReport}`,
            { trigger: 'auto', ...(lastTokens ? { preTokens: lastTokens } : {}) },
          );
        }
      }
    }
    const head =
      trigger === 'schedule'
        ? `[Exécution planifiée — ${fmtDate(now)}]`
        : `[Exécution demandée — ${fmtDate(now)}]`;
    const body = r.mission.trim()
      ? 'Accomplis ta mission maintenant, avec les outils dont tu disposes, puis fais un compte rendu court.'
      : "Tu n'as pas encore de mission définie : fais le point sur ce que tu peux faire.";
    const text = [head, body, note?.trim() ? `Consigne supplémentaire : ${note.trim()}` : '']
      .filter(Boolean)
      .join('\n');
    const session = await this.deliver(id, text);
    const agent = this.touch(id, { lastRunAt: now, lastRunTrigger: trigger });
    return { agent, session };
  }

  /**
   * Un agent (ou l'utilisateur via un autre agent) écrit à un autre agent et attend sa réponse : le message
   * apparaît dans la conversation du destinataire, la réponse (dernier message de son tour) est renvoyée.
   */
  async ask(fromSessionId: string | null, targetName: string, message: string): Promise<string> {
    const from = fromSessionId ? this.ofSession(fromSessionId) : undefined;
    const target = this.byName(targetName);
    if (!target) {
      const names = this.list()
        .filter((a) => a.talk && a.id !== from?.id)
        .map((a) => a.name);
      throw new ProtocolError(
        'unknown_agent',
        `Agent inconnu : « ${targetName} ». Agents disponibles : ${names.join(', ') || 'aucun'}`,
      );
    }
    if (from && target.id === from.id)
      throw new ProtocolError('invalid_message', 'Un agent ne peut pas s’écrire à lui-même');
    if (!target.talk)
      throw new ProtocolError(
        'invalid_message',
        `« ${target.name} » n’accepte pas les messages d’agents`,
      );
    const depth = (fromSessionId ? (this.depth.get(fromSessionId) ?? 0) : 0) + 1;
    if (depth > MAX_DEPTH)
      throw new ProtocolError('invalid_message', 'Chaîne d’échanges trop longue entre agents');

    const { session } = this.ensureSession(target.id);
    const texts: string[] = [];
    let unsubscribe = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => {
        unsubscribe();
        reject(new ProtocolError('internal_error', `« ${target.name} » n’a pas répondu à temps`));
      }, ASK_TIMEOUT_MS);
      unsubscribe = this.manager.subscribe((e: AgentEvent) => {
        if (e.sessionId !== session.id) return;
        if (e.type === 'message.completed') texts.push(e.text);
        else if (e.type === 'turn.completed' || e.type === 'error') {
          clearTimeout(timer);
          unsubscribe();
          if (e.type === 'error' && texts.length === 0) reject(new Error(e.message));
          else resolve(texts.at(-1) ?? '(pas de réponse)');
        }
      });
    });
    const head = from ? `[Message de l’agent « ${from.name} »]` : '[Message transmis]';
    this.depth.set(session.id, depth);
    try {
      await this.deliver(
        target.id,
        `${head}\n${message}\n\nRéponds-lui directement et brièvement.`,
      );
    } catch (e) {
      // Sans ça, le minuteur rejetterait plus tard `done` que personne n'attend : rejet non géré, cœur arrêté.
      clearTimeout(timer);
      unsubscribe();
      done.catch(() => undefined);
      this.depth.delete(session.id);
      throw e;
    }
    this.touch(target.id, { lastRunAt: this.now(), lastRunTrigger: 'agent' });
    try {
      return await done;
    } finally {
      this.depth.delete(session.id);
    }
  }

  // ---------- planification ----------

  /** Une vérification par minute : lance les agents dont l'échéance cron tombe maintenant. */
  async tick(at: Date = new Date(this.now())): Promise<string[]> {
    const minute = Math.floor(at.getTime() / 60_000);
    const launched: string[] = [];
    for (const a of this.list()) {
      if (!a.scheduleEnabled || !a.schedule) continue;
      const fields = parseCron(a.schedule);
      if (!fields || !cronMatches(fields, at) || this.fired.get(a.id) === minute) continue;
      this.fired.set(a.id, minute);
      try {
        await this.run(a.id, 'schedule');
        launched.push(a.id);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        this.logger.warn('exécution planifiée ignorée', {
          agent: a.name,
          error: message,
        });
        this.options.onCronError?.(a, message);
      }
    }
    return launched;
  }

  startScheduler(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 20_000);
    this.timer.unref?.();
  }

  stopScheduler(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
