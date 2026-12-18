// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { Select } from '@lumio/ui';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MASTER_DETAIL,
  openMobileDetail,
  paneClasses,
  setMobilePane,
  touchKeyboard,
  useIsMobile,
  useMobilePane,
  useOpenDetailOn,
} from '../src/renderer/src/shell/mobile';

function mockMatchMedia(matches: (q: string) => boolean) {
  const listeners = new Set<() => void>();
  window.matchMedia = vi.fn((query: string) => ({
    get matches() {
      return matches(query);
    },
    media: query,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  })) as unknown as typeof window.matchMedia;
  return () => listeners.forEach((l) => l());
}

function Pane({ route }: { route: 'chat' | 'code' }) {
  return <span data-testid={`pane-${route}`}>{useMobilePane(route)}</span>;
}

describe('mise en page mobile', () => {
  beforeEach(() => {
    act(() => {
      setMobilePane('chat', 'list');
      setMobilePane('code', 'list');
    });
  });

  it('chaque page garde sa colonne affichée (liste par défaut)', () => {
    render(
      <>
        <Pane route="chat" />
        <Pane route="code" />
      </>,
    );
    expect(screen.getByTestId('pane-chat')).toHaveTextContent('list');
    act(() => openMobileDetail('chat'));
    expect(screen.getByTestId('pane-chat')).toHaveTextContent('detail');
    expect(screen.getByTestId('pane-code')).toHaveTextContent('list');
    act(() => setMobilePane('chat', 'list'));
    expect(screen.getByTestId('pane-chat')).toHaveTextContent('list');
  });

  it('classes : seule la colonne active est visible en mobile, rien ne change sur grand écran', () => {
    const list = paneClasses('list');
    expect(list.detail).toBe('max-md:hidden');
    expect(list.list).not.toContain('max-md:hidden');
    const detail = paneClasses('detail');
    expect(detail.list).toContain('max-md:hidden');
    expect(detail.detail).toBe('');
    // Toutes les classes ne visent que le mobile : la mise en page de bureau reste intacte.
    for (const c of `${list.list} ${list.detail} ${detail.list}`.split(/\s+/).filter(Boolean)) {
      expect(c.startsWith('max-md:')).toBe(true);
    }
  });

  it('une sélection venue d’ailleurs (palette, recherche) ouvre le détail ; pas au premier rendu', () => {
    function Selector() {
      const [id, setId] = useState<string | null>('a');
      useOpenDetailOn('chat', id);
      return (
        <button type="button" onClick={() => setId('b')}>
          changer
        </button>
      );
    }
    render(
      <>
        <Selector />
        <Pane route="chat" />
      </>,
    );
    expect(screen.getByTestId('pane-chat')).toHaveTextContent('list');
    act(() => screen.getByRole('button', { name: 'changer' }).click());
    expect(screen.getByTestId('pane-chat')).toHaveTextContent('detail');
  });

  it('suit le point de rupture (< 768 px) et le type de pointeur', () => {
    let narrow = false;
    const fire = mockMatchMedia((q) => (q.includes('max-width') ? narrow : q.includes('coarse')));
    function Probe() {
      return <span data-testid="mobile">{String(useIsMobile())}</span>;
    }
    render(<Probe />);
    expect(screen.getByTestId('mobile')).toHaveTextContent('false');
    narrow = true;
    act(fire);
    expect(screen.getByTestId('mobile')).toHaveTextContent('true');
    expect(touchKeyboard()).toBe(true);
  });

  it('les pages en deux colonnes ont un nom de liste pour le bouton retour', () => {
    expect(Object.keys(MASTER_DETAIL).sort()).toEqual(
      ['agents', 'artifacts', 'chat', 'code', 'settings', 'tools', 'workflows'].sort(),
    );
  });

  it('une désélection (null) n’ouvre pas le détail', () => {
    function Selector() {
      const [id, setId] = useState<string | null>('a');
      useOpenDetailOn('chat', id);
      return (
        <button type="button" onClick={() => setId(null)}>
          effacer
        </button>
      );
    }
    render(
      <>
        <Selector />
        <Pane route="chat" />
      </>,
    );
    act(() => screen.getByRole('button', { name: 'effacer' }).click());
    expect(screen.getByTestId('pane-chat')).toHaveTextContent('list');
  });

  it('Select recadre sa liste dans la largeur d’un téléphone (align="right" à gauche)', () => {
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    render(
      <Select
        value="a"
        ariaLabel="Modèle"
        testId="mobile-select"
        align="right"
        options={[
          { value: 'a', label: 'Option courte' },
          { value: 'b', label: 'Option beaucoup plus longue (détail)' },
        ]}
        onChange={() => undefined}
      />,
    );
    const btn = screen.getByTestId('mobile-select');
    vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue({
      left: 16,
      right: 120,
      top: 60,
      bottom: 92,
      width: 104,
      height: 32,
      x: 16,
      y: 60,
      toJSON: () => ({}),
    });
    // Simule une liste plus large que r.right : sans recadrage, elle déborderait à gauche (< 0).
    const origGetRect = HTMLElement.prototype.getBoundingClientRect;
    const spy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.getAttribute('role') === 'listbox') {
          const left = this.style.left ? Number.parseFloat(this.style.left) : -120;
          return {
            left,
            right: left + 240,
            top: 98,
            bottom: 220,
            width: 240,
            height: 122,
            x: left,
            y: 98,
            toJSON: () => ({}),
          };
        }
        return origGetRect.call(this);
      });
    try {
      fireEvent.click(btn);
      const listbox = screen.getByRole('listbox', { name: 'Modèle' });
      expect(listbox.style.left).toBe('8px');
      expect(listbox.style.right).toBe('');
    } finally {
      spy.mockRestore();
    }
  });

  it('Select affiche les groupes, les pastilles et filtre les options via la recherche', () => {
    const onChange = vi.fn();
    render(
      <Select
        value="opencode-go/claude-haiku-5-5"
        ariaLabel="Modèle"
        testId="model-select"
        searchable
        options={[
          {
            value: 'opencode-go/claude-haiku-5-5',
            label: 'Claude Haiku 5.5',
            group: 'OpenCode Go',
            hint: 'Go',
            hintTone: 'accent',
          },
          {
            value: 'opencode-go/deepseek-v4-pro',
            label: 'DeepSeek V4 Pro',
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
        ]}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByTestId('model-select'));
    const listbox = screen.getByRole('listbox', { name: 'Modèle' });
    expect(listbox).toHaveTextContent('OpenCode Go');
    expect(listbox).toHaveTextContent('Modèles gratuits');
    expect(listbox).toHaveTextContent('Gratuit');

    const search = screen.getByTestId('model-select-search');
    fireEvent.change(search, { target: { value: 'pickle' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.click(screen.getByRole('option', { name: /Big Pickle/i }));
    expect(onChange).toHaveBeenCalledWith('opencode/big-pickle');
  });
});
