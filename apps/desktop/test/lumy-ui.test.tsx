// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LumyOrb } from '../src/renderer/src/lumy/LumyOrb';
import { LumySwitch } from '../src/renderer/src/lumy/lumy-shared';

describe('LumyOrb', () => {
  const styles = ['orb', 'spark', 'prism', 'halo'] as const;

  it.each(styles)('rend le style « %s » avec un SVG et un libellé d’état', (style) => {
    const { container, unmount } = render(<LumyOrb style={style} status="idle" />);
    const orb = screen.getByTestId('lumy-orb');
    expect(orb).toHaveAttribute('role', 'img');
    expect(orb).toHaveAttribute('aria-label', 'Lumy — En veille');
    expect(orb).toHaveAttribute('data-status', 'idle');
    expect(container.querySelector('svg')).not.toBeNull();
    unmount();
  });

  it('applique la taille xs (size-6 pour la boîte, size-1.5 pour le point)', () => {
    const { container } = render(<LumyOrb style="orb" status="idle" size="xs" />);
    expect(screen.getByTestId('lumy-orb').className).toContain('size-6');
    expect(container.querySelector('.size-1\\.5')).not.toBeNull();
  });

  it('masque le point de statut avec showDot={false}', () => {
    const { container, rerender } = render(<LumyOrb style="orb" status="working" />);
    expect(container.querySelector('.border-panel')).not.toBeNull();
    rerender(<LumyOrb style="orb" status="working" showDot={false} />);
    expect(container.querySelector('.border-panel')).toBeNull();
  });

  it('génère des identifiants de gradients SVG uniques quand plusieurs orbes sont montées', () => {
    const { container } = render(
      <>
        <LumyOrb style="orb" status="idle" />
        <LumyOrb style="orb" status="working" />
        <LumyOrb style="spark" status="waiting_approval" />
      </>,
    );
    const ids = Array.from(container.querySelectorAll('linearGradient, radialGradient')).map(
      (el) => el.getAttribute('id') ?? '',
    );
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('LumySwitch', () => {
  it('expose role="switch" et aria-checked reflétant la valeur', () => {
    const { rerender } = render(
      <LumySwitch checked={false} onChange={() => {}} label="Notifications" />,
    );
    const sw = screen.getByRole('switch', { name: 'Notifications' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    rerender(<LumySwitch checked onChange={() => {}} label="Notifications" />);
    expect(screen.getByRole('switch', { name: 'Notifications' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('bascule la valeur au clic (onChange reçoit la valeur inverse)', () => {
    const onChange = vi.fn();
    render(<LumySwitch checked={false} onChange={onChange} ariaLabel="Auto" testId="sw" />);
    fireEvent.click(screen.getByTestId('sw'));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('mode compact : bouton inline sans largeur pleine', () => {
    render(
      <LumySwitch checked onChange={() => {}} label="Actif" compact testId="compact" />,
    );
    const sw = screen.getByTestId('compact');
    expect(sw).toHaveAttribute('role', 'switch');
    expect(sw.className).toContain('min-h-10');
    expect(sw.className).not.toContain('w-full');
    expect(sw).toHaveTextContent('Actif');
  });

  it('mode disabled : bouton désactivé et clic sans effet', () => {
    const onChange = vi.fn();
    render(
      <LumySwitch checked={false} onChange={onChange} label="Verrouillé" disabled testId="off" />,
    );
    const sw = screen.getByTestId('off');
    expect(sw).toBeDisabled();
    fireEvent.click(sw);
    expect(onChange).not.toHaveBeenCalled();
  });
});
