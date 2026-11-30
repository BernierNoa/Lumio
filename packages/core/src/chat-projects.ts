import {
  CHAT_PROJECT_CAPACITY_TOKENS,
  ProtocolError,
  estimateTokens,
  type ChatProjectDocInfo,
  type ChatProjectInfo,
  type ChatProjectPatch,
} from '@lumio/protocol';
import { asc, desc, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { LumioDb } from './storage/db';
import { chatProjectDocs, chatProjects, sessions } from './storage/schema';

type ProjectRow = typeof chatProjects.$inferSelect;

export type ChatProjectChange =
  { type: 'updated'; project: ChatProjectInfo } | { type: 'removed'; chatProjectId: string };

const lineCount = (s: string) => (s ? s.split('\n').length : 0);

/** Échappe ce qui fermerait nos balises (le contenu reste lisible par le modèle). */
const escapeTag = (s: string) => s.replace(/<\/(document|instructions|project)>/gi, '<\\/$1>');
const escapeAttr = (s: string) => s.replace(/["<>&]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Projets du Chat (comme les « Projects » de claude.ai) : instructions et base de connaissances communes à un
 * groupe de conversations. Le contenu est rangé dans SQLite ; aucun fichier de l'utilisateur n'est lu ici.
 */
export class ChatProjectService {
  private readonly listeners = new Set<(change: ChatProjectChange) => void>();

  constructor(private readonly db: LumioDb) {}

  subscribe(listener: (change: ChatProjectChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(change: ChatProjectChange): void {
    for (const l of this.listeners) l(change);
  }

  private row(id: string): ProjectRow {
    const r = this.db.select().from(chatProjects).where(eq(chatProjects.id, id)).get();
    if (!r) throw new ProtocolError('unknown_chat_project', `Projet inconnu : ${id}`);
    return r;
  }

  private stats(id: string): { docCount: number; chars: number } {
    const r = this.db
      .select({
        n: sql<number>`count(*)`,
        chars: sql<number>`coalesce(sum(length(${chatProjectDocs.content})), 0)`,
      })
      .from(chatProjectDocs)
      .where(eq(chatProjectDocs.chatProjectId, id))
      .get();
    return { docCount: r?.n ?? 0, chars: r?.chars ?? 0 };
  }

  private info(r: ProjectRow): ChatProjectInfo {
    const { docCount, chars } = this.stats(r.id);
    return {
      ...r,
      docCount,
      knowledgeTokens: Math.ceil(chars / 4) + estimateTokens(r.instructions),
    };
  }

  private touch(id: string): ChatProjectInfo {
    this.db
      .update(chatProjects)
      .set({ updatedAt: Date.now() })
      .where(eq(chatProjects.id, id))
      .run();
    const project = this.info(this.row(id));
    this.notify({ type: 'updated', project });
    return project;
  }

  exists(id: string): boolean {
    return !!this.db
      .select({ id: chatProjects.id })
      .from(chatProjects)
      .where(eq(chatProjects.id, id))
      .get();
  }

  list(): ChatProjectInfo[] {
    return this.db
      .select()
      .from(chatProjects)
      .orderBy(desc(chatProjects.updatedAt))
      .all()
      .map((r) => this.info(r));
  }

  get(id: string): { project: ChatProjectInfo; docs: ChatProjectDocInfo[] } {
    const project = this.info(this.row(id));
    const docs = this.db
      .select()
      .from(chatProjectDocs)
      .where(eq(chatProjectDocs.chatProjectId, id))
      .orderBy(asc(chatProjectDocs.createdAt))
      .all()
      .map((d) => this.docInfo(d));
    return { project, docs };
  }

  create(name: string, description = ''): ChatProjectInfo {
    const now = Date.now();
    const row: ProjectRow = {
      id: randomUUID(),
      name: name.trim(),
      description: description.trim(),
      instructions: '',
      starred: false,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(chatProjects).values(row).run();
    const project = this.info(row);
    this.notify({ type: 'updated', project });
    return project;
  }

  update(id: string, patch: ChatProjectPatch): ChatProjectInfo {
    const current = this.row(id);
    const set: Partial<ProjectRow> = {};
    if (patch.name !== undefined) set.name = patch.name.trim();
    if (patch.description !== undefined) set.description = patch.description.trim();
    if (patch.instructions !== undefined) {
      const extra = estimateTokens(patch.instructions) - estimateTokens(current.instructions);
      this.ensureCapacity(id, extra);
      set.instructions = patch.instructions;
    }
    if (patch.starred !== undefined) set.starred = patch.starred;
    if (patch.archived !== undefined)
      set.archivedAt = patch.archived ? (current.archivedAt ?? Date.now()) : null;
    if (Object.keys(set).length)
      this.db.update(chatProjects).set(set).where(eq(chatProjects.id, id)).run();
    return this.touch(id);
  }

  /** Les conversations du projet sont supprimées par l'appelant (adaptateurs vivants à fermer) ; ici le projet. */
  remove(id: string): void {
    this.row(id);
    this.db.delete(chatProjects).where(eq(chatProjects.id, id)).run();
    this.notify({ type: 'removed', chatProjectId: id });
  }

  sessionIdsOf(id: string): string[] {
    return this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.chatProjectId, id))
      .all()
      .map((r) => r.id);
  }

  private ensureCapacity(id: string, extraTokens: number): void {
    if (extraTokens <= 0) return;
    const used = this.info(this.row(id)).knowledgeTokens;
    if (used + extraTokens > CHAT_PROJECT_CAPACITY_TOKENS)
      throw new ProtocolError(
        'capacity_exceeded',
        `Capacité du projet dépassée (${used + extraTokens} / ${CHAT_PROJECT_CAPACITY_TOKENS} tokens estimés)`,
      );
  }

  private docInfo(d: typeof chatProjectDocs.$inferSelect): ChatProjectDocInfo {
    return {
      id: d.id,
      chatProjectId: d.chatProjectId,
      name: d.name,
      chars: d.content.length,
      lines: lineCount(d.content),
      tokens: estimateTokens(d.content),
      createdAt: d.createdAt,
    };
  }

  addDoc(
    chatProjectId: string,
    name: string,
    content: string,
  ): { project: ChatProjectInfo; doc: ChatProjectDocInfo } {
    this.row(chatProjectId);
    this.ensureCapacity(chatProjectId, estimateTokens(content));
    const row = {
      id: randomUUID(),
      chatProjectId,
      name: name.trim(),
      content,
      createdAt: Date.now(),
    };
    this.db.insert(chatProjectDocs).values(row).run();
    return { project: this.touch(chatProjectId), doc: this.docInfo(row) };
  }

  private docRow(docId: string): typeof chatProjectDocs.$inferSelect {
    const d = this.db.select().from(chatProjectDocs).where(eq(chatProjectDocs.id, docId)).get();
    if (!d) throw new ProtocolError('unknown_chat_project', `Document inconnu : ${docId}`);
    return d;
  }

  getDoc(docId: string): { doc: ChatProjectDocInfo; content: string } {
    const d = this.docRow(docId);
    return { doc: this.docInfo(d), content: d.content };
  }

  removeDoc(docId: string): ChatProjectInfo {
    const d = this.docRow(docId);
    this.db.delete(chatProjectDocs).where(eq(chatProjectDocs.id, docId)).run();
    return this.touch(d.chatProjectId);
  }

  /**
   * Contexte injecté dans les conversations du projet (prompt système pour Claude, préfixe du premier message
   * pour les autres moteurs). `undefined` si le projet n'a ni instructions ni documents.
   */
  contextOf(chatProjectId: string | null): string | undefined {
    if (!chatProjectId) return undefined;
    const p = this.db.select().from(chatProjects).where(eq(chatProjects.id, chatProjectId)).get();
    if (!p) return undefined;
    const docs = this.db
      .select()
      .from(chatProjectDocs)
      .where(eq(chatProjectDocs.chatProjectId, chatProjectId))
      .orderBy(asc(chatProjectDocs.createdAt))
      .all();
    const instructions = p.instructions.trim();
    if (!instructions && docs.length === 0) return undefined;
    const parts = [
      `Cette conversation fait partie du projet « ${p.name} ». Suis les instructions du projet et appuie-toi sur ` +
        'les documents de sa base de connaissances quand ils sont utiles ; cite le document concerné.',
      `<project name="${escapeAttr(p.name)}">`,
    ];
    if (p.description) parts.push(`<description>${escapeTag(p.description)}</description>`);
    if (instructions) parts.push(`<instructions>\n${escapeTag(instructions)}\n</instructions>`);
    if (docs.length) {
      parts.push('<knowledge>');
      for (const d of docs)
        parts.push(`<document name="${escapeAttr(d.name)}">\n${escapeTag(d.content)}\n</document>`);
      parts.push('</knowledge>');
    }
    parts.push('</project>');
    return parts.join('\n');
  }
}
