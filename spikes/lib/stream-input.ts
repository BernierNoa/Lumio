/** Entrée en streaming: permet d'envoyer plusieurs messages dans une même session vivante. */
export function inputChannel() {
  const queue: any[] = [];
  let wake: (() => void) | undefined;
  let closed = false;
  const iterable: AsyncIterable<any> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        while (queue.length) yield queue.shift();
        if (closed) return;
        await new Promise<void>((r) => (wake = r));
      }
    },
  };
  return {
    iterable,
    send(text: string) {
      queue.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });
      wake?.();
    },
    close() { closed = true; wake?.(); },
  };
}
