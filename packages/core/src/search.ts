import {
  SEARCH_MARK_END,
  SEARCH_MARK_START,
  type SearchHit,
  type SessionKind,
} from '@lumio/protocol';
import type Database from 'better-sqlite3';

/** Au plus N résultats « message » par session : une longue conversation ne masque pas les autres. */
const PER_SESSION = 3;

/** Normalise pour comparer : minuscules, sans accents (comme le tokenizer `remove_diacritics`). */
const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Mots de la requête (lettres ou chiffres requis) ; les guillemets et opérateurs FTS5 sont neutralisés. */
export function searchTerms(query: string): string[] {
  return (
    query
      // eslint-disable-next-line no-control-regex -- caractères de contrôle retirés de la requête
      .replace(/[\u0000-\u001f"]/g, ' ')
      .split(/\s+/)
      .filter((w) => /[\p{L}\p{N}]/u.test(w))
      .slice(0, 12)
  );
}

/** Requête FTS5 : chaque mot est une expression entre guillemets, en préfixe, tous requis (ET). */
export function ftsQuery(terms: readonly string[]): string {
  return terms.map((t) => `"${t}"*`).join(' ');
}

/** Extrait d'un titre avec les mots trouvés balisés. */
function markTitle(title: string, terms: readonly string[]): string {
  const folded = fold(title);
  // `fold` conserve la longueur des caractères précomposés courants : les positions restent alignées.
  if (folded.length !== title.length) return title;
  const ranges: Array<[number, number]> = [];
  for (const t of terms.map(fold)) {
    let i = folded.indexOf(t);
    while (i >= 0) {
      ranges.push([i, i + t.length]);
      i = folded.indexOf(t, i + t.length);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  let out = '';
  let pos = 0;
  for (const [a, b] of ranges) {
    if (a < pos) continue;
    out += title.slice(pos, a) + SEARCH_MARK_START + title.slice(a, b) + SEARCH_MARK_END;
    pos = b;
  }
  return out + title.slice(pos);
}

interface SessionRow {
  id: string;
  kind: SessionKind;
  title: string;
  project_id: string | null;
  archived_at: number | null;
  updated_at: number;
}

/** Recherche globale : titres des sessions puis messages (index `search_fts`, migration 0008). Lecture seule. */
export class SearchService {
  constructor(private readonly raw: Database.Database) {}

  query(query: string, limit: number): SearchHit[] {
    const terms = searchTerms(query);
    if (terms.length === 0) return [];
    const hits: SearchHit[] = [];

    const wanted = terms.map(fold);
    const sessions = this.raw
      .prepare(
        `SELECT id, kind, title, project_id, archived_at, updated_at FROM sessions ORDER BY updated_at DESC`,
      )
      .all() as SessionRow[];
    for (const s of sessions) {
      const t = fold(s.title);
      if (!wanted.every((w) => t.includes(w))) continue;
      hits.push({
        sessionId: s.id,
        kind: s.kind,
        title: s.title,
        projectId: s.project_id,
        archived: s.archived_at !== null,
        source: 'title',
        snippet: markTitle(s.title, terms),
        ts: s.updated_at,
      });
      if (hits.length >= limit) return hits;
    }

    let rows: Array<
      SessionRow & { seq: number; type: string; snippet: string; created_at: number }
    >;
    try {
      rows = this.raw
        .prepare(
          `SELECT s.id, s.kind, s.title, s.project_id, s.archived_at, s.updated_at,
                  e.seq, e.type, e.created_at,
                  snippet(search_fts, 0, ?, ?, '…', 16) AS snippet
             FROM search_fts f
             JOIN events e ON e.id = f.rowid
             JOIN sessions s ON s.id = e.session_id
            WHERE search_fts MATCH ?
            ORDER BY bm25(search_fts), e.created_at DESC
            LIMIT ?`,
        )
        .all(SEARCH_MARK_START, SEARCH_MARK_END, ftsQuery(terms), limit * 4) as typeof rows;
    } catch {
      return hits; // requête que FTS5 refuse malgré le nettoyage : pas de résultat plutôt qu'une erreur
    }
    const perSession = new Map<string, number>();
    for (const r of rows) {
      const n = perSession.get(r.id) ?? 0;
      if (n >= PER_SESSION) continue;
      perSession.set(r.id, n + 1);
      hits.push({
        sessionId: r.id,
        kind: r.kind,
        title: r.title,
        projectId: r.project_id,
        archived: r.archived_at !== null,
        source: 'message',
        seq: r.seq,
        role: r.type === 'message.user' ? 'user' : 'assistant',
        snippet: r.snippet.replace(/\s+/g, ' ').trim(),
        ts: r.created_at,
      });
      if (hits.length >= limit) break;
    }
    return hits;
  }
}
