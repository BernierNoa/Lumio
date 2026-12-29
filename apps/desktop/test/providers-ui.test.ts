// @vitest-environment jsdom
import { DEFAULT_MODELS_BY_PROVIDER, DEFAULT_SETTINGS, type ProviderStatus } from '@lumio/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FALLBACK_CAPABILITIES,
  availableProviders,
  countOpencodeTiers,
  enabledProviderList,
  filterOpencodeModels,
  modelSelectOptions,
  modelsForProvider,
} from '../src/renderer/src/app/providers-ui';
import { setActiveMachine } from '../src/renderer/src/remote/machine';

const makeStatus = (
  provider: ProviderStatus['provider'],
  models: ProviderStatus['models'] = [],
): ProviderStatus => ({
  provider,
  state: 'ok',
  loginCommand: provider === 'ollama' ? 'ollama serve' : `${provider} login`,
  capabilities: FALLBACK_CAPABILITIES[provider],
  models,
});

afterEach(() => {
  setActiveMachine(null);
});

describe('providers-ui — disponibilité d’Ollama local vs serveur distant', () => {
  it('inclut Ollama en local lorsque le cœur l’expose ou avant chargement', () => {
    setActiveMachine(null);
    expect(availableProviders()).toEqual([
      'claude',
      'codex',
      'agy',
      'ollama',
      'opencode',
      'deepseek',
    ]);
    expect(
      availableProviders([
        makeStatus('claude'),
        makeStatus('codex'),
        makeStatus('agy'),
        makeStatus('ollama'),
      ]),
    ).toEqual(['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek']);
    expect(enabledProviderList(DEFAULT_SETTINGS)).toEqual([
      'claude',
      'codex',
      'agy',
      'ollama',
      'opencode',
      'deepseek',
    ]);
  });

  it('exclut strictement Ollama lorsqu’un serveur distant est actif (lumio-server)', () => {
    setActiveMachine('vps-prod');
    const allFour = [
      makeStatus('claude'),
      makeStatus('codex'),
      makeStatus('agy'),
      makeStatus('ollama'),
    ];
    expect(availableProviders()).toEqual(['claude', 'codex', 'agy', 'opencode', 'deepseek']);
    expect(availableProviders(allFour)).toEqual(['claude', 'codex', 'agy', 'opencode', 'deepseek']);
    expect(enabledProviderList(DEFAULT_SETTINGS, allFour)).toEqual([
      'claude',
      'codex',
      'agy',
      'opencode',
      'deepseek',
    ]);
  });

  it('exclut Ollama dès que providers.status du cœur l’omet', () => {
    setActiveMachine(null);
    const serverThree = [makeStatus('claude'), makeStatus('codex'), makeStatus('agy')];
    expect(availableProviders(serverThree)).toEqual([
      'claude',
      'codex',
      'agy',
      'opencode',
      'deepseek',
    ]);
    expect(enabledProviderList(DEFAULT_SETTINGS, serverThree)).toEqual([
      'claude',
      'codex',
      'agy',
      'opencode',
      'deepseek',
    ]);
  });

  it('résout dynamiquement les modèles Ollama détectés puis se replie sur la liste par défaut', () => {
    const dynamicModels = [{ id: 'qwen2.5-coder:14b', label: 'qwen2.5-coder:14b (14B)' }];
    const withModels = [makeStatus('ollama', dynamicModels)];
    expect(modelsForProvider('ollama', withModels, DEFAULT_SETTINGS)).toEqual(dynamicModels);
    expect(modelsForProvider('ollama', [], DEFAULT_SETTINGS)).toEqual([
      ...DEFAULT_MODELS_BY_PROVIDER.ollama,
    ]);
  });

  it('filtre les modèles OpenCode par catégorie (Go + gratuits par défaut, API masquée)', () => {
    const catalog = [
      {
        id: 'opencode-go/claude-haiku-5-5',
        label: 'Claude Haiku 5.5',
        group: 'OpenCode Go',
        badge: 'Go',
        tier: 'go' as const,
      },
      {
        id: 'opencode/big-pickle',
        label: 'Big Pickle',
        group: 'Modèles gratuits',
        badge: 'Gratuit',
        tier: 'free' as const,
      },
      {
        id: 'opencode/claude-opus-5-5',
        label: 'Claude Opus 5.5',
        group: 'OpenCode API',
        badge: 'API',
        tier: 'api' as const,
      },
      {
        id: 'anthropic/claude-sonnet-4-6',
        label: 'Claude Sonnet 4.6',
        group: 'Anthropic',
        badge: 'Anthropic',
        tier: 'other' as const,
      },
    ];
    expect(countOpencodeTiers(catalog)).toEqual({ go: 1, free: 1, api: 1, other: 1 });
    expect(filterOpencodeModels(catalog).map((m) => m.id)).toEqual([
      'opencode-go/claude-haiku-5-5',
      'opencode/big-pickle',
    ]);

    const status = [makeStatus('opencode', catalog)];
    expect(modelsForProvider('opencode', status, DEFAULT_SETTINGS).map((m) => m.id)).toEqual([
      'opencode-go/claude-haiku-5-5',
      'opencode/big-pickle',
    ]);

    // Activation de l'API payante dans les réglages → les modèles API apparaissent instantanément
    const withApi = {
      ...DEFAULT_SETTINGS,
      opencodeModels: { go: true, free: true, api: true, other: false },
    };
    expect(modelsForProvider('opencode', status, withApi).map((m) => m.id)).toEqual([
      'opencode-go/claude-haiku-5-5',
      'opencode/big-pickle',
      'opencode/claude-opus-5-5',
    ]);

    // Aucune catégorie active → repli propre sur les modèles gratuits (sélecteur jamais vide)
    const noneEnabled = {
      ...DEFAULT_SETTINGS,
      opencodeModels: { go: false, free: false, api: false, other: false },
    };
    expect(modelsForProvider('opencode', status, noneEnabled).map((m) => m.id)).toEqual([
      'opencode/big-pickle',
    ]);

    expect(modelSelectOptions(catalog.slice(0, 3))).toMatchObject([
      {
        value: 'opencode-go/claude-haiku-5-5',
        label: 'Claude Haiku 5.5',
        group: 'OpenCode Go',
        hint: 'Go',
        hintTone: 'accent',
      },
      {
        value: 'opencode/big-pickle',
        label: 'Big Pickle',
        group: 'Modèles gratuits',
        hint: 'Gratuit',
        hintTone: 'ok',
      },
      {
        value: 'opencode/claude-opus-5-5',
        label: 'Claude Opus 5.5',
        group: 'OpenCode API',
        hint: 'API',
        hintTone: 'warn',
      },
    ]);
  });
});
