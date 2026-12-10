// @vitest-environment jsdom
import { DEFAULT_MODELS_BY_PROVIDER, DEFAULT_SETTINGS, type ProviderStatus } from '@lumio/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FALLBACK_CAPABILITIES,
  availableProviders,
  enabledProviderList,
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
});
