import type { ProviderModelInfo } from '@lumio/protocol';
import { DEFAULT_MODELS_BY_PROVIDER } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import { artifactKind, htmlDocument, HTML_CSP } from '../src/renderer/src/chat/ArtifactBlock';
import { choiceOf, effortControl, groupModels } from '../src/renderer/src/chat/effort';

describe('barre d’effort', () => {
  it('Gemini : les variantes (Medium/High) deviennent une seule famille avec un effort', () => {
    const choices = groupModels(DEFAULT_MODELS_BY_PROVIDER.agy);
    expect(choices.map((c) => c.label)).toEqual(['Gemini 4 Neon', 'Gemini 3.8 Flash']);
    const ctl = effortControl(choices, 'gemini-4-neon-high', null)!;
    expect(ctl.stops.map((s) => s.value)).toEqual(['medium', 'high']);
    expect(ctl.current).toBe('high');
    expect(ctl.apply('medium')).toEqual({ model: 'gemini-4-neon-medium' });
    // Flash : de faible à moyen
    const flash = effortControl(choices, 'gemini-3.8-flash-low', null)!;
    expect(flash.stops.map((s) => s.value)).toEqual(['low', 'medium']);
    expect(choiceOf(choices, 'gemini-3.8-flash-low')?.label).toBe('Gemini 3.8 Flash');
  });

  it('Claude et Codex : effort par paramètre, moyen par défaut', () => {
    const claude = groupModels(DEFAULT_MODELS_BY_PROVIDER.claude);
    const ctl = effortControl(claude, 'claude-sonnet-5-5', null)!;
    expect(ctl.stops.map((s) => s.label)).toEqual(['Faible', 'Moyen', 'Élevé']);
    expect(ctl.current).toBe('medium');
    expect(effortControl(claude, 'claude-sonnet-5-5', 'high')!.current).toBe('high');
    expect(ctl.apply('low')).toEqual({ effort: 'low' });
    // Haiku : pas de réglage
    expect(effortControl(claude, 'claude-haiku-5-5', null)).toBeNull();
    expect(effortControl(groupModels(DEFAULT_MODELS_BY_PROVIDER.codex), 'o3', null)).not.toBeNull();
  });

  it('un modèle sans variante reste seul, un libellé sans niveau n’est pas groupé', () => {
    const m: ProviderModelInfo[] = [
      { id: 'x-high', label: 'X' },
      { id: 'y', label: 'Y' },
    ];
    expect(groupModels(m)).toHaveLength(2);
    expect(effortControl(groupModels(m), 'y', null)).toBeNull();
  });
});

describe('aperçu des blocs de code', () => {
  it('reconnaît html / svg / markdown', () => {
    expect(artifactKind('html')).toBe('html');
    expect(artifactKind('SVG')).toBe('html');
    expect(artifactKind('md')).toBe('markdown');
    expect(artifactKind('ts')).toBeNull();
    expect(artifactKind(undefined)).toBeNull();
  });

  it('un fragment est encadré, un document garde son contenu ; le CSP vient toujours en premier', () => {
    const frag = htmlDocument('<p>a</p>', 'html');
    expect(frag).toContain(HTML_CSP);
    expect(frag.indexOf('Content-Security-Policy')).toBeLessThan(frag.indexOf('<p>a</p>'));
    const full = htmlDocument('<!doctype html><html><body>x</body></html>', 'html');
    expect(full.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(htmlDocument('<svg></svg>', undefined)).toContain('<body><svg>');
    expect(HTML_CSP).not.toContain('connect-src');
  });
});
