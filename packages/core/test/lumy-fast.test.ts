import { describe, expect, it } from 'vitest';
import { DEFAULT_MODELS_BY_PROVIDER, type ProviderModelInfo } from '@lumio/protocol';
import { classifyLumyTurn, modelSupportsEffort, pickFastModel } from '../src/lumy-fast';

describe('classifyLumyTurn', () => {
  it('classifies greetings, short facts, translations, and math as simple_chat', () => {
    expect(classifyLumyTurn('Salut Lumy !')).toBe('simple_chat');
    expect(classifyLumyTurn('Quelle est la capitale du Japon ?')).toBe('simple_chat');
    expect(classifyLumyTurn('Traduis "good morning" en espagnol')).toBe('simple_chat');
    expect(classifyLumyTurn('Combien font 17 * 24 ?')).toBe('simple_chat');
    expect(classifyLumyTurn('Raconte-moi une blague courte', { voiceMode: true })).toBe('simple_chat');
  });

  it('classifies PC quick commands as simple_action', () => {
    expect(classifyLumyTurn('Baisse le volume à 30%')).toBe('simple_action');
    expect(classifyLumyTurn('Mets la musique en pause')).toBe('simple_action');
    expect(classifyLumyTurn('Ouvre Spotify')).toBe('simple_action');
    expect(classifyLumyTurn('Passe à la piste suivante')).toBe('simple_action');
    expect(classifyLumyTurn('Quelle est la batterie ?')).toBe('simple_action');
    expect(classifyLumyTurn('Coupe le son (mute)')).toBe('simple_action');
  });

  it('classifies media and attachments as complex', () => {
    expect(classifyLumyTurn('Regarde ça', { hasMedia: true })).toBe('complex');
    expect(classifyLumyTurn('Salut', { hasAttachments: true })).toBe('complex');
  });

  it('classifies long text or > 4 non-empty lines as complex', () => {
    expect(classifyLumyTurn('a'.repeat(281))).toBe('complex');
    expect(classifyLumyTurn('ligne 1\nligne 2\nligne 3\nligne 4\nligne 5')).toBe('complex');
    expect(classifyLumyTurn('ligne 1\n\nligne 2\n\nligne 3\nligne 4')).toBe('simple_chat');
  });

  it('classifies code blocks, file paths, and URLs as complex', () => {
    expect(classifyLumyTurn('```ts\nconst x = 1;\n```')).toBe('complex');
    expect(classifyLumyTurn('Regarde src/index.ts')).toBe('complex');
    expect(classifyLumyTurn('Ouvre C:\\Users\\test')).toBe('complex');
    expect(classifyLumyTurn('Va sur https://example.com')).toBe('complex');
  });

  it('classifies dev, scene, agent, memory, and deep analysis intents as complex (case & accent insensitive)', () => {
    expect(classifyLumyTurn('Corrige ce bug dans le repo')).toBe('complex');
    expect(classifyLumyTurn('Fais un git diff')).toBe('complex');
    expect(classifyLumyTurn('Projette une scène de télémétrie')).toBe('complex');
    expect(classifyLumyTurn('Montre-moi un schéma d’architecture')).toBe('complex');
    expect(classifyLumyTurn('Lance un sous-agent pour cette mission')).toBe('complex');
    expect(classifyLumyTurn('Souviens-toi que je préfère le thé')).toBe('complex');
    expect(classifyLumyTurn('Fais une analyse approfondie de ce sujet')).toBe('complex');
  });
});

describe('pickFastModel', () => {
  it('returns configuredFastModel when provided', () => {
    expect(pickFastModel('claude', undefined, '  custom-fast-model  ')).toBe('custom-fast-model');
    expect(pickFastModel('ollama', undefined, 'llama3.2:1b')).toBe('llama3.2:1b');
  });

  it('always returns null for ollama when no configuredFastModel is set', () => {
    const models: ProviderModelInfo[] = [{ id: 'qwen2.5:0.5b', label: 'Qwen 0.5B' }];
    expect(pickFastModel('ollama', models)).toBeNull();
    expect(pickFastModel('ollama')).toBeNull();
  });

  it('picks fast models from dynamic lists for all non-ollama providers', () => {
    expect(
      pickFastModel('claude', [
        { id: 'claude-opus-4', label: 'Opus 4' },
        { id: 'claude-haiku-4-5', label: 'Haiku 4.5' },
      ]),
    ).toBe('claude-haiku-4-5');

    expect(
      pickFastModel('codex', [
        { id: 'gpt-5.4', label: 'GPT-5.4' },
        { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini' },
      ]),
    ).toBe('gpt-5.4-mini');

    expect(
      pickFastModel('agy', [
        { id: 'gemini-3-pro', label: 'Pro' },
        { id: 'gemini-3-flash-low', label: 'Flash Low' },
      ]),
    ).toBe('gemini-3-flash-low');

    expect(
      pickFastModel('opencode', [
        { id: 'big-model', label: 'Big' },
        { id: 'gemini-flash-free', label: 'Flash Free' },
      ]),
    ).toBe('gemini-flash-free');

    expect(
      pickFastModel('deepseek', [
        { id: 'deepseek-reasoner', label: 'Reasoner' },
        { id: 'deepseek-chat', label: 'Chat' },
      ]),
    ).toBe('deepseek-chat');
  });

  it('falls back to DEFAULT_MODELS_BY_PROVIDER when availableModels is omitted', () => {
    for (const provider of ['claude', 'codex', 'agy', 'opencode', 'deepseek'] as const) {
      const picked = pickFastModel(provider);
      if (picked !== null) {
        expect(DEFAULT_MODELS_BY_PROVIDER[provider].some((m) => m.id === picked)).toBe(true);
      }
    }
  });
});

describe('modelSupportsEffort', () => {
  it('checks effort support against availableModels then DEFAULT_MODELS_BY_PROVIDER', () => {
    const custom: ProviderModelInfo[] = [
      { id: 'custom-model', label: 'Custom', efforts: ['low', 'high'] },
    ];
    expect(modelSupportsEffort('claude', 'custom-model', 'low', custom)).toBe(true);
    expect(modelSupportsEffort('claude', 'custom-model', 'max', custom)).toBe(false);
    expect(modelSupportsEffort('claude', null, 'low', custom)).toBe(false);

    const withEffort = DEFAULT_MODELS_BY_PROVIDER.claude.find((m) => m.efforts?.length);
    if (withEffort && withEffort.efforts?.length) {
      expect(modelSupportsEffort('claude', withEffort.id, withEffort.efforts[0]!)).toBe(true);
    }
  });
});
