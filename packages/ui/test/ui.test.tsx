// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, Tabs, Tooltip, contrastRatio, tokens } from '../src/index';

describe('@lumio/ui — contrastes (≥ 4.5:1, PLAN §4)', () => {
  const pairs: Array<[string, string, string]> = [
    ['texte / fond', tokens.fg, tokens.bg],
    ['texte / panneau', tokens.fg, tokens.panel3],
    ['texte secondaire / fond', tokens.fg2, tokens.bg],
    ['texte secondaire / panneau', tokens.fg2, tokens.panel3],
    ['accent chat / fond', tokens.chat, tokens.bg],
    ['accent code / fond', tokens.code, tokens.bg],
    ['danger / fond', tokens.danger, tokens.bg],
    ['avertissement / fond', tokens.warn, tokens.bg],
    ['danger / panneau', tokens.danger, tokens.panel],
    ['ok / fond', tokens.ok, tokens.bg],
    ['ok / panneau', tokens.ok, tokens.panel],
    ['avertissement / panneau', tokens.warn, tokens.panel],
    ['texte secondaire / panneau 2', tokens.fg2, tokens.panel2],
    ['accent chat / panneau', tokens.chat, tokens.panel],
    ['accent code / panneau', tokens.code, tokens.panel],
    ['texte bouton / bouton chat', tokens.ink, tokens.chatBtn],
    ['texte bouton / bouton code', tokens.ink, tokens.codeBtn],
  ];
  it.each(pairs)('%s', (_n, a, b) => {
    expect(contrastRatio(a, b)).toBeGreaterThanOrEqual(4.5);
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
});
