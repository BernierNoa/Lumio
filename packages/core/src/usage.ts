import {
  AgentEventSchema,
  type Provider,
  type SessionKind,
  type UsageLimit,
  type UsageSummary,
  type UsageTotals,
} from '@lumio/protocol';
import type Database from 'better-sqlite3';

const DAY_MS = 86_400_000;

interface TurnRow {
  created_at: number;
  payload: string;
  session_id: string;
  provider: Provider;
  kind: SessionKind;
  title: string;
  project_id: string | null;
  project_name: string | null;
}

const empty = (): UsageTotals => ({
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  costUsd: 0,
});

function parseObject(json: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(json);
    return typeof v === 'object' && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Somme de tous les tokens (sert au classement). */
export const totalTokens = (t: UsageTotals): number =>
  t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheCreationTokens;

function add(into: UsageTotals, p: Record<string, unknown>): void {
  const u = (p['usage'] ?? {}) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  into.turns += 1;
  into.inputTokens += Math.round(n(u['inputTokens']));
  into.outputTokens += Math.round(n(u['outputTokens']));
  into.cacheReadTokens += Math.round(n(u['cacheReadTokens']));
  into.cacheCreationTokens += Math.round(n(u['cacheCreationTokens']));
  into.costUsd += n(p['costUsd']);
}

/** Jour local `AAAA-MM-JJ` d'un instant, pour un décalage `getTimezoneOffset()` (minutes, UTC − local). */
export function dayKey(ts: number, utcOffsetMinutes: number): string {
  return new Date(ts - utcOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

/** Minuit local du jour de `ts`. */
function localMidnight(ts: number, utcOffsetMinutes: number): number {
  const shifted = ts - utcOffsetMinutes * 60_000;
  return shifted - (((shifted % DAY_MS) + DAY_MS) % DAY_MS) + utcOffsetMinutes * 60_000;
}

/**
 * Consommation agrégée depuis le journal (`turn.completed`) et dernières limites annoncées (`rate.limit`).
 * Lecture seule ; les sessions supprimées emportent leur historique (docs/known-limits.md).
 */
export class UsageService {
  constructor(private readonly raw: Database.Database) {}

  summary(opts: { days: number; utcOffsetMinutes: number }, now = Date.now()): UsageSummary {
    const { days, utcOffsetMinutes: off } = opts;
    const since = localMidnight(now, off) - (days - 1) * DAY_MS;
    const rows = this.raw
      .prepare(
        `SELECT e.created_at, e.payload, s.id AS session_id, s.provider, s.kind, s.title,
                s.project_id, p.name AS project_name
           FROM events e
           JOIN sessions s ON s.id = e.session_id
           LEFT JOIN projects p ON p.id = s.project_id
          WHERE e.type = 'turn.completed' AND e.created_at >= ?`,
      )
      .all(since) as TurnRow[];

    const totals = empty();
    const byDay = new Map<string, UsageTotals>();
    for (let i = 0; i < days; i++) byDay.set(dayKey(since + i * DAY_MS + DAY_MS / 2, off), empty());
    const byProvider = new Map<Provider, UsageTotals>();
    const byProject = new Map<string, UsageTotals & { projectId: string | null; name: string }>();
    const bySession = new Map<
      string,
      UsageTotals & {
        sessionId: string;
        title: string;
        kind: SessionKind;
        provider: Provider;
        projectId: string | null;
      }
    >();

    for (const r of rows) {
      const p = parseObject(r.payload);
      add(totals, p);
      const day = byDay.get(dayKey(r.created_at, off));
      if (day) add(day, p);
      const prov = byProvider.get(r.provider) ?? empty();
      add(prov, p);
      byProvider.set(r.provider, prov);
      // Projet retiré (`project_id` mis à null) ou conversation du Chat : regroupés sous « Chat ».
      const projectId = r.project_name === null ? null : r.project_id;
      const key = projectId ?? '';
      const proj = byProject.get(key) ?? { ...empty(), projectId, name: r.project_name ?? 'Chat' };
      add(proj, p);
      byProject.set(key, proj);
      const sess = bySession.get(r.session_id) ?? {
        ...empty(),
        sessionId: r.session_id,
        title: r.title,
        kind: r.kind,
        provider: r.provider,
        projectId,
      };
      add(sess, p);
      bySession.set(r.session_id, sess);
    }

    const ranked = <T extends UsageTotals>(m: Iterable<T>) =>
      [...m].sort((a, b) => totalTokens(b) - totalTokens(a) || b.turns - a.turns);
    return {
      since,
      days,
      totals,
      byDay: [...byDay].map(([day, t]) => ({ day, ...t })),
      byProvider: ranked([...byProvider].map(([provider, t]) => ({ provider, ...t }))),
      byProject: ranked(byProject.values()),
      topSessions: ranked(bySession.values()).slice(0, 10),
      limits: this.limits(now),
    };
  }

  /** Dernière valeur connue de chaque fenêtre de limite (toutes sessions confondues). */
  limits(now = Date.now()): UsageLimit[] {
    const rows = this.raw
      .prepare(
        `SELECT e.created_at, e.payload, e.session_id, e.seq, s.provider
           FROM events e JOIN sessions s ON s.id = e.session_id
          WHERE e.type = 'rate.limit'
          ORDER BY e.created_at DESC, e.id DESC LIMIT 50`,
      )
      .all() as Array<{
      created_at: number;
      payload: string;
      session_id: string;
      seq: number;
      provider: Provider;
    }>;
    const seen = new Map<string, UsageLimit>();
    for (const r of rows) {
      const parsed = AgentEventSchema.safeParse({
        type: 'rate.limit',
        sessionId: r.session_id,
        seq: r.seq,
        ts: r.created_at,
        ...parseObject(r.payload),
      });
      if (!parsed.success || parsed.data.type !== 'rate.limit') continue;
      for (const w of parsed.data.windows) {
        const key = `${r.provider}:${w.window}`;
        if (seen.has(key)) continue;
        seen.set(key, {
          ...w,
          provider: r.provider,
          updatedAt: r.created_at,
          expired: w.resetsAt !== undefined && w.resetsAt <= now,
        });
      }
    }
    return [...seen.values()];
  }
}
