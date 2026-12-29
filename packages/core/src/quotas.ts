import type { RateLimitStatus, RateLimitWindow, UsageLimit } from '@lumio/protocol';
import { execFile } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Runner } from './claude-check';
import { cliProbeLimit, lowerPriority } from './process-utils';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

const MAX_ROLLOUT_FILES = 15;
const MAX_TAIL_BYTES = 256 * 1024;

function clampUtilization(v: number): number {
  return Math.min(10, Math.max(0, v));
}

function parseTimestampMs(v: unknown): number | undefined {
  const n = num(v);
  if (n !== undefined && n >= 0) {
    return Math.round(n < 1e12 ? n * 1000 : n);
  }
  const s = str(v);
  if (s) {
    const ms = Date.parse(s);
    if (Number.isFinite(ms) && ms >= 0) return Math.round(ms);
  }
  return undefined;
}

export function deriveLimitStatus(
  utilization: number | undefined,
  reached = false,
): RateLimitStatus {
  if (reached || (utilization !== undefined && utilization >= 1)) return 'rejected';
  if (utilization !== undefined && utilization >= 0.8) return 'allowed_warning';
  return 'allowed';
}

function codexWindowId(slot: 'primary' | 'secondary', windowMinutes: number | undefined): string {
  if (windowMinutes !== undefined && windowMinutes > 0) {
    if (windowMinutes >= 240 && windowMinutes <= 360) return 'five_hour';
    if (windowMinutes >= 1440 * 5 && windowMinutes <= 1440 * 10) return 'seven_day';
    return `window_${Math.round(windowMinutes)}m`;
  }
  return slot === 'primary' ? 'five_hour' : 'seven_day';
}

function parseCodexBucket(
  slot: 'primary' | 'secondary',
  raw: unknown,
  reached: boolean,
): RateLimitWindow | null {
  if (!isObj(raw)) return null;
  const usedPct = num(raw['used_percent']) ?? num(raw['usedPercent']);
  const directUtil = num(raw['utilization']);
  const utilization =
    usedPct !== undefined
      ? clampUtilization(usedPct / 100)
      : directUtil !== undefined
        ? clampUtilization(directUtil)
        : undefined;
  const windowMinutes = num(raw['window_minutes']) ?? num(raw['windowMinutes']);
  const resetsAt = parseTimestampMs(raw['resets_at'] ?? raw['resetsAt']);
  if (utilization === undefined && resetsAt === undefined) return null;
  return {
    window: codexWindowId(slot, windowMinutes),
    ...(utilization === undefined ? {} : { utilization }),
    ...(resetsAt === undefined ? {} : { resetsAt }),
    status: deriveLimitStatus(utilization, reached),
  };
}

/**
 * Parse un bloc `rate_limits` produit par Codex CLI (flux JSONL ou fichiers `~/.codex/sessions/`).
 * Convertit `primary` (300 min) → `five_hour` et `secondary` (10 080 min) → `seven_day`.
 */
export function parseCodexRateLimits(raw: unknown): RateLimitWindow[] {
  if (!isObj(raw)) return [];
  const reached =
    typeof raw['rate_limit_reached_type'] === 'string' && raw['rate_limit_reached_type'].length > 0;
  const out: RateLimitWindow[] = [];
  const p = parseCodexBucket('primary', raw['primary'], reached);
  if (p) out.push(p);
  const s = parseCodexBucket('secondary', raw['secondary'], reached);
  if (s) out.push(s);
  return out;
}

function collectJsonlFiles(
  dir: string,
  depth: number,
  out: Array<{ path: string; mtimeMs: number }>,
): void {
  if (depth > 4) return;
  const entries = (() => {
    try {
      return readdirSync(dir, { withFileTypes: true });
    } catch {
      return null;
    }
  })();
  if (!entries) return;
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsonlFiles(full, depth + 1, out);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const st = statSync(full);
        out.push({ path: full, mtimeMs: st.mtimeMs });
      } catch {
        /* fichier disparu en cours de parcours */
      }
    }
  }
}

function readTail(filePath: string, maxBytes: number): string {
  const fd = openSync(filePath, 'r');
  try {
    const st = statSync(filePath);
    const size = st.size;
    if (size === 0) return '';
    const start = Math.max(0, size - maxBytes);
    const length = size - start;
    const buf = Buffer.allocUnsafe(length);
    const read = readSync(fd, buf, 0, length, start);
    const text = buf.toString('utf8', 0, read);
    // Si on a coupé au milieu d'une ligne, on jette la première ligne incomplète.
    if (start > 0) {
      const nl = text.indexOf('\n');
      return nl >= 0 ? text.slice(nl + 1) : '';
    }
    return text;
  } finally {
    closeSync(fd);
  }
}

function extractCodexLimitsFromEntry(entry: Obj): {
  windows: RateLimitWindow[];
  timestamp?: number;
} | null {
  const payload = isObj(entry['payload']) ? entry['payload'] : undefined;
  const candidate =
    (payload && (payload['rate_limits'] ?? payload['rateLimits'])) ??
    entry['rate_limits'] ??
    entry['rateLimits'];
  const windows = parseCodexRateLimits(candidate);
  if (windows.length === 0) return null;
  const ts = parseTimestampMs(entry['timestamp'] ?? payload?.['timestamp']);
  return { windows, ...(ts === undefined ? {} : { timestamp: ts }) };
}

/**
 * Lit les fichiers de session locaux de Codex CLI (`~/.codex/sessions/…/*.jsonl`) pour récupérer
 * le dernier snapshot des limites 5 h et hebdomadaire. Lecture seule, bornée ; ne touche jamais `auth.json`.
 */
export function readCodexRolloutLimits(sessionsDir: string, now = Date.now()): UsageLimit[] {
  if (!existsSync(sessionsDir)) return [];
  const files: Array<{ path: string; mtimeMs: number }> = [];
  collectJsonlFiles(sessionsDir, 0, files);
  if (files.length === 0) return [];
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);

  let bestTs = -1;
  let bestWindows: RateLimitWindow[] = [];

  for (const f of files.slice(0, MAX_ROLLOUT_FILES)) {
    let text: string;
    try {
      text = readTail(f.path, MAX_TAIL_BYTES);
    } catch {
      continue;
    }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]?.trim();
      if (!line || (!line.includes('rate_limits') && !line.includes('rateLimits'))) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isObj(parsed)) continue;
      const found = extractCodexLimitsFromEntry(parsed);
      if (!found) continue;
      const ts = found.timestamp ?? Math.round(f.mtimeMs);
      if (ts > bestTs) {
        bestTs = ts;
        bestWindows = found.windows;
      }
      break;
    }
    if (bestWindows.length > 0 && bestTs >= f.mtimeMs) break;
  }

  if (bestWindows.length === 0) return [];
  const updatedAt = bestTs > 0 ? bestTs : now;
  return bestWindows.map((w) => ({
    ...w,
    provider: 'codex',
    updatedAt,
    expired: w.resetsAt !== undefined && w.resetsAt <= now,
    source: 'codex_rollout',
  }));
}

// ───────────────────────── Antigravity (agy) quotas ─────────────────────────

function normalizeAgyWindowId(rawKey: string): string {
  const k = rawKey
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (
    k === 'five_hour' ||
    k === 'fivehour' ||
    k === '5h' ||
    k === '5_hour' ||
    k === '5_hours' ||
    k === 'primary' ||
    k === 'short_term'
  ) {
    return 'five_hour';
  }
  if (
    k === 'seven_day' ||
    k === 'sevenday' ||
    k === '7d' ||
    k === '7_day' ||
    k === '7_days' ||
    k === 'weekly' ||
    k === 'week' ||
    k === 'secondary'
  ) {
    return 'seven_day';
  }
  return k.slice(0, 64) || 'five_hour';
}

function extractUtilization(w: Obj): number | undefined {
  const direct = num(w['utilization']) ?? num(w['usedFraction']) ?? num(w['used_fraction']);
  if (direct !== undefined) return clampUtilization(direct);
  const usedPct = num(w['used_percent']) ?? num(w['usedPercent']) ?? num(w['percent_used']);
  if (usedPct !== undefined) return clampUtilization(usedPct / 100);
  const remFrac = num(w['remainingFraction']) ?? num(w['remaining_fraction']);
  if (remFrac !== undefined) return clampUtilization(1 - remFrac);
  const remPct = num(w['remaining_percent']) ?? num(w['remainingPercent']);
  if (remPct !== undefined) return clampUtilization(1 - remPct / 100);
  return undefined;
}

function parseAgyWindowObj(windowKey: string, w: Obj): RateLimitWindow | null {
  const utilization = extractUtilization(w);
  const resetsAt = parseTimestampMs(
    w['resetsAt'] ?? w['resets_at'] ?? w['resetTime'] ?? w['reset_time'] ?? w['resetAt'],
  );
  if (utilization === undefined && resetsAt === undefined) return null;
  const rawStatus = str(w['status']);
  const status: RateLimitStatus =
    rawStatus === 'allowed' || rawStatus === 'allowed_warning' || rawStatus === 'rejected'
      ? rawStatus
      : deriveLimitStatus(utilization);
  return {
    window: normalizeAgyWindowId(windowKey),
    ...(utilization === undefined ? {} : { utilization }),
    ...(resetsAt === undefined ? {} : { resetsAt }),
    status,
  };
}

/**
 * Extrait les fenêtres de quota Antigravity (`agy`) depuis un objet JSON (événement stream-json ou
 * sortie structurée de `agy -p "/usage" --output-format json`).
 */
export function parseAgyQuotaWindows(raw: unknown): RateLimitWindow[] {
  if (!isObj(raw)) return [];
  const byWindow = new Map<string, RateLimitWindow>();
  const put = (w: RateLimitWindow | null) => {
    if (w && !byWindow.has(w.window)) byWindow.set(w.window, w);
  };

  // Format tableau : `windows: [{ window, utilization, resetsAt }]` ou `buckets: [...]`
  const list = Array.isArray(raw['windows'])
    ? raw['windows']
    : Array.isArray(raw['buckets'])
      ? raw['buckets']
      : Array.isArray(raw['quotas'])
        ? raw['quotas']
        : null;
  if (list) {
    for (const item of list) {
      if (!isObj(item)) continue;
      const key =
        str(item['window']) ??
        str(item['id']) ??
        str(item['name']) ??
        str(item['period']) ??
        str(item['model']);
      if (key) put(parseAgyWindowObj(key, item));
    }
  }

  // Format dictionnaire : `{ five_hour: {...}, seven_day: {...} }` ou `unifiedWindows` / `rate_limits` / `quota`
  const dict =
    (isObj(raw['unifiedWindows']) ? raw['unifiedWindows'] : undefined) ??
    (isObj(raw['rate_limits']) ? raw['rate_limits'] : undefined) ??
    (isObj(raw['rateLimits']) ? raw['rateLimits'] : undefined) ??
    (isObj(raw['quota']) ? raw['quota'] : undefined) ??
    (isObj(raw['quotas']) ? raw['quotas'] : undefined) ??
    raw;

  for (const [k, v] of Object.entries(dict)) {
    if (!isObj(v)) continue;
    if (
      /five|5h|5_h|seven|7d|7_d|week|primary|secondary/i.test(k) ||
      v['utilization'] !== undefined ||
      v['used_percent'] !== undefined ||
      v['usedPercent'] !== undefined ||
      v['remainingFraction'] !== undefined ||
      v['remaining_fraction'] !== undefined
    ) {
      put(parseAgyWindowObj(k, v));
    }
  }

  return [...byWindow.values()];
}

function parseRelativeResetMs(line: string, now: number): number | undefined {
  const iso = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})/.exec(line);
  if (iso?.[0]) {
    const ms = Date.parse(iso[0]);
    if (Number.isFinite(ms)) return Math.round(ms);
  }
  const rel = /(?:in|dans)\s+(?:(\d+)\s*(?:d|j)\s*)?(?:(\d+)\s*h\s*)?(?:(\d+)\s*(?:m|min))?/i.exec(
    line,
  );
  if (!rel) return undefined;
  const days = Number(rel[1] ?? 0);
  const hours = Number(rel[2] ?? 0);
  const mins = Number(rel[3] ?? 0);
  const totalMs = ((days * 24 + hours) * 60 + mins) * 60_000;
  return totalMs > 0 ? now + totalMs : undefined;
}

function parseAgyQuotaText(text: string, now: number): RateLimitWindow[] {
  const out = new Map<string, RateLimitWindow>();
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    let windowId: string | null = null;
    if (/\b(?:5\s*-?\s*h(?:our|eure)?s?|five[_ ]hour)\b/i.test(line)) windowId = 'five_hour';
    else if (/\b(?:7\s*-?\s*(?:d|day|jour)s?|weekly|seven[_ ]day|semaine|hebdo\w*)\b/i.test(line))
      windowId = 'seven_day';
    if (!windowId || out.has(windowId)) continue;

    const pctMatch = /(\d+(?:[.,]\d+)?)\s*%/.exec(line);
    if (!pctMatch?.[1]) continue;
    const pct = Number(pctMatch[1].replace(',', '.'));
    if (!Number.isFinite(pct) || pct < 0 || pct > 1000) continue;
    const isRemaining = /\b(?:remaining|left|restant|disponible)\b/i.test(line);
    const utilization = clampUtilization(isRemaining ? (100 - pct) / 100 : pct / 100);
    const resetsAt = parseRelativeResetMs(line, now);
    out.set(windowId, {
      window: windowId,
      utilization,
      ...(resetsAt === undefined ? {} : { resetsAt }),
      status: deriveLimitStatus(utilization),
    });
  }
  return [...out.values()];
}

/**
 * Format actuel d'`agy /usage` : `command.data.groups[].buckets[]`, un groupe par famille de modèles (Gemini d'un côté,
 * Claude et GPT de l'autre). Le groupe Gemini garde les fenêtres standard ; les autres sont suffixées (`five_hour:3p`).
 */
function parseAgyQuotaGroups(root: Obj): Array<RateLimitWindow & { label?: string }> {
  const command = isObj(root['command']) ? root['command'] : undefined;
  const data = command && isObj(command['data']) ? command['data'] : root;
  if (!Array.isArray(data['groups'])) return [];
  const out = new Map<string, RateLimitWindow & { label?: string }>();
  for (const [i, group] of data['groups'].entries()) {
    if (!isObj(group) || !Array.isArray(group['buckets'])) continue;
    const name = str(group['name']) ?? '';
    const main = /gemini/i.test(name) || (i === 0 && !name);
    const family =
      name
        .replace(/\s*models?\s*$/i, '')
        .replace(/\s+and\s+/gi, ' et ')
        .trim()
        .slice(0, 50) || `Groupe ${i + 1}`;
    for (const bucket of group['buckets']) {
      if (!isObj(bucket)) continue;
      const w = parseAgyWindowObj(str(bucket['window']) ?? str(bucket['id']) ?? '', bucket);
      if (!w) continue;
      const pool = (str(bucket['id']) ?? '').replace(/-[^-]*$/, '') || String(i + 1);
      const id = main ? w.window : `${w.window}:${pool}`.slice(0, 64);
      const span =
        w.window === 'five_hour' ? '5 heures' : w.window === 'seven_day' ? 'semaine' : w.window;
      if (!out.has(id))
        out.set(id, { ...w, window: id, ...(main ? {} : { label: `${family} · ${span}` }) });
    }
  }
  return [...out.values()];
}

/**
 * Parse la sortie complète (JSON ou texte) de `agy -p "/usage" --output-format json`.
 */
export function parseAgyQuotaOutput(stdout: string, now = Date.now()): UsageLimit[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  let windows: Array<RateLimitWindow & { label?: string }> = [];

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (isObj(parsed)) {
      const target = isObj(parsed['result']) ? parsed['result'] : parsed;
      windows = parseAgyQuotaGroups(parsed);
      if (windows.length === 0) windows = parseAgyQuotaWindows(target);
      if (windows.length === 0) {
        const respText = str(target['response']) ?? str(parsed['response']);
        if (respText) windows = parseAgyQuotaText(respText, now);
      }
    }
  } catch {
    windows = parseAgyQuotaText(trimmed, now);
  }

  return windows.map((w) => ({
    ...w,
    provider: 'agy',
    updatedAt: now,
    expired: w.resetsAt !== undefined && w.resetsAt <= now,
    source: 'cli_probe',
  }));
}

const runAgyProbe: Runner = (file, args, timeoutMs) =>
  cliProbeLimit(
    () =>
      new Promise((resolve) => {
        const env = { ...process.env };
        delete env['GEMINI_API_KEY'];
        delete env['GOOGLE_API_KEY'];
        const child = execFile(
          file,
          args,
          { timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024, env },
          (err, stdout) => {
            const code = (err as { code?: unknown } | null)?.code;
            resolve({
              stdout: String(stdout),
              code: err ? (typeof code === 'number' ? code : null) : 0,
              ...(err ? { error: (err as { code?: string }).code ?? err.message } : {}),
            });
          },
        );
        lowerPriority(child.pid, 15);
      }),
  );

/**
 * Interroge Antigravity CLI (`agy -p "/usage" --output-format json`) UNIQUEMENT sur demande manuelle
 * de l'utilisateur (aucun polling autonome, aucun jeton OAuth lu). Ne lève jamais.
 */
export async function probeAgyQuotas(
  opts: {
    binary?: string;
    runner?: Runner;
    timeoutMs?: number;
    now?: number;
    /** Lève une erreur lisible au lieu de renvoyer une liste vide. */
    strict?: boolean;
  } = {},
): Promise<UsageLimit[]> {
  const runner = opts.runner ?? runAgyProbe;
  const binary = opts.binary ?? process.env['LUMIO_AGY_BIN'] ?? 'agy';
  // Environ 5 s sur une machine calme, bien plus quand des agents travaillent.
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const fail = (message: string): UsageLimit[] => {
    if (opts.strict) throw new Error(message);
    return [];
  };
  let res: Awaited<ReturnType<Runner>>;
  try {
    res = await runner(binary, ['-p', '/usage', '--output-format', 'json'], timeoutMs);
  } catch {
    return fail('Antigravity n’a pas pu être lancé.');
  }
  if (res.error === 'ENOENT') return fail('Antigravity (agy) n’est pas installé.');
  if (res.code !== 0 || !res.stdout.trim())
    return fail('Antigravity n’a pas répondu (occupé ou déconnecté).');
  const limits = parseAgyQuotaOutput(res.stdout, opts.now ?? Date.now());
  return limits.length > 0 ? limits : fail('Réponse d’Antigravity non reconnue.');
}

// ───────────────────────── OpenCode Go quotas ─────────────────────────

const OPENCODE_GO_USAGE_URLS = [
  'https://opencode.ai/inference/go/v1/usage',
  'https://opencode.ai/zen/go/v1/usage',
] as const;

export type QuotaFetch = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status?: number; json: () => Promise<unknown> }>;

function normalizeOpencodeWindow(
  rawKey: string,
): { window: string; label?: string } | null {
  const k = rawKey
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (
    k === 'rolling' ||
    k === 'rolling5h' ||
    k === 'rolling_5h' ||
    k === 'five_hour' ||
    k === '5h' ||
    k === 'primary'
  ) {
    return { window: 'five_hour' };
  }
  if (k === 'weekly' || k === 'seven_day' || k === '7d' || k === 'week' || k === 'secondary') {
    return { window: 'seven_day' };
  }
  if (k === 'monthly' || k === 'month' || k === '30d' || k === 'thirty_day') {
    return { window: 'monthly', label: 'Mensuel (30 j)' };
  }
  return null;
}

function parseOpencodeBucket(
  rawKey: string,
  raw: unknown,
  now: number,
): (RateLimitWindow & { label?: string }) | null {
  if (!isObj(raw)) return null;
  const norm = normalizeOpencodeWindow(rawKey);
  if (!norm) return null;

  let utilization = extractUtilization(raw);
  if (utilization === undefined) {
    const pct = num(raw['percent']) ?? num(raw['usagePercent']) ?? num(raw['usage_percent']);
    if (pct !== undefined) utilization = clampUtilization(pct / 100);
  }
  if (utilization === undefined) {
    const used = num(raw['usageDollars']) ?? num(raw['usedDollars']) ?? num(raw['used']);
    const limit = num(raw['limitDollars']) ?? num(raw['limit']);
    if (used !== undefined && limit !== undefined && limit > 0) {
      utilization = clampUtilization(used / limit);
    }
  }

  let resetsAt = parseTimestampMs(
    raw['resetsAt'] ?? raw['resets_at'] ?? raw['resetAt'] ?? raw['resetTime'] ?? raw['reset_time'],
  );
  if (resetsAt === undefined) {
    const inSec =
      num(raw['resetInSec']) ?? num(raw['reset_in_sec']) ?? num(raw['resetInSeconds']);
    if (inSec !== undefined && inSec >= 0) {
      resetsAt = Math.round(now + inSec * 1000);
    }
  }

  if (utilization === undefined && resetsAt === undefined) return null;

  const rawStatus = str(raw['status'])?.toLowerCase();
  const status: RateLimitStatus =
    rawStatus &&
    ['rejected', 'exceeded', 'limited', 'exhausted', 'paused', 'rate_limited'].includes(rawStatus)
      ? 'rejected'
      : rawStatus === 'allowed_warning' || rawStatus === 'warning'
        ? 'allowed_warning'
        : deriveLimitStatus(utilization);

  return {
    window: norm.window,
    ...(norm.label ? { label: norm.label } : {}),
    ...(utilization === undefined ? {} : { utilization }),
    ...(resetsAt === undefined ? {} : { resetsAt }),
    status,
  };
}

/**
 * Parse la réponse JSON de l'endpoint OpenCode Go (`/inference/go/v1/usage` ou `/zen/go/v1/usage`)
 * en fenêtres `five_hour` (rolling 5 h), `seven_day` (weekly) et `monthly` (mensuel).
 */
export function parseOpencodeQuotaPayload(raw: unknown, now = Date.now()): UsageLimit[] {
  if (!isObj(raw)) return [];
  const root = isObj(raw['usage']) ? raw['usage'] : isObj(raw['limits']) ? raw['limits'] : raw;
  const seen = new Map<string, RateLimitWindow & { label?: string }>();
  for (const [k, v] of Object.entries(root)) {
    const parsed = parseOpencodeBucket(k, v, now);
    if (parsed && !seen.has(parsed.window)) seen.set(parsed.window, parsed);
  }
  return [...seen.values()].map((w) => ({
    ...w,
    provider: 'opencode',
    updatedAt: now,
    expired: w.resetsAt !== undefined && w.resetsAt <= now,
    source: 'cli_probe',
  }));
}

/**
 * Interroge les quotas OpenCode Go (fenêtres 5 h, hebdomadaire et mensuelle) si une clé API OpenCode est configurée
 * dans Lumio : à l'ouverture de l'onglet Quotas, et après un tour sur un modèle Go. Ne lève que si `strict`.
 */
export async function probeOpencodeQuotas(
  opts: {
    apiKey?: string;
    fetchFn?: QuotaFetch;
    timeoutMs?: number;
    now?: number;
    strict?: boolean;
  } = {},
): Promise<UsageLimit[]> {
  const apiKey = opts.apiKey?.trim();
  const fail = (message: string): UsageLimit[] => {
    if (opts.strict) throw new Error(message);
    return [];
  };
  if (!apiKey) return fail('Aucune clé OpenCode Go enregistrée (Réglages → Fournisseurs).');
  const fetchFn: QuotaFetch = opts.fetchFn ?? ((url, init) => fetch(url, init));
  const timeoutMs = opts.timeoutMs ?? 8_000;
  const now = opts.now ?? Date.now();

  let reason = 'OpenCode Go est injoignable.';
  for (const url of OPENCODE_GO_USAGE_URLS) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: abort.signal,
      });
      if (!res.ok) {
        reason =
          res.status === 401 || res.status === 403
            ? 'Clé OpenCode Go refusée.'
            : `OpenCode Go a répondu par une erreur${res.status ? ` (${res.status})` : ''}.`;
        continue;
      }
      const body = await res.json();
      const parsed = parseOpencodeQuotaPayload(body, now);
      if (parsed.length > 0) return parsed;
      reason = 'Réponse d’OpenCode Go non reconnue.';
    } catch {
      /* on essaie l'URL de repli si disponible */
    } finally {
      clearTimeout(timer);
    }
  }
  return fail(reason);
}
