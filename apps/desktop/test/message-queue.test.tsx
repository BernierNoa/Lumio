// @vitest-environment jsdom
import type { QueuedMessage } from '@lumio/protocol';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Composer } from '../src/renderer/src/chat/Composer';
import { MessageQueue } from '../src/renderer/src/chat/MessageQueue';
import { CodeComposer } from '../src/renderer/src/code/CodeComposer';

afterEach(cleanup);

const item = (id: string, text: string, extra: Partial<QueuedMessage> = {}): QueuedMessage => ({
  id,
  text,
  attachments: [],
  media: [],
  createdAt: 0,
  ...extra,
});
const handlers = () => ({
  onRun: vi.fn(),
  onRemove: vi.fn(),
  onUpdate: vi.fn(() => Promise.resolve(true)),
  onHold: vi.fn(),
});

describe('MessageQueue', () => {
  it('n’affiche rien sans message ; « Reprendre » seulement en pause', () => {
    const h = handlers();
    const { rerender } = render(<MessageQueue items={[]} working {...h} />);
    expect(screen.queryByTestId('message-queue')).toBeNull();
    rerender(<MessageQueue items={[item('a', 'suite')]} working {...h} />);
    expect(screen.getByTestId('queue-state').textContent).toBe('envoi à la fin du tour');
    expect(screen.queryByTestId('queue-run')).toBeNull();
    rerender(
      <MessageQueue items={[item('a', 'suite', { error: 'perdu' })]} working={false} {...h} />,
    );
    expect(screen.getByRole('alert').textContent).toContain('perdu');
    fireEvent.click(screen.getByTestId('queue-run'));
    expect(h.onRun).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByLabelText('Retirer le message 1'));
    expect(h.onRemove).toHaveBeenCalledWith('a');
  });

  it('retient le message pendant la modification ; Échap annule sans interrompre le tour', async () => {
    const h = handlers();
    const interrupt = vi.fn();
    window.addEventListener('keydown', interrupt);
    render(<MessageQueue items={[item('a', 'ancien')]} working {...h} />);
    fireEvent.click(screen.getByLabelText('Modifier le message 1'));
    expect(h.onHold).toHaveBeenLastCalledWith('a', true);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(interrupt).not.toHaveBeenCalled();
    window.removeEventListener('keydown', interrupt);
    expect(h.onHold).toHaveBeenLastCalledWith('a', false);
    expect(h.onUpdate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('Modifier le message 1'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'nouveau' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(h.onUpdate).toHaveBeenCalledWith('a', 'nouveau');
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  });
});

describe('saisie pendant un tour', () => {
  const type = (value: string) => {
    const box = screen.getByLabelText<HTMLTextAreaElement>('Message');
    fireEvent.change(box, { target: { value } });
    fireEvent.keyDown(box, { key: 'Enter' });
    return box;
  };

  it('Chat : Entrée met en attente et vide la saisie', async () => {
    const onSend = vi.fn();
    const onQueue = vi.fn(() => Promise.resolve(true));
    render(
      <Composer disabled={false} working onSend={onSend} onQueue={onQueue} onStop={vi.fn()} />,
    );
    const box = type('la suite');
    expect(onQueue).toHaveBeenCalledWith('la suite', []);
    expect(onSend).not.toHaveBeenCalled();
    await waitFor(() => expect(box.value).toBe(''));
  });

  it('Code : un refus garde le brouillon, et Stop reste disponible', async () => {
    const onQueue = vi.fn(() => Promise.resolve(false));
    render(
      <CodeComposer
        projectId={null}
        mode="default"
        disabled={false}
        working
        focusKey="s"
        listFiles={() => Promise.resolve([])}
        onMode={vi.fn()}
        onSend={vi.fn()}
        onQueue={onQueue}
        onStop={vi.fn()}
      />,
    );
    const box = type('la suite');
    expect(onQueue).toHaveBeenCalledWith('la suite', [], []);
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLButtonElement>('Mettre en attente').disabled).toBe(false),
    );
    expect(box.value).toBe('la suite');
    expect(screen.getByLabelText('Arrêter la réponse')).toBeTruthy();
  });
});
