import type {
  Effort,
  KanbanComplexity,
  KanbanProviderBudget,
  LumyKanbanSettings,
  Provider,
  ProviderModelInfo,
  UsageLimit,
} from '@lumio/protocol';

const DAY_MS = 86_400_000;

/** Points de quota (en %) à garder au-dessus de la réserve avant de lancer une tâche de cette ampleur. */
export const COMPLEXITY_MARGIN: Record<KanbanComplexity, { weekly: number; session: number }> = {
  small: { weekly: 1, session: 5 },
  medium: { weekly: 3, session: 15 },
  large: { weekly: 8, session: 30 },
};

export type ModelStrength = 'light' | 'standard' | 'strong';

/** Force d'un modèle d'après son identifiant : les listes viennent des CLI, qui n'annoncent pas de niveau. */
export function strengthOf(model: string): ModelStrength {
  const id = model.toLowerCase();
  if (/haiku|flash|mini|nano|lite|spark|:\d+(\.\d+)?b\b|-low\b/.test(id)) return 'light';
  if (/opus|fable|[-_ ]pro\b|-high\b|-max\b/.test(id)) return 'strong';
  return 'standard';
}

/** Ordre d'essai par ampleur : d'abord le modèle adapté, puis plus fort, puis plus léger. */
const PREFERENCE: Record<KanbanComplexity, readonly ModelStrength[]> = {
  small: ['light', 'standard', 'strong'],
  medium: ['standard', 'strong', 'light'],
  large: ['strong', 'standard', 'light'],
};

type WindowKind = 'weekly' | 'session';

/** Classe une fenêtre de quota pour un modèle ; `null` : elle ne concerne pas ce modèle. */
function windowKind(window: string, model: string | null): WindowKind | null {
  if (window === 'five_hour') return 'session';
  if (window === 'seven_day' || window === 'monthly') return 'weekly';
  const perModel = /^seven_day_([a-z]+)$/.exec(window);
  if (perModel) return model?.toLowerCase().includes(perModel[1]!) ? 'weekly' : null;
  const minutes = /^window_(\d+)m$/.exec(window);
  if (minutes) return Number(minutes[1]) >= 1440 ? 'weekly' : 'session';
  return null; // autre groupe de modèles (Antigravity) ou fenêtre inconnue
}

/** Part restante en %, `null` si le fournisseur n'a rien annoncé d'exploitable. */
function remainingOf(l: UsageLimit, kind: WindowKind, now: number): number | null {
  const stale = now - l.updatedAt > (kind === 'session' ? 5 * 3_600_000 : 7 * DAY_MS);
  if (l.expired || (l.resetsAt === undefined ? stale : l.resetsAt <= now)) return 100;
  if (l.status === 'rejected') return 0;
  if (l.utilization === undefined) return null;
  return Math.max(0, Math.round((1 - l.utilization) * 1000) / 10);
}

export interface BudgetInput {
  limits: readonly UsageLimit[];
  config: LumyKanbanSettings;
  now: number;
  /** Fournisseur activé, installé et connecté. */
  available: (provider: Provider) => boolean;
  /** Limite refusée pendant une tâche : heure du prochain essai. */
  blockedUntil: (provider: Provider) => number | null;
}

const isUnlimited = (provider: Provider, model?: ProviderModelInfo): boolean =>
  provider === 'ollama' || provider === 'deepseek' || model?.tier === 'free';

/** Quota d'un fournisseur, vu pour un modèle donné si précisé (certaines limites sont par modèle). */
export function budgetOf(
  provider: Provider,
  input: BudgetInput,
  model?: ProviderModelInfo,
): KanbanProviderBudget {
  const base = { provider, weeklyRemaining: null, sessionRemaining: null, resetsAt: null };
  if (!input.available(provider)) return { ...base, state: 'unavailable' };
  const blocked = input.blockedUntil(provider);
  if (blocked !== null) return { ...base, state: 'reserve', resetsAt: blocked };
  if (isUnlimited(provider, model)) return { ...base, state: 'unlimited' };

  const worst: Record<WindowKind, { left: number; resetsAt: number | null } | null> = {
    weekly: null,
    session: null,
  };
  for (const l of input.limits) {
    if (l.provider !== provider) continue;
    const kind = windowKind(l.window, model?.id ?? null);
    if (!kind) continue;
    const left = remainingOf(l, kind, input.now);
    if (left === null) continue;
    if (!worst[kind] || left < worst[kind].left) worst[kind] = { left, resetsAt: l.resetsAt ?? null };
  }
  const { weekly, session } = worst;
  const weeklyReserve = input.config.useAllQuota ? 0 : input.config.weeklyReserve;
  const sessionReserve = input.config.useAllQuota ? 0 : input.config.sessionReserve;
  const weeklyOut = weekly !== null && weekly.left <= weeklyReserve;
  const sessionOut = session !== null && session.left <= sessionReserve;
  return {
    provider,
    // La semaine seule compte pour dire « connu » : une fenêtre de 5 h pleine ne dit rien du reste.
    state: weeklyOut || sessionOut ? 'reserve' : weekly ? 'ok' : 'unknown',
    weeklyRemaining: weekly?.left ?? null,
    sessionRemaining: session?.left ?? null,
    resetsAt: weeklyOut ? weekly.resetsAt : sessionOut ? session.resetsAt : null,
  };
}

export interface RunningTask {
  provider: Provider;
  complexity: KanbanComplexity | null;
}

/** Le quota permet-il une tâche de plus, en comptant celles déjà en cours sur le même abonnement ? */
function affordable(
  budget: KanbanProviderBudget,
  complexity: KanbanComplexity,
  running: readonly RunningTask[],
  config: LumyKanbanSettings,
): boolean {
  if (budget.state === 'unlimited') return true;
  if (budget.state !== 'ok' && budget.state !== 'unknown') return false;
  // 100 % des quotas autorisés : aucune réserve ni marge par taille, on lance tant qu'il reste du quota.
  if (config.useAllQuota) return true;
  const mine = running.filter((r) => r.provider === budget.provider);
  // Quota inconnu : une seule tâche, qui le révélera.
  if (budget.state === 'unknown' && mine.length > 0) return false;
  const need = (k: WindowKind) =>
    [complexity, ...mine.map((r) => r.complexity ?? 'medium')].reduce(
      (sum, c) => sum + COMPLEXITY_MARGIN[c][k],
      0,
    );
  const fits = (left: number | null, reserve: number, k: WindowKind) =>
    left === null || left - need(k) >= reserve;
  return (
    fits(budget.weeklyRemaining, config.weeklyReserve, 'weekly') &&
    fits(budget.sessionRemaining, config.sessionReserve, 'session')
  );
}

export interface PickInput extends BudgetInput {
  complexity: KanbanComplexity;
  models: (provider: Provider) => readonly ProviderModelInfo[];
  running: readonly RunningTask[];
  /** Choix de l'utilisateur sur la carte : respecté, mais soumis au même quota. */
  provider?: Provider | null;
  model?: string | null;
  effort?: Effort | null;
  /** Travail déjà commencé : on reste dessus tant que son quota le permet. */
  resume?: { provider: Provider; model: string | null } | undefined;
}

export interface Pick {
  provider: Provider;
  model: string | null;
  effort: Effort | null;
}

/** OpenCode mélange abonnement, gratuit et API facturée : Lumy n'engage jamais de dépense. */
const usable = (provider: Provider, m: ProviderModelInfo): boolean =>
  provider === 'opencode'
    ? m.tier === 'go' || m.tier === 'free'
    : provider !== 'agy' || /gemini/i.test(m.id); // seul le groupe Gemini a un quota suivi ici

function effortFor(complexity: KanbanComplexity, model?: ProviderModelInfo): Effort | null {
  const wanted: Effort = complexity === 'small' ? 'low' : complexity === 'large' ? 'high' : 'medium';
  return model?.efforts?.includes(wanted) ? wanted : null;
}

/** Meilleur couple fournisseur + modèle pour une tâche, ou `null` si aucun quota ne le permet. */
export function pickTarget(input: PickInput): Pick | null {
  const { config, complexity, running } = input;
  const affordableWith = (provider: Provider, model?: ProviderModelInfo) => {
    const budget = budgetOf(provider, input, model);
    return affordable(budget, complexity, running, config) ? budget : null;
  };
  const infoOf = (provider: Provider, id: string | null): ProviderModelInfo | undefined =>
    id === null ? undefined : (input.models(provider).find((m) => m.id === id) ?? { id, label: id });

  const { resume } = input;
  if (
    resume &&
    (!input.provider || input.provider === resume.provider) &&
    (input.provider === resume.provider || config.providers.includes(resume.provider)) &&
    affordableWith(resume.provider, infoOf(resume.provider, resume.model))
  )
    return { ...resume, effort: input.effort ?? null };

  if (input.provider && input.model) {
    const info = infoOf(input.provider, input.model);
    return affordableWith(input.provider, info)
      ? {
          provider: input.provider,
          model: input.model,
          effort: input.effort ?? effortFor(complexity, info),
        }
      : null;
  }

  const candidates: Array<{ pick: Pick; rank: number; headroom: number }> = [];
  for (const provider of input.provider ? [input.provider] : config.providers) {
    const models = input.models(provider).filter((m) => usable(provider, m));
    const tried = new Set<ModelStrength>();
    for (const m of models) {
      const strength = strengthOf(m.id);
      if (tried.has(strength)) continue; // premier modèle abordable de chaque force
      const budget = affordableWith(provider, m);
      if (!budget) continue;
      tried.add(strength);
      candidates.push({
        pick: { provider, model: m.id, effort: input.effort ?? effortFor(complexity, m) },
        rank: PREFERENCE[complexity].indexOf(strength),
        // Quota inconnu en dernier ; sans abonnement à ménager, au milieu.
        headroom:
          budget.state === 'unlimited'
            ? 50
            : (budget.weeklyRemaining ?? (config.useAllQuota ? 0 : config.weeklyReserve)),
      });
    }
  }
  candidates.sort((a, b) => a.rank - b.rank || b.headroom - a.headroom);
  return candidates[0]?.pick ?? null;
}
