// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useStickToBottom } from '../src/renderer/src/chat/useStickToBottom';

function Harness({
  conversationKey,
  loaded,
  count,
}: {
  conversationKey: string | null;
  loaded: boolean;
  count: number;
}) {
  const { scroller, content, onScroll } = useStickToBottom({
    conversationKey,
    loaded,
    contentDeps: [count],
  });
  return (
    <div ref={scroller} data-testid="scroller" onScroll={onScroll}>
      {loaded && (
        <div ref={content} data-testid="content">
          {Array.from({ length: count }, (_, i) => (
            <p key={i}>Message {i}</p>
          ))}
        </div>
      )}
    </div>
  );
}

function setMetrics(el: HTMLElement, scrollHeight: number, clientHeight = 400) {
  Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true });
}

describe('useStickToBottom', () => {
  afterEach(cleanup);

  it('repart toujours tout en bas au changement de conversation, même si l’utilisateur avait remonté avant', () => {
    const { getByTestId, rerender } = render(
      <Harness conversationKey="conv-a" loaded={true} count={20} />,
    );
    const el = getByTestId('scroller');
    setMetrics(el, 2000, 400);

    // Simule l'utilisateur qui remonte tout en haut de conv-a
    el.scrollTop = 100;
    fireEvent.scroll(el);
    expect(el.scrollTop).toBe(100);

    // Passage sur conv-b déjà chargée : doit repartir immédiatement en bas
    setMetrics(el, 3200, 400);
    rerender(<Harness conversationKey="conv-b" loaded={true} count={30} />);
    expect(el.scrollTop).toBe(3200);
  });

  it('repart en bas dès que l’historique passe de non chargé à chargé', () => {
    const { getByTestId, rerender } = render(
      <Harness conversationKey="conv-c" loaded={false} count={0} />,
    );
    const el = getByTestId('scroller');
    setMetrics(el, 300, 400);
    el.scrollTop = 0;

    setMetrics(el, 2500, 400);
    rerender(<Harness conversationKey="conv-c" loaded={true} count={25} />);
    expect(el.scrollTop).toBe(2500);
  });

  it('respecte l’utilisateur quand il remonte pendant le streaming puis se raccroche en bas', () => {
    const { getByTestId, rerender } = render(
      <Harness conversationKey="conv-d" loaded={true} count={10} />,
    );
    const el = getByTestId('scroller');
    setMetrics(el, 1500, 400);
    rerender(<Harness conversationKey="conv-d" loaded={true} count={11} />);
    expect(el.scrollTop).toBe(1500);

    // L'utilisateur remonte : de nouveaux messages ne doivent plus le forcer en bas
    el.scrollTop = 200;
    fireEvent.scroll(el);
    setMetrics(el, 1900, 400);
    rerender(<Harness conversationKey="conv-d" loaded={true} count={12} />);
    expect(el.scrollTop).toBe(200);

    // L'utilisateur redescend tout en bas : le suivi se réactive
    el.scrollTop = 1480;
    fireEvent.scroll(el);
    setMetrics(el, 2100, 400);
    rerender(<Harness conversationKey="conv-d" loaded={true} count={13} />);
    expect(el.scrollTop).toBe(2100);
  });
});
