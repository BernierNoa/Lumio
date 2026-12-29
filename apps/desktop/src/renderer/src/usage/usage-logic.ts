import {
  DEFAULT_MODELS_BY_PROVIDER,
  SEARCH_MARK_END,
  SEARCH_MARK_START,
  type Provider,
  type ProviderStatus,
  type UsageLimit,
  type UsageTotals,
} from '@lumio/protocol';

/** Seuil d'alerte : au-delà, la fenêtre est signalée (et une notice est affichée une fois). */
export const LIMIT_WARN = 0.8;

export const ALL_PROVIDERS: readonly Provider[] = ['claude', 'codex', 'agy', 'opencode'];

export const PROVIDER_LABEL: Record<Provider, string> = {
  claude: 'Claude',
  codex: 'ChatGPT (Codex)',
  agy: 'Gemini (Antigravity)',
  ollama: 'Ollama (Local)',
  opencode: 'OpenCode',
  deepseek: 'DeepSeek',
};

const WINDOW_LABEL: Record<string, string> = {
  five_hour: 'Fenêtre de 5 heures',
  seven_day: 'Semaine',
  monthly: 'Mensuel (30 j)',
  seven_day_opus: 'Semaine — Opus',
  seven_day_sonnet: 'Semaine — Sonnet',
  seven_day_oauth_apps: 'Semaine — applications',
  overage: 'Dépassement',
};

export const windowLabel = (w: string): string => WINDOW_LABEL[w] ?? w.replace(/_/g, ' ');

/** Fenêtre de base d'un groupe de modèles (`five_hour:3p` → `five_hour`). */
export const baseWindow = (w: string): string => w.split(':')[0] ?? w;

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

/** Âge relatif d'une mesure (« à l’instant », « il y a 4 min », « il y a 2 h »). */
export function relativeAge(ts: number, now: number): string {
  const ms = Math.max(0, now - ts);
  if (ms < 60_000) return 'à l’instant';
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `il y a ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `il y a ${h} h`;
  return `il y a ${Math.floor(h / 24)} j`;
}

/** Part du contexte servie depuis le cache (en %), ou null si aucun cache lu. */
export function cacheHitRate(t: UsageTotals): number | null {
  const denom = t.inputTokens + t.cacheReadTokens + t.cacheCreationTokens;
  if (denom <= 0 || t.cacheReadTokens <= 0) return null;
  return Math.round((t.cacheReadTokens / denom) * 100);
}

/** Libellé lisible d'un modèle (connu du fournisseur ou identifiant brut). */
export function modelLabel(
  provider: Provider,
  model: string | null,
  providers: readonly ProviderStatus[] = [],
): string {
  if (!model) return 'Modèle par défaut';
  const dyn = providers.find((p) => p.provider === provider)?.models.find((m) => m.id === model);
  if (dyn) return dyn.label;
  const def = DEFAULT_MODELS_BY_PROVIDER[provider].find((m) => m.id === model);
  // Modèle retiré du catalogue : sans le préfixe de compte (`opencode-go/kimi-k3` → `kimi-k3`).
  return def?.label ?? (model.split('/').at(-1) || model);
}

/** Extrait les fenêtres 5 h, hebdomadaire et complémentaires d'un CLI donné. */
export function providerLimits(
  limits: readonly UsageLimit[],
  provider: Provider,
): { fiveHour: UsageLimit | null; sevenDay: UsageLimit | null; extra: UsageLimit[] } {
  let fiveHour: UsageLimit | null = null;
  let sevenDay: UsageLimit | null = null;
  const extra: UsageLimit[] = [];
  for (const l of limits) {
    if (l.provider !== provider) continue;
    if (l.window === 'five_hour') fiveHour = l;
    else if (l.window === 'seven_day') sevenDay = l;
    else extra.push(l);
  }
  return { fiveHour, sevenDay, extra };
}

/**
 * Liste ordonnée des CLI à afficher dans la section des cartes 5 h / hebdomadaire :
 * tous les CLI connectés (`state === 'ok'`), plus ceux ayant déjà une limite connue.
 * Repli sur les CLI actifs ou `['claude']` tant que l'état des fournisseurs n'est pas encore chargé.
 */
export function connectedProviders(
  providers: readonly ProviderStatus[],
  limits: readonly UsageLimit[],
  byProvider: readonly { provider: Provider }[],
): Provider[] {
  const set = new Set<Provider>();
  for (const p of providers) {
    if (p.state === 'ok') set.add(p.provider);
  }
  for (const l of limits) set.add(l.provider);
  if (set.size === 0) {
    for (const r of byProvider) set.add(r.provider);
  }
  if (set.size === 0) set.add('claude');
  return ALL_PROVIDERS.filter((p) => set.has(p));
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

const WINDOW_MS: Record<string, number> = { 
  five_hour: 5 * 3_600_000,
  seven_day: 7 * 86_400_000,
  monthly: 30 * 86_400_000,
};

/** Avancement de la fenêtre (0..1) déduit de sa remise à zéro ; null si inconnu ou fenêtre non standard. */
export function windowElapsed(
  windowId: string,
  resetsAt: number | undefined,
  now: number,
): number | null {
  const len = WINDOW_MS[baseWindow(windowId)];
  if (len === undefined || resetsAt === undefined) return null;
  return Math.min(1, Math.max(0, (len - (resetsAt - now)) / len));
}

/** « Maintenant : 1 h 23 min sur 5 h » (fenêtre 5 h) ou « Maintenant : jour 4 sur 7 » (semaine). */
export function elapsedLabel(windowId: string, elapsed: number): string {
  const base = baseWindow(windowId);
  if (base === 'five_hour') {
    const min = Math.round(elapsed * 300);
    return `Maintenant : ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min sur 5 h`;
  }
  const days = base === 'monthly' ? 30 : 7;
  return `Maintenant : jour ${Math.min(days, Math.floor(elapsed * days) + 1)} sur ${days}`;
}

/** « Réinitialisation à 20:00 » (aujourd'hui) ou « Réinitialisation le samedi 10:00 ». */
export function resetAtLabel(resetsAt: number, now: number): string {
  const d = new Date(resetsAt);
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const sameDay = d.toDateString() === new Date(now).toDateString();
  if (sameDay) return `Réinitialisation à ${time}`;
  const tomorrow = new Date(now + 86_400_000).toDateString() === d.toDateString();
  if (tomorrow) return `Réinitialisation demain ${time}`;
  return `Réinitialisation le ${d.toLocaleDateString('fr-FR', { weekday: 'long' })} ${time}`;
}

export interface PaceVerdict {
  level: 'ok' | 'warn' | 'danger';
  text: string;
}

const WINDOW_SHORT: Record<string, string> = {
  five_hour: '5 heures',
  seven_day: 'semaine',
  monthly: 'mois',
};

/** Au rythme actuel, instant où la fenêtre sera pleine ; null si elle tient jusqu'à sa remise à zéro (ou inconnu). */
export function exhaustedAt(
  l: Pick<UsageLimit, 'window' | 'utilization' | 'resetsAt' | 'expired'>,
  now: number,
): number | null {
  const len = WINDOW_MS[baseWindow(l.window)];
  const elapsed = windowElapsed(l.window, l.resetsAt, now);
  // Trop tôt dans la fenêtre : la projection n'est pas fiable.
  if (l.expired || !l.utilization || len === undefined || elapsed === null || elapsed < 0.05)
    return null;
  if (l.utilization >= 1) return now;
  const at = now + ((1 - l.utilization) / l.utilization) * elapsed * len;
  return at < (l.resetsAt ?? 0) ? at : null;
}

/** Rythme de consommation : signale la fenêtre la plus menacée, en nommant le CLI concerné. */
export function paceVerdict(limits: readonly UsageLimit[], now: number): PaceVerdict | null {
  let worst: { ratio: number; limit: UsageLimit } | null = null;
  for (const l of limits) {
    if (l.expired || l.utilization === undefined) continue;
    const el = windowElapsed(l.window, l.resetsAt, now);
    if (el === null) continue;
    const projected = el < 0.05 ? l.utilization : l.utilization / el;
    if (!worst || projected > worst.ratio) worst = { ratio: projected, limit: l };
  }
  if (!worst) return null;
  const { ratio, limit } = worst;
  const span = WINDOW_SHORT[baseWindow(limit.window)] ?? windowLabel(limit.window);
  const name = `${PROVIDER_LABEL[limit.provider]} (${limit.label && limit.window.includes(':') ? limit.label : span})`;
  if ((limit.utilization ?? 0) >= 1)
    return {
      level: 'danger',
      text: `${name} : limite atteinte, réinitialisation ${resetIn(limit.resetsAt, now)}.`,
    };
  const at = exhaustedAt(limit, now);
  if (at !== null)
    return {
      level: 'danger',
      text: `${name} : au rythme actuel, limite atteinte ${resetIn(at, now)}, avant la réinitialisation (${resetIn(limit.resetsAt, now)}).`,
    };
  if (ratio >= 0.85)
    return { level: 'warn', text: `${name} : rythme soutenu, ça devrait passer de justesse.` };
  return {
    level: 'ok',
    text: 'En bonne voie : tous tes quotas tiennent jusqu’à leur réinitialisation.',
  };
}
