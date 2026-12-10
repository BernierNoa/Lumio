import {
  DEFAULT_MODELS_BY_PROVIDER,
  type AdapterCapabilities,
  type AppSettings,
  type Provider,
  type ProviderModelInfo,
  type ProviderStatus,
} from '@lumio/protocol';
import { activeMachine } from '../remote/machine';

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
      'Agent de code open source : modèles gratuits sans compte, ou tes propres comptes (opencode auth login). Permissions statiques, liste de modèles dynamique.',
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

export function modelsForProvider(
  provider: Provider,
  providers: readonly ProviderStatus[],
  settings: AppSettings,
): ProviderModelInfo[] {
  const status = providers.find((p) => p.provider === provider);
  if (status && status.capabilities.dynamicModels && status.models.length > 0) {
    return status.models;
  }
  const custom = settings.customModels?.[provider];
  if (custom && custom.length > 0) {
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
      <span aria-hidden className={`size-2 rounded-full ${info.dotClass}`} />
      <span>{info.name}</span>
    </span>
  );
}
