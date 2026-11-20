import type { AgentEvent } from '@lumio/protocol';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SessionManager } from '../src/session-manager';

export const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
export const fixture = (name: string) => join(fixtures, name);

export async function waitFor<T>(
  fn: () => T | undefined | false,
  timeoutMs = 5000,
  label = 'condition',
): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) throw new Error(`Délai dépassé : ${label}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** Enregistre tous les événements diffusés par le manager. */
export function record(manager: SessionManager) {
  const events: AgentEvent[] = [];
  manager.subscribe((e) => events.push(e));
  return {
    events,
    of: (sessionId: string) => events.filter((e) => e.sessionId === sessionId),
    types: (sessionId: string) =>
      events.filter((e) => e.sessionId === sessionId).map((e) => e.type),
  };
}
