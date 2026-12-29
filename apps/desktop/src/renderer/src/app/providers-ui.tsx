import {
  customModelsFor,
  DEFAULT_MODELS_BY_PROVIDER,
  DEFAULT_SETTINGS,
  type AdapterCapabilities,
  type AppSettings,
  type ModelTier,
  type OpencodeModelFilter,
  type Provider,
  type ProviderModelInfo,
  type ProviderStatus,
} from '@lumio/protocol';
import type { SelectHintTone, SelectOption } from '@lumio/ui';
import { activeMachine } from '../remote/machine';
import { ModelLogo, ProviderLogo } from './BrandLogo';

export const PROVIDERS: readonly Provider[] = [
  'claude',
  'codex',
  'agy',
  'ollama',
  'opencode',
  'deepseek',
];

export const PROVIDER_INFO: Record<
  Provider,
  {
    name: string;
    vendor: string;
    short: string;
    dotClass: string;
    loginCommand: string;
    limitNote: string;
  }
> = {
  claude: {
    name: 'Claude',
    vendor: 'Anthropic',
    short: 'Claude',
    dotClass: 'bg-chat',
    loginCommand: 'claude login',
    limitNote: 'Permissions dynamiques, entrée en streaming, liste de modèles statique.',
  },
  codex: {
    name: 'ChatGPT',
    vendor: 'OpenAI',
    short: 'ChatGPT',
    dotClass: 'bg-ok',
    loginCommand: 'codex login',
    limitNote:
      'Permissions statiques (sandbox), pas d’entrée en streaming, liste de modèles statique.',
  },
  agy: {
    name: 'Gemini',
    vendor: 'Google',
    short: 'Gemini',
    dotClass: 'bg-code',
    loginCommand: 'agy',
    limitNote:
      'Permissions statiques en mode headless, liste de modèles dynamique, changement de modèle fixe par session.',
  },
  ollama: {
    name: 'Ollama',
    vendor: 'Local',
    short: 'Ollama',
    dotClass: 'bg-warn',
    loginCommand: 'ollama serve',
    limitNote:
      'Modèles 100 % locaux sans abonnement ni quota, liste dynamique. Disponible uniquement en local (pas sur serveur distant).',
  },
  opencode: {
    name: 'OpenCode',
    vendor: 'open source',
    short: 'OpenCode',
    dotClass: 'bg-accent',
    loginCommand: 'opencode auth login',
    limitNote:
      'Agent de code open source : abonnement OpenCode Go, modèles gratuits sans compte ou autres fournisseurs connectés. Catégories filtrables ci-dessous.',
  },
  deepseek: {
    name: 'DeepSeek',
    vendor: 'DeepSeek',
    short: 'DeepSeek',
    dotClass: 'bg-danger',
    loginCommand: 'Clé API DeepSeek',
    limitNote:
      'Piloté par OpenCode avec ta clé API DeepSeek (facturation au jeton chez DeepSeek, aucune limite d’abonnement). Permissions statiques.',
  },
};

export const FALLBACK_CAPABILITIES: Record<Provider, AdapterCapabilities> = {
  claude: {
    dynamicPermissions: true,
    staticPermissionsOnly: false,
    interrupt: true,
    resume: true,
    mcpInjection: true,
    streamingInput: true,
    dynamicModels: false,
    chatNoTools: true,
    switchModelMidSession: true,
    compact: true,
  },
  codex: {
    dynamicPermissions: false,
    staticPermissionsOnly: true,
    interrupt: true,
    resume: true,
    mcpInjection: true,
    streamingInput: false,
    dynamicModels: false,
    chatNoTools: false,
    switchModelMidSession: true,
    compact: false,
  },
  agy: {
    dynamicPermissions: false,
    staticPermissionsOnly: true,
    interrupt: true,
    resume: true,
    mcpInjection: true,
    streamingInput: true,
    dynamicModels: true,
    chatNoTools: false,
    switchModelMidSession: false,
    compact: false,
  },
  ollama: {
    dynamicPermissions: false,
    staticPermissionsOnly: true,
    interrupt: true,
    resume: true,
    mcpInjection: false,
    streamingInput: true,
    dynamicModels: true,
    chatNoTools: true,
    switchModelMidSession: true,
    compact: false,
  },
  opencode: {
    dynamicPermissions: false,
    staticPermissionsOnly: true,
    interrupt: true,
    resume: true,
    mcpInjection: true,
    streamingInput: false,
    dynamicModels: true,
    chatNoTools: false,
    switchModelMidSession: true,
    compact: false,
  },
  deepseek: {
    dynamicPermissions: false,
    staticPermissionsOnly: true,
    interrupt: true,
    resume: true,
    mcpInjection: true,
    streamingInput: false,
    dynamicModels: true,
    chatNoTools: false,
    switchModelMidSession: true,
    compact: false,
  },
};

export function capabilitiesOf(
  provider: Provider,
  providers: readonly ProviderStatus[],
): AdapterCapabilities {
  return (
    providers.find((p) => p.provider === provider)?.capabilities ?? FALLBACK_CAPABILITIES[provider]
  );
}

/**
 * Fournisseurs disponibles sur la machine affichée : Ollama est strictement réservé au PC local
 * (jamais proposé lorsque l'interface est branchée sur un serveur Lumio distant `--server`).
 */
export function availableProviders(providers?: readonly ProviderStatus[]): Provider[] {
  const isRemote = Boolean(activeMachine());
  const coreOmittedOllama =
    Boolean(providers && providers.length > 0) && !providers!.some((p) => p.provider === 'ollama');
  if (isRemote || coreOmittedOllama) {
    return PROVIDERS.filter((p) => p !== 'ollama');
  }
  return [...PROVIDERS];
}

export function opencodeModelTier(model: Pick<ProviderModelInfo, 'id' | 'tier'>): ModelTier {
  if (model.tier) return model.tier;
  if (model.id.startsWith('opencode-go/')) return 'go';
  if (model.id.startsWith('opencode/')) {
    const slug = model.id.slice('opencode/'.length);
    return /-free$/i.test(slug) || slug === 'big-pickle' ? 'free' : 'api';
  }
  return 'other';
}

export function filterOpencodeModels(
  models: readonly ProviderModelInfo[],
  filter: OpencodeModelFilter = DEFAULT_SETTINGS.opencodeModels,
): ProviderModelInfo[] {
  return models.filter((m) => filter[opencodeModelTier(m)]);
}

export function countOpencodeTiers(
  models: readonly ProviderModelInfo[],
): Record<ModelTier, number> {
  const counts: Record<ModelTier, number> = { go: 0, free: 0, api: 0, other: 0 };
  for (const m of models) counts[opencodeModelTier(m)] += 1;
  return counts;
}

function tierHintTone(tier: ModelTier | undefined): SelectHintTone {
  if (tier === 'go') return 'accent';
  if (tier === 'free') return 'ok';
  if (tier === 'api') return 'warn';
  return 'default';
}

/** Convertit une liste de modèles (ou choix regroupés) en options stylées pour `<Select>`. */
export function modelSelectOptions(
  items: ReadonlyArray<Pick<ProviderModelInfo, 'id' | 'label' | 'group' | 'badge' | 'tier'>>,
  provider?: Provider,
  /** Modèle enregistré : ajouté en tête s'il n'est plus dans la liste, pour ne jamais afficher un choix vide. */
  current?: string | null,
): SelectOption[] {
  const list =
    current && !items.some((m) => m.id === current)
      ? [{ id: current, label: current.split('/').at(-1) ?? current }, ...items]
      : items;
  return list.map((m: (typeof items)[number]) => ({
    value: m.id,
    label: m.label,
    icon: <ModelLogo model={m.id} provider={provider} />,
    ...(m.group ? { group: m.group } : {}),
    ...(m.badge ? { hint: m.badge, hintTone: tierHintTone(m.tier) } : {}),
  }));
}

/** Options de fournisseurs avec leur logo ; `vendor` ajoute l'éditeur en précision. */
export function providerSelectOptions(
  list: readonly Provider[],
  opts: { vendor?: boolean } = {},
): SelectOption[] {
  return list.map((p) => ({
    value: p,
    label: PROVIDER_INFO[p].name,
    icon: <ProviderLogo provider={p} />,
    ...(opts.vendor ? { hint: PROVIDER_INFO[p].vendor } : {}),
  }));
}

export function modelsForProvider(
  provider: Provider,
  providers: readonly ProviderStatus[],
  settings: AppSettings,
): ProviderModelInfo[] {
  const status = providers.find((p) => p.provider === provider);
  if (provider === 'opencode') {
    const filter = settings.opencodeModels ?? DEFAULT_SETTINGS.opencodeModels;
    const raw =
      status && status.models.length > 0 ? status.models : [...DEFAULT_MODELS_BY_PROVIDER.opencode];
    const filtered = filterOpencodeModels(raw, filter);
    if (filtered.length > 0) return filtered;
    const freeFallback = raw.filter((m) => opencodeModelTier(m) === 'free');
    return freeFallback.length > 0 ? freeFallback : [...DEFAULT_MODELS_BY_PROVIDER.opencode];
  }
  if (status && status.capabilities.dynamicModels && status.models.length > 0) {
    return status.models;
  }
  const custom = customModelsFor(provider, settings);
  if (custom) {
    const defaults = new Map(DEFAULT_MODELS_BY_PROVIDER[provider].map((m) => [m.id, m]));
    return custom.map((id) => defaults.get(id) ?? { id, label: id });
  }
  if (status && status.models.length > 0) return status.models;
  return [...DEFAULT_MODELS_BY_PROVIDER[provider]];
}

export function enabledProviderList(
  settings: AppSettings,
  providers?: readonly ProviderStatus[],
): Provider[] {
  const list = availableProviders(providers).filter(
    (p) => settings.enabledProviders?.[p] !== false,
  );
  return list.length > 0 ? list : ['claude'];
}

export function ProviderBadge({ provider }: { provider: Provider }) {
  const info = PROVIDER_INFO[provider];
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[11px] text-fg-2"
      data-testid="provider-badge"
      data-provider={provider}
    >
      <ProviderLogo provider={provider} />
      <span>{info.name}</span>
    </span>
  );
}
