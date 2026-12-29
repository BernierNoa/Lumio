// @vitest-environment jsdom
import { DEFAULT_MODELS_BY_PROVIDER } from '@lumio/protocol';
import { fireEvent, render, screen } from '@testing-library/react';
import { Select } from '@lumio/ui';
import { describe, expect, it, vi } from 'vitest';
import { BRAND_ASSETS, PROVIDER_BRAND, brandOfModel } from '../src/renderer/src/app/brands';
import { PROVIDERS, modelSelectOptions } from '../src/renderer/src/app/providers-ui';

describe('logos des modèles', () => {
  it.each([
    ['claude-opus-5-6', 'claude'],
    ['opencode-go/deepseek-v4.1-flash', 'deepseek'],
    ['opencode-go/gpt-6-luna', 'openai'],
    ['o3', 'openai'],
    ['opencode-go/glm-5.4', 'zai'],
    ['opencode-go/kimi-k3.1-pro', 'kimi'],
    ['opencode-go/qwen3.8-max', 'qwen'],
    ['opencode-go/minimax-m4', 'minimax'],
    ['opencode-go/grok-4.7', 'grok'],
    ['opencode-go/mimo-v2.6-pro', 'xiaomimimo'],
    ['opencode-go/hy4-flash', 'hunyuan'],
    ['opencode-go/longcat-2.5', 'longcat'],
    ['opencode-go/muse-ember-1.1', 'muse'],
    ['opencode-go/step-5', 'stepfun'],
    ['opencode/nemotron-3.5-super-vl', 'nvidia'],
    ['opencode/amazon-ergo-1.0', 'nova'],
    ['opencode/mistral-large-4', 'mistral'],
    ['gemini-4-neon-high', 'gemini'],
    ['gemma3:12b', 'gemma'],
    ['llama3.3:70b', 'meta'],
  ])('%s → %s', (model, brand) => {
    expect(brandOfModel(model)).toBe(brand);
    expect(BRAND_ASSETS.has(brand)).toBe(true);
  });

  it('garde visible un modèle enregistré qui a quitté le catalogue', () => {
    const options = modelSelectOptions(
      [{ id: 'a', label: 'A' }],
      'opencode',
      'opencode-go/kimi-k2',
    );
    expect(options.map((o) => [o.value, o.label])).toEqual([
      ['opencode-go/kimi-k2', 'kimi-k2'],
      ['a', 'A'],
    ]);
    expect(modelSelectOptions([{ id: 'a', label: 'A' }], 'opencode', 'a')).toHaveLength(1);
  });

  it('modèle inconnu : logo du fournisseur, sans deviner', () => {
    expect(brandOfModel('opencode-go/subq-savant-1.5', 'opencode')).toBe('opencode');
    expect(brandOfModel('opencode/big-pickle', 'opencode')).toBe('opencode');
    expect(brandOfModel(null, 'agy')).toBe('gemini');
    expect(brandOfModel('inconnu')).toBeNull();
  });

  it('chaque fournisseur et chaque modèle par défaut a un logo', () => {
    for (const p of PROVIDERS) {
      expect(BRAND_ASSETS.has(PROVIDER_BRAND[p])).toBe(true);
      for (const m of DEFAULT_MODELS_BY_PROVIDER[p])
        expect(BRAND_ASSETS.has(brandOfModel(m.id, p) ?? '')).toBe(true);
    }
  });

  it('le sélecteur affiche le logo du modèle choisi et celui de chaque option', () => {
    render(
      <Select
        ariaLabel="Modèle"
        testId="m"
        value="opencode-go/kimi-k3"
        options={modelSelectOptions(
          [
            { id: 'opencode-go/kimi-k3', label: 'Kimi K3' },
            { id: 'opencode-go/glm-5.4', label: 'GLM-5.4' },
          ],
          'opencode',
        )}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId('m').querySelector('[data-brand="kimi"]')).not.toBeNull();
    fireEvent.click(screen.getByTestId('m'));
    expect(screen.getByRole('listbox').querySelector('[data-brand="zai"]')).not.toBeNull();
  });
});
