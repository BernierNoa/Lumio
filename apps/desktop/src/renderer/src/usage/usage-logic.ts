import {
  SEARCH_MARK_END,
  SEARCH_MARK_START,
  type Provider,
  type UsageLimit,
  type UsageTotals,
} from '@lumio/protocol';

/** Seuil d'alerte : au-delà, la fenêtre est signalée (et une notice est affichée une fois). */
export const LIMIT_WARN = 0.8;

export const PROVIDER_LABEL: Record<Provider, string> = {
  claude: 'Claude',
  codex: 'ChatGPT (Codex)',
  agy: 'Gemini (Antigravity)',
};

const WINDOW_LABEL: Record<string, string> = {
  five_hour: 'Fenêtre de 5 heures',
  seven_day: 'Semaine',
  seven_day_opus: 'Semaine — Opus',
  seven_day_sonnet: 'Semaine — Sonnet',
  seven_day_oauth_apps: 'Semaine — applications',
  overage: 'Dépassement',
};

export const windowLabel = (w: string): string => WINDOW_LABEL[w] ?? w.replace(/_/g, ' ');

export const allTokens = (t: UsageTotals): number =>
  t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheCreationTokens;

/** 1 234 → « 1,2 k » ; 3 400 000 → « 3,4 M ». */
export function compact(n: number): string {
  const f = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  if (n >= 1e9) return `${f(n / 1e9)} G`;
  if (n >= 1e6) return `${f(n / 1e6)} M`;
  if (n >= 1e3) return `${f(n / 1e3)} k`;
  return String(Math.round(n));
}

export const usd = (v: number): string =>
  v.toLocaleString('fr-FR', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: v < 1 ? 3 : 2,
  });

/** « dans 2 h 05 », « dans 3 j », ou « remise à zéro ». */
export function resetIn(resetsAt: number | undefined, now: number): string {
  if (resetsAt === undefined) return '';
  const ms = resetsAt - now;
  if (ms <= 0) return 'remise à zéro';
  const min = Math.ceil(ms / 60_000);
  if (min < 60) return `dans ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `dans ${h} h ${String(min % 60).padStart(2, '0')}`;
  return `dans ${Math.round(h / 24)} j`;
}

/** Niveau d'une fenêtre : `danger` si refusée ou pleine, `warn` au-delà du seuil. */
export function limitLevel(
  l: Pick<UsageLimit, 'status' | 'utilization' | 'expired'>,
): 'ok' | 'warn' | 'danger' {
  if (l.expired) return 'ok';
  if (l.status === 'rejected' || (l.utilization ?? 0) >= 1) return 'danger';
  if (l.status === 'allowed_warning' || (l.utilization ?? 0) >= LIMIT_WARN) return 'warn';
  return 'ok';
}

/** Découpe un extrait de recherche en morceaux, `mark: true` pour les passages trouvés. */
export function splitMarks(snippet: string): Array<{ text: string; mark: boolean }> {
  const out: Array<{ text: string; mark: boolean }> = [];
  let mark = false;
  let buf = '';
  for (const ch of snippet) {
    if (ch === SEARCH_MARK_START || ch === SEARCH_MARK_END) {
      if (buf) out.push({ text: buf, mark });
      buf = '';
      mark = ch === SEARCH_MARK_START;
    } else buf += ch;
  }
  if (buf) out.push({ text: buf, mark });
  return out;
}

/** Clé d'une alerte de limite : une seule notice par fenêtre et par période. */
export const limitAlertKey = (window: string, resetsAt: number | undefined): string =>
  `${window}:${resetsAt ?? ''}`;
