import { EFFORT_ORDER, type Effort, type ModelTier, type ProviderModelInfo } from '@lumio/protocol';

export const EFFORT_LABEL: Record<Effort, string> = {
  low: 'Faible',
  medium: 'Moyen',
  high: 'Élevé',
  xhigh: 'Très élevé',
  max: 'Maximum',
};

const rank = (e: Effort) => EFFORT_ORDER.indexOf(e);
const ID_SUFFIX = /^(.+?)[-_](low|medium|high|xhigh|max)$/i;
const LABEL_SUFFIX = /^(.*\S)\s+\((low|medium|high|xhigh|max)\)$/i;

/** Un choix de la liste des modèles : un modèle seul, ou une famille dont l'effort est une variante (Gemini). */
export interface ModelChoice {
  /** Identifiant du modèle représentant le choix (variante « moyen » pour une famille). */
  id: string;
  label: string;
  /** Variantes d'une famille, de la moins à la plus poussée. */
  variants?: Array<{ effort: Effort; id: string }>;
  /** Niveaux réglables par paramètre (Claude, Codex, OpenCode). */
  efforts?: readonly Effort[];
  /** Groupe visuel (ex. « OpenCode Go », « Modèles gratuits »). */
  group?: string;
  /** Badge court affiché en regard du modèle. */
  badge?: string;
  /** Catégorie source OpenCode. */
  tier?: ModelTier;
}

/** Regroupe les variantes « (Low) / (High) » d'un même modèle ; laisse les autres telles quelles. */
export function groupModels(models: readonly ProviderModelInfo[]): ModelChoice[] {
  const families = new Map<string, Array<{ m: ProviderModelInfo; effort: Effort; name: string }>>();
  for (const m of models) {
    const byId = ID_SUFFIX.exec(m.id);
    const byLabel = LABEL_SUFFIX.exec(m.label);
    if (m.efforts || !byId || !byLabel) continue;
    const key = byId[1]!.toLowerCase();
    const list = families.get(key) ?? [];
    list.push({ m, effort: byId[2]!.toLowerCase() as Effort, name: byLabel[1]! });
    families.set(key, list);
  }
  const out: ModelChoice[] = [];
  const done = new Set<string>();
  for (const m of models) {
    const byId = ID_SUFFIX.exec(m.id);
    const key = byId?.[1]?.toLowerCase();
    const fam = key ? families.get(key) : undefined;
    if (fam && fam.length > 1 && key) {
      if (done.has(key)) continue;
      done.add(key);
      const variants = fam
        .map((f) => ({ effort: f.effort, id: f.m.id }))
        .sort((a, b) => rank(a.effort) - rank(b.effort));
      const rep = variants.find((v) => v.effort === 'medium') ?? variants[0]!;
      out.push({ id: rep.id, label: fam[0]!.name, variants });
    } else {
      out.push({
        id: m.id,
        label: m.label,
        ...(m.efforts?.length ? { efforts: m.efforts } : {}),
        ...(m.group ? { group: m.group } : {}),
        ...(m.badge ? { badge: m.badge } : {}),
        ...(m.tier ? { tier: m.tier } : {}),
      });
    }
  }
  return out;
}

/** Choix qui contient ce modèle (un modèle d'une famille est retrouvé par n'importe laquelle de ses variantes). */
export function choiceOf(
  choices: readonly ModelChoice[],
  modelId: string,
): ModelChoice | undefined {
  return choices.find((c) => c.id === modelId || c.variants?.some((v) => v.id === modelId));
}

export interface EffortControl {
  stops: Array<{ value: Effort; label: string }>;
  current: Effort;
  /** Applique un niveau : soit un autre modèle (variante), soit un paramètre d'effort. */
  apply: (e: Effort) => { model: string } | { effort: Effort };
}

/** Réglage d'effort disponible pour ce modèle, ou null s'il n'y en a pas. */
export function effortControl(
  choices: readonly ModelChoice[],
  modelId: string,
  effort: Effort | null | undefined,
): EffortControl | null {
  const c = choiceOf(choices, modelId);
  if (!c) return null;
  if (c.variants) {
    const cur = c.variants.find((v) => v.id === modelId)?.effort ?? 'medium';
    return {
      stops: c.variants.map((v) => ({ value: v.effort, label: EFFORT_LABEL[v.effort] })),
      current: cur,
      apply: (e) => ({ model: c.variants!.find((v) => v.effort === e)?.id ?? modelId }),
    };
  }
  if (c.efforts && c.efforts.length > 1) {
    const levels = [...c.efforts].sort((a, b) => rank(a) - rank(b));
    const fallback = levels.includes('medium') ? 'medium' : levels[0]!;
    return {
      stops: levels.map((e) => ({ value: e, label: EFFORT_LABEL[e] })),
      current: effort && levels.includes(effort) ? effort : fallback,
      apply: (e) => ({ effort: e }),
    };
  }
  return null;
}
