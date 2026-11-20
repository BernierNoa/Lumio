/** Canal d'entrée en streaming : plusieurs messages dans une même session vivante (obligatoire pour interrupt/setMode). */
export function createInputChannel<T>() {
  const queue: T[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  const iterable: AsyncIterable<T> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        while (queue.length) yield queue.shift() as T;
        if (closed) return;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
  return {
    iterable,
    push(item: T) {
      queue.push(item);
      wake?.();
    },
    close() {
      closed = true;
      wake?.();
    },
  };
}
