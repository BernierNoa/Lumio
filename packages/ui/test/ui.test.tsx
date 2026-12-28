// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Button,
  THEME_LIST,
  Tabs,
  Tooltip,
  contrastRatio,
  getTheme,
  isThemeId,
  resolveThemeId,
  tokens,
} from '../src/index';

describe('@lumio/ui — contrastes (≥ 4.5:1, PLAN §4)', () => {
  for (const theme of THEME_LIST) {
    const t = theme.tokens;
    const pairs: Array<[string, string, string]> = [
      ['texte / fond', t.fg, t.bg],
      ['texte / panneau', t.fg, t.panel3],
      ['texte secondaire / fond', t.fg2, t.bg],
      ['texte secondaire / panneau', t.fg2, t.panel3],
      ['accent chat / fond', t.chat, t.bg],
      ['accent code / fond', t.code, t.bg],
      ['danger / fond', t.danger, t.bg],
      ['avertissement / fond', t.warn, t.bg],
      ['danger / panneau', t.danger, t.panel],
      ['ok / fond', t.ok, t.bg],
      ['ok / panneau', t.ok, t.panel],
      ['avertissement / panneau', t.warn, t.panel],
      ['texte secondaire / panneau 2', t.fg2, t.panel2],
      ['accent chat / panneau', t.chat, t.panel],
      ['accent code / panneau', t.code, t.panel],
      ['texte bouton / bouton chat', t.ink, t.chatBtn],
      ['texte bouton / bouton code', t.ink, t.codeBtn],
    ];
    describe(`thème « ${theme.name} » (${theme.id})`, () => {
      it.each(pairs)('%s', (_n, a, b) => {
        expect(contrastRatio(a, b)).toBeGreaterThanOrEqual(4.5);
      });
    });
  }

  it('tokens par défaut = thème Atelier Lumina et tous les tokens couleur sont des hex valides', () => {
    expect(tokens.bg).toBe('#11141B');
    for (const theme of THEME_LIST) {
      const { shadowCard, ...colors } = theme.tokens;
      expect(shadowCard.length).toBeGreaterThan(0);
      for (const hex of Object.values(colors)) {
        expect(hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
      }
    }
  });

  it('tous les thèmes respectent WCAG AA (texte >= 4.5:1 sur surfaces et boutons)', () => {
    for (const t of THEME_LIST) {
      const c = t.tokens;
      for (const surface of [c.bg, c.panel, c.panel2, c.panel3]) {
        expect(contrastRatio(c.fg, surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(c.fg2, surface)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(c.ink, c.chatBtn)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.ink, c.codeBtn)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.chat, c.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.code, c.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.danger, c.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.warn, c.bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.ok, c.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('résolution du thème (dont system clair/sombre) et validation', () => {
    expect(resolveThemeId('system', true)).toBe('neon');
    expect(resolveThemeId('system', false)).toBe('editorial');
    expect(resolveThemeId('aurora', false)).toBe('aurora');
    expect(getTheme('paper').scheme).toBe('light');
    expect(isThemeId('mocha')).toBe(true);
    expect(isThemeId('system')).toBe(true);
    expect(isThemeId('obsidian')).toBe(false);
    expect(isThemeId('inconnu')).toBe(false);
    expect(isThemeId(42)).toBe(false);
  });
});

describe('@lumio/ui — composants', () => {
  it('Button est un vrai <button type="button">', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Ok</Button>);
    const b = screen.getByRole('button', { name: 'Ok' });
    expect(b).toHaveAttribute('type', 'button');
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('Tabs navigue aux flèches', () => {
    function Demo() {
      const [v, setV] = useState('a');
      return (
        <Tabs
          items={[
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B' },
          ]}
          value={v}
          onChange={setV}
        />
      );
    }
    render(<Demo />);
    fireEvent.keyDown(screen.getByRole('tab', { name: 'A' }), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'B' })).toHaveAttribute('aria-selected', 'true');
  });

  it('Tooltip apparaît au focus et se ferme avec Échap', () => {
    render(
      <Tooltip content="Aide">
        <button type="button">x</button>
      </Tooltip>,
    );
    fireEvent.focus(screen.getByRole('button'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Aide');
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('Tabs affiche le libellé court, une pastille colorée et un testId', () => {
    render(
      <Tabs
        items={[
          {
            id: 'a',
            label: 'Activité',
            shortLabel: 'Act.',
            badge: 3,
            badgeTone: 'accent',
            testId: 'tab-activity',
            icon: <svg data-testid="tab-icon" />,
          },
          { id: 'b', label: 'Espaces', badge: 0 },
        ]}
        value="a"
        onChange={() => {}}
      />,
    );
    const tab = screen.getByTestId('tab-activity');
    expect(tab).toHaveAttribute('role', 'tab');
    expect(screen.getByTestId('tab-icon')).toBeInTheDocument();
    expect(tab.querySelector('.sm\\:hidden')).toHaveTextContent('Act.');
    const pill = screen.getByText('3');
    expect(pill.className).toContain('text-accent');
    expect(pill.className).toContain('bg-accent/20');
    // un compteur à 0 n'affiche pas de pastille
    expect(screen.getByRole('tab', { name: /Espaces/ }).querySelector('span.rounded-full')).toBeNull();
  });

  it('Tabs applique le ton « warn » à la pastille', () => {
    render(
      <Tabs
        items={[{ id: 'x', label: 'Validations', badge: 2, badgeTone: 'warn' }]}
        value="x"
        onChange={() => {}}
      />,
    );
    expect(screen.getByText('2').className).toContain('text-warn');
  });
});
