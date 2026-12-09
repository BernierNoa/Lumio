import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { SessionInfo } from '@lumio/protocol';

export type MemoryScope = 'global' | 'project';

export interface MemoryItem {
  id: string;
  scope: MemoryScope;
  scopeId: string;
  content: string;
  pinned: boolean;
  uses: number;
  createdAt: number;
  updatedAt: number;
}

/** Taille max d'un fait (court = peu de tokens). */
export const MEMORY_ITEM_MAX_CHARS = 280;
/** Budget du bloc injecté au démarrage d'une session (≈ 400 tokens). */
export const MEMORY_CONTEXT_MAX_CHARS = 1_500;
/** Nombre max de faits par portée ; les plus anciens non épinglés sont évincés. */
export const MEMORY_MAX_PER_SCOPE = 200;

interface Row {
  id: string;
  scope: MemoryScope;
  scope_id: string;
  content: string;
  pinned: number;
  uses: number;
  created_at: number;
  updated_at: number;
}

const toItem = (r: Row): MemoryItem => ({
  id: r.id,
  scope: r.scope,
  scopeId: r.scope_id,
  content: r.content,
  pinned: r.pinned === 1,
  uses: r.uses,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Clé de portée « projet » d'une session : projet de code, sinon projet du Chat. */
export function projectScopeId(s: Pick<SessionInfo, 'projectId' | 'chatProjectId'>): string {
  return s.projectId ? `code:${s.projectId}` : s.chatProjectId ? `chat:${s.chatProjectId}` : '';
}

/**
 * Mémoire persistante, sans appel modèle (0 token de génération) : l'IA écrit via le MCP `lumio_memory`,
 * le cœur n'injecte qu'un petit bloc classé (épinglés, puis fréquence d'usage et récence).
 */
export class MemoryService {
  constructor(private readonly raw: Database.Database) {}

  /** Ajoute un fait (ou rafraîchit un doublon). */
  remember(
    content: string,
    opts: { scope?: MemoryScope; scopeId?: string; pinned?: boolean; sessionId?: string } = {},
  ): MemoryItem {
    const text = content.replace(/\s+/g, ' ').trim().slice(0, MEMORY_ITEM_MAX_CHARS);
    if (!text) throw new Error('Fait vide');
    const scope = opts.scope ?? 'global';
    const scopeId = scope === 'global' ? '' : (opts.scopeId ?? '');
    if (scope === 'project' && !scopeId) throw new Error('Aucun projet pour cette session');
    const norm = normalize(text);
    const now = Date.now();
    const existing = this.raw
      .prepare('SELECT * FROM memories WHERE scope = ? AND scope_id = ? AND norm = ?')
      .get(scope, scopeId, norm) as Row | undefined;
    if (existing) {
      this.raw
        .prepare('UPDATE memories SET updated_at = ?, pinned = ? WHERE id = ?')
        .run(now, opts.pinned ? 1 : existing.pinned, existing.id);
      return toItem({ ...existing, updated_at: now, pinned: opts.pinned ? 1 : existing.pinned });
    }
    const id = randomUUID();
    this.raw
      .prepare(
        'INSERT INTO memories (id, scope, scope_id, content, norm, pinned, uses, source_session, created_at, updated_at) VALUES (?,?,?,?,?,?,0,?,?,?)',
      )
      .run(id, scope, scopeId, text, norm, opts.pinned ? 1 : 0, opts.sessionId ?? null, now, now);
    this.evict(scope, scopeId);
    return toItem(this.raw.prepare('SELECT * FROM memories WHERE id = ?').get(id) as Row);
  }

  private evict(scope: MemoryScope, scopeId: string): void {
    this.raw
      .prepare(
        `DELETE FROM memories WHERE id IN (
           SELECT id FROM memories WHERE scope = ? AND scope_id = ? AND pinned = 0
           ORDER BY updated_at DESC LIMIT -1 OFFSET ?)`,
      )
      .run(scope, scopeId, MEMORY_MAX_PER_SCOPE);
  }

  /** Supprime par identifiant ou, à défaut, tous les faits contenant le texte donné (portées visibles). */
  forget(query: string, scopeId = ''): number {
    const q = query.trim();
    if (!q) return 0;
    const byId = this.raw.prepare('DELETE FROM memories WHERE id = ?').run(q);
    if (byId.changes) return byId.changes;
    return this.raw
      .prepare(
        `DELETE FROM memories WHERE norm LIKE ? ESCAPE '\\' AND (scope = 'global' OR scope_id = ?)`,
      )
      .run(`%${normalize(q).replace(/[\\%_]/g, '\\$&')}%`, scopeId).changes;
  }

  /** Toutes les portées (page Mémoire, export). */
  listAll(): MemoryItem[] {
    return (
      this.raw
        .prepare('SELECT * FROM memories ORDER BY pinned DESC, updated_at DESC')
        .all() as Row[]
    ).map(toItem);
  }

  clear(): number {
    return this.raw.prepare('DELETE FROM memories').run().changes;
  }

  /** Importe des faits (doublons fusionnés) ; retourne le nombre de faits traités. */
  importMany(
    items: Array<{ content: string; scope: MemoryScope; scopeId: string; pinned: boolean }>,
  ): number {
    let n = 0;
    this.raw.transaction(() => {
      for (const i of items) {
        this.remember(i.content, { scope: i.scope, scopeId: i.scopeId, pinned: i.pinned });
        n++;
      }
    })();
    return n;
  }

  setPinned(id: string, pinned: boolean): void {
    this.raw.prepare('UPDATE memories SET pinned = ? WHERE id = ?').run(pinned ? 1 : 0, id);
  }

  list(scopeId = ''): MemoryItem[] {
    return (
      this.raw
        .prepare(
          `SELECT * FROM memories WHERE scope = 'global' OR scope_id = ? ORDER BY pinned DESC, updated_at DESC`,
        )
        .all(scopeId) as Row[]
    ).map(toItem);
  }

  /** Recherche plein texte (FTS5) dans les portées visibles ; incrémente l'usage des faits retrouvés. */
  search(query: string, scopeId = '', limit = 8): MemoryItem[] {
    const terms = query.match(/[\p{L}\p{N}]+/gu)?.slice(0, 12);
    if (!terms?.length) return [];
    const match = terms.map((t) => `"${t}"*`).join(' OR ');
    const rows = this.raw
      .prepare(
        `SELECT m.* FROM memory_fts f JOIN memories m ON m.rowid = f.rowid
         WHERE memory_fts MATCH ? AND (m.scope = 'global' OR m.scope_id = ?)
         ORDER BY bm25(memory_fts) LIMIT ?`,
      )
      .all(match, scopeId, limit) as Row[];
    const bump = this.raw.prepare('UPDATE memories SET uses = uses + 1 WHERE id = ?');
    for (const r of rows) bump.run(r.id);
    return rows.map(toItem);
  }

  /**
   * Bloc injecté dans le prompt système : borné à MEMORY_CONTEXT_MAX_CHARS, épinglés d'abord puis
   * les plus utilisés/récents. Vide si rien n'est mémorisé (aucun coût).
   */
  contextOf(session: Pick<SessionInfo, 'projectId' | 'chatProjectId'>): string | undefined {
    const rows = this.raw
      .prepare(
        `SELECT * FROM memories WHERE scope = 'global' OR scope_id = ?
         ORDER BY pinned DESC, (uses * 86400000 + updated_at) DESC`,
      )
      .all(projectScopeId(session)) as Row[];
    if (!rows.length) return undefined;
    const head =
      '[Mémoire Lumio — faits retenus des conversations précédentes ; outils lumio_memory : remember, recall, forget]';
    let out = head;
    for (const r of rows) {
      const line = `\n- ${r.content}`;
      if (out.length + line.length > MEMORY_CONTEXT_MAX_CHARS) break;
      out += line;
    }
    return out === head ? undefined : out;
  }
}
