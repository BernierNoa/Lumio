import {
  DEFAULT_MODELS_BY_PROVIDER,
  type Effort,
  type Provider,
  type ProviderModelInfo,
} from '@lumio/protocol';

export type LumyTurnTier = 'simple_chat' | 'simple_action' | 'complex';

export interface ClassifyLumyTurnOptions {
  hasMedia?: boolean;
  hasAttachments?: boolean;
  voiceMode?: boolean;
}

function normalizeForMatch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const CODE_OR_PATH_OR_URL_RE =
  /```|https?:\/\/|(?:^|\s)[a-zA-Z]:\\|(?:^|[\s"'`(])(?:src\/|[\w.-]+\.(?:tsx?|py|json)\b)/i;

const COMPLEX_PATTERNS: readonly RegExp[] = [
  // Tech / dev
  /\b(?:code|dev|git|repo|debug|bug|erreur|refactor|commit|push|pull request|pr|diff|branche|worktree|test|kanban|terminal|build|deploy|script|fichier|dossier|projet|compiler|lint|typecheck|sql|regex|algorithme)\b/,
  // Visualisation / scène / écran
  /\b(?:scene|visualisation|animation|projette|anime|schema|diagramme|visualise|simule|graphique|telemetrie|tableau de bord|dashboard|montre-moi|regarde mon ecran|capture|ecran|html|canvas|svg)\b/,
  // Agents / workflows / mémoire
  /\b(?:agent|workflow|routine|mission|orchestrat\w*|sous-agent|artefact|artifact|espace|cron|mcp|skill|navigateur|browser|memoire|souviens-toi|rappelle-toi|oublie|note ca|enregistre)\b/,
  // Analyse / rédaction longue
  /\b(?:analyse approfondie|compare|strategie|plan detaille|architecture|concois|redige|ecris un|explique en detail|audit|recherche approfondie|resume ce)\b/,
];

const SIMPLE_ACTION_PATTERNS: readonly RegExp[] = [
  /\b(?:son|volume|muet|mute|luminosite|musique|pause|play|reprendre|piste|chanson|suivante|precedente|spotify|youtube|lance|ouvre|ferme la fenetre|fenetre|verrouille|veille|presse-papiers|clipboard|tape|batterie)\b/,
];

/**
 * Classifie un tour Lumy de façon pure, déterministe et sans latence (<0.1ms).
 */
export function classifyLumyTurn(
  input: string,
  opts?: ClassifyLumyTurnOptions,
): LumyTurnTier {
  if (opts?.hasMedia || opts?.hasAttachments) {
    return 'complex';
  }

  const text = input.trim();
  if (text.length > 280) {
    return 'complex';
  }

  const nonEmptyLines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (nonEmptyLines.length > 4) {
    return 'complex';
  }

  if (CODE_OR_PATH_OR_URL_RE.test(text)) {
    return 'complex';
  }

  const normalized = normalizeForMatch(text);
  for (const pattern of COMPLEX_PATTERNS) {
    if (pattern.test(normalized)) {
      return 'complex';
    }
  }

  for (const pattern of SIMPLE_ACTION_PATTERNS) {
    if (pattern.test(normalized)) {
      return 'simple_action';
    }
  }

  return 'simple_chat';
}

const FAST_MODEL_PREFERENCES: Record<Exclude<Provider, 'ollama'>, readonly RegExp[]> = {
  claude: [/haiku/i, /sonnet/i],
  codex: [/mini/i, /nano/i, /spark/i],
  agy: [/flash.*low|hydrogen.*low/i, /low/i, /flash/i],
  opencode: [/flash/i, /haiku/i, /mini/i, /nano/i],
  deepseek: [/flash/i, /chat/i],
};

/**
 * Sélectionne le modèle le plus rapide pour un fournisseur donné.
 * Retourne `null` pour `ollama` (afin de ne pas décharger le modèle local en VRAM)
 * ou si aucun modèle rapide distinct n'est trouvé.
 */
export function pickFastModel(
  provider: Provider,
  availableModels?: readonly ProviderModelInfo[],
  configuredFastModel?: string | null,
): string | null {
  const configured = configuredFastModel?.trim();
  if (configured) {
    return configured;
  }

  if (provider === 'ollama') {
    return null;
  }

  const candidates = availableModels?.length
    ? availableModels
    : DEFAULT_MODELS_BY_PROVIDER[provider];

  const patterns = FAST_MODEL_PREFERENCES[provider];
  for (const pattern of patterns) {
    const match = candidates.find((m) => pattern.test(m.id) || pattern.test(m.label));
    if (match) {
      return match.id;
    }
  }

  return null;
}

/**
 * Vérifie si un modèle supporte un niveau d'effort donné.
 */
export function modelSupportsEffort(
  provider: Provider,
  modelId: string | null,
  effort: Effort,
  availableModels?: readonly ProviderModelInfo[],
): boolean {
  if (!modelId) {
    return false;
  }
  const info =
    availableModels?.find((m) => m.id === modelId) ??
    DEFAULT_MODELS_BY_PROVIDER[provider].find((m) => m.id === modelId);
  return Boolean(info?.efforts?.includes(effort));
}
