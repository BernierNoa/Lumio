import {
  AgentEventSchema,
  UsageLimit as UsageLimitSchema,
  type Provider,
  type ProviderRollingUsage,
  type SessionKind,
  type UsageByModel,
  type UsageLimit,
  type UsageSummary,
  type UsageTotals,
} from '@lumio/protocol';
import type Database from 'better-sqlite3';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readCodexRolloutLimits } from './quotas';

const DAY_MS = 86_400_000;
const FIVE_HOUR_MS = 5 * 3_600_000;
const SEVEN_DAY_MS = 7 * DAY_MS;
const ALL_PROVIDERS: readonly Provider[] = ['claude', 'codex', 'agy', 'opencode'];

export interface UsageServiceOptions {
  /** Dossier `~/.codex/sessions` (lecture seule des snapshots locaux Codex). Absent en tests isolés. */
  codexSessionsDir?: string;
  /** Sonde manuelle des quotas Antigravity (`agy -p "/usage"`), déclenchée uniquement sur action explicite. */
  probeAgy?: () => Promise<UsageLimit[]>;
  /** Sonde manuelle des quotas OpenCode Go (API officielle avec la clé API du trousseau), sur action explicite. */
  probeOpencode?: () => Promise<UsageLimit[]>;
  /** Fichier JSON de cache persistant des sondes (absent en tests isolés). */
  cacheFile?: string;
}

interface TurnRow {
  created_at: number;
  payload: string;
  session_id: string;
  provider: Provider;
  session_model: string | null;
  kind: SessionKind;
  title: string;
  project_id: string | null;
  project_name: string | null;
}

interface RollingRow {
  created_at: number;
  payload: string;
  provider: Provider;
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
 * Consommation agrégée depuis le journal (`turn.completed`) et dernières limites annoncées (`rate.limit`,
 * rollouts locaux Codex, sondes manuelles CLI). Lecture seule sur la base ; les sessions supprimées
 * emportent leur historique (docs/known-limits.md).
 */
export class UsageService {
  private readonly probedLimits = new Map<string, UsageLimit>();
  private lastProbedAt = 0;
  private probing: Promise<UsageLimit[]> | null = null;
  private stmtSummary: Database.Statement | undefined;
  private stmtRolling: Database.Statement | undefined;
  private stmtLimits: Database.Statement | undefined;

  constructor(
    private readonly raw: Database.Database,
    private readonly options: UsageServiceOptions = {},
  ) {
    this.loadCache();
  }

  private loadCache(): void {
    const file = this.options.cacheFile;
    if (!file || !existsSync(file)) return;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
        at?: unknown;
        limits?: unknown;
      };
      if (typeof parsed.at === 'number' && Number.isFinite(parsed.at)) {
        this.lastProbedAt = parsed.at;
      }
      if (Array.isArray(parsed.limits)) {
        for (const item of parsed.limits) {
          const valid = UsageLimitSchema.safeParse(item);
          if (valid.success) {
            this.probedLimits.set(`${valid.data.provider}:${valid.data.window}`, valid.data);
          }
        }
      }
    } catch {
      /* cache corrompu ou illisible : ignoré */
    }
  }

  private saveCache(): void {
    const file = this.options.cacheFile;
    if (!file) return;
    try {
      const tmp = `${file}.tmp`;
      writeFileSync(
        tmp,
        JSON.stringify({ at: this.lastProbedAt, limits: [...this.probedLimits.values()] }),
        { mode: 0o600 },
      );
      renameSync(tmp, file);
    } catch {
      /* écriture de cache best-effort */
    }
  }

  hasFreshProbe(ttlMs = 300_000, now = Date.now()): boolean {
    return this.lastProbedAt > 0 && now - this.lastProbedAt < ttlMs;
  }

  /**
   * Lance une sonde en arrière-plan (dédupliquée) et notifie `onUpdated` une fois terminée.
   * Retourne `true` si une sonde a été démarrée ou était déjà en cours.
   */
  probeLimitsBackground(
    opts: { force?: boolean; ttlMs?: number; onUpdated?: (limits: UsageLimit[]) => void } = {},
  ): boolean {
    if (!this.options.probeAgy && !this.options.probeOpencode) return false;
    if (!opts.force && this.hasFreshProbe(opts.ttlMs ?? 300_000)) return false;
    if (this.probing) return true;
    const p = this.probeLimits()
      .then((limits) => {
        opts.onUpdated?.(limits);
        return limits;
      })
      .finally(() => {
        if (this.probing === p) this.probing = null;
      });
    this.probing = p;
    void p.catch(() => undefined);
    return true;
  }

  summary(
    opts: { days: number; utcOffsetMinutes: number; provider?: Provider | undefined },
    now = Date.now(),
  ): UsageSummary {
    const { days, utcOffsetMinutes: off, provider: filterProvider } = opts;
    const since = localMidnight(now, off) - (days - 1) * DAY_MS;
    this.stmtSummary ??= this.raw.prepare(
      `SELECT e.created_at, e.payload, s.id AS session_id, s.provider, s.model AS session_model,
              s.kind, s.title, s.project_id, p.name AS project_name
         FROM events e
         JOIN sessions s ON s.id = e.session_id
         LEFT JOIN projects p ON p.id = s.project_id
        WHERE e.type = 'turn.completed' AND e.created_at >= ?`,
    );
    const rows = this.stmtSummary.all(since) as TurnRow[];

    const totals = empty();
    const byDay = new Map<string, UsageTotals>();
    for (let i = 0; i < days; i++) byDay.set(dayKey(since + i * DAY_MS + DAY_MS / 2, off), empty());
    const byProvider = new Map<Provider, UsageTotals>();
    const byModel = new Map<string, UsageByModel>();
    const byProject = new Map<string, UsageTotals & { projectId: string | null; name: string }>();
    const bySession = new Map<
      string,
      UsageTotals & {
        sessionId: string;
        title: string;
        kind: SessionKind;
        provider: Provider;
        model: string | null;
        projectId: string | null;
      }
    >();

    for (const r of rows) {
      const p = parseObject(r.payload);
      // Ventilation par fournisseur toujours complète sur la période pour permettre de basculer de CLI.
      const prov = byProvider.get(r.provider) ?? empty();
      add(prov, p);
      byProvider.set(r.provider, prov);

      if (filterProvider && r.provider !== filterProvider) continue;

      add(totals, p);
      const day = byDay.get(dayKey(r.created_at, off));
      if (day) add(day, p);

      const rawModel = p['model'];
      const model =
        typeof rawModel === 'string' && rawModel.trim().length > 0
          ? rawModel.trim()
          : r.session_model;
      const modelKey = `${r.provider}\0${model ?? ''}`;
      const mod = byModel.get(modelKey) ?? { ...empty(), provider: r.provider, model };
      add(mod, p);
      byModel.set(modelKey, mod);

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
        model,
        projectId,
      };
      if (model) sess.model = model;
      add(sess, p);
      bySession.set(r.session_id, sess);
    }

    const ranked = <T extends UsageTotals>(m: Iterable<T>) =>
      [...m].sort((a, b) => totalTokens(b) - totalTokens(a) || b.turns - a.turns);
    return {
      since,
      days,
      provider: filterProvider ?? null,
      totals,
      byDay: [...byDay].map(([day, t]) => ({ day, ...t })),
      byProvider: ranked([...byProvider].map(([provider, t]) => ({ provider, ...t }))),
      byModel: ranked(byModel.values()),
      byProject: ranked(byProject.values()),
      topSessions: ranked(bySession.values()).slice(0, 10),
      rollingByProvider: this.rollingByProvider(now),
      limits: this.limits(now),
    };
  }

  /** Tokens consommés localement sur les 5 dernières heures et les 7 derniers jours pour chaque CLI. */
  rollingByProvider(now = Date.now()): ProviderRollingUsage[] {
    const since7d = Math.max(0, now - SEVEN_DAY_MS);
    const since5h = Math.max(0, now - FIVE_HOUR_MS);
    this.stmtRolling ??= this.raw.prepare(
      `SELECT e.created_at, e.payload, s.provider
         FROM events e
         JOIN sessions s ON s.id = e.session_id
        WHERE e.type = 'turn.completed' AND e.created_at >= ?`,
    );
    const rows = this.stmtRolling.all(since7d) as RollingRow[];

    const map = new Map<Provider, ProviderRollingUsage>(
      ALL_PROVIDERS.map((provider) => [
        provider,
        { provider, fiveHour: empty(), sevenDay: empty() },
      ]),
    );

    for (const r of rows) {
      if (r.created_at > now) continue;
      const entry = map.get(r.provider);
      if (!entry) continue;
      const p = parseObject(r.payload);
      add(entry.sevenDay, p);
      if (r.created_at >= since5h) add(entry.fiveHour, p);
    }

    return ALL_PROVIDERS.map((p) => map.get(p)!);
  }

  /**
   * Interroge manuellement les sources externes (`agy -p "/usage"`, OpenCode Go). Jamais appelé en
   * arrière-plan : uniquement sur action explicite dans l'onglet Quotas.
   */
  async probeLimits(now = Date.now()): Promise<UsageLimit[]> {
    const tasks: Array<Promise<UsageLimit[]>> = [];
    if (this.options.probeAgy) {
      tasks.push(this.options.probeAgy().catch(() => [] as UsageLimit[]));
    }
    if (this.options.probeOpencode) {
      tasks.push(this.options.probeOpencode().catch(() => [] as UsageLimit[]));
    }
    const results = await Promise.all(tasks);
    for (const list of results) {
      for (const lim of list) {
        this.probedLimits.set(`${lim.provider}:${lim.window}`, lim);
      }
    }
    this.lastProbedAt = now;
    this.saveCache();
    return this.limits(now);
  }

  /** Dernière valeur connue de chaque fenêtre de limite (journal SQLite + rollouts Codex + sondes manuelles). */
  limits(now = Date.now()): UsageLimit[] {
    this.stmtLimits ??= this.raw.prepare(
      `SELECT e.created_at, e.payload, e.session_id, e.seq, s.provider
         FROM events e JOIN sessions s ON s.id = e.session_id
        WHERE e.type = 'rate.limit'
        ORDER BY e.created_at DESC, e.id DESC LIMIT 200`,
    );
    const rows = this.stmtLimits.all() as Array<{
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

    const merge = (list: readonly UsageLimit[]) => {
      for (const lim of list) {
        const key = `${lim.provider}:${lim.window}`;
        const prev = seen.get(key);
        if (!prev || lim.updatedAt > prev.updatedAt) {
          seen.set(key, {
            ...lim,
            expired: lim.resetsAt !== undefined && lim.resetsAt <= now,
          });
        }
      }
    };

    if (this.options.codexSessionsDir) {
      merge(readCodexRolloutLimits(this.options.codexSessionsDir, now));
    }
    if (this.probedLimits.size > 0) {
      merge([...this.probedLimits.values()]);
    }

    return [...seen.values()];
  }
}
