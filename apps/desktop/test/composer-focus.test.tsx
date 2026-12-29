// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../src/renderer/src/chat/Composer';

const composer = <Composer disabled={false} working={false} onSend={vi.fn()} onStop={vi.fn()} />;

describe('focus automatique de la saisie', () => {
  afterEach(cleanup);

  it('prend le focus au montage', () => {
    render(composer);
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
  });

  it('ne vole pas le focus à un dialogue ouvert quand le chat se remonte', () => {
    const palette = (
      <div role="dialog" aria-modal="true">
        <input data-testid="palette" />
      </div>
    );
    const { rerender } = render(<>{palette}</>);
    screen.getByTestId('palette').focus();
    rerender(
      <>
        {palette}
        {composer}
      </>,
    );
    expect(document.activeElement).toBe(screen.getByTestId('palette'));
  });
});
