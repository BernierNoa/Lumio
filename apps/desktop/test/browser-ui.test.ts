import { BROWSER_UNAVAILABLE, type ServerMessage } from '@lumio/protocol';
import { describe, expect, it, vi } from 'vitest';
import { BrowserController } from '../src/renderer/src/browser/browser-controller';
import type { CoreClient } from '../src/renderer/src/core/client';
import { createChatStore } from '../src/renderer/src/store';

function setup(handler: (cmd: Record<string, unknown>) => unknown = () => ({})) {
  const listeners = new Set<(m: ServerMessage) => void>();
  const calls: Array<Record<string, unknown>> = [];
  const client = {
    request: vi.fn((cmd: Record<string, unknown>) => {
      calls.push(cmd);
      try {
        return Promise.resolve({
          type: 'reply',
          id: 'x',
          command: cmd['type'],
          data: handler(cmd),
        });
      } catch (e) {
        return Promise.reject(e);
      }
    }),
    subscribe: (l: (m: ServerMessage) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  } as unknown as CoreClient;
  const c = new BrowserController(client, createChatStore());
  const stop = c.start();
  const push = (m: ServerMessage) => listeners.forEach((l) => l(m));
  return { c, calls, push, stop };
}

const live = { ...BROWSER_UNAVAILABLE, available: true };

describe('BrowserController (interface)', () => {
  it('repère les serveurs locaux dans le terminal et les sorties d’outils, le plus récent d’abord', () => {
    const { c, push } = setup();
    push({
      type: 'terminal.data',
      terminalId: 't1',
      data: '  ➜  Local:   http://localhost:5173/\n',
    });
    push({
      type: 'event',
      event: {
        type: 'tool.result',
        id: 'x',
        output: 'Serveur prêt sur http://127.0.0.1:8000',
        isError: false,
        sessionId: 's',
        seq: 1,
        ts: 0,
      },
    } as ServerMessage);
    push({ type: 'terminal.data', terminalId: 't1', data: 'rien ici' });
    expect(c.store.getState().detected).toEqual([
      'http://127.0.0.1:8000',
      'http://localhost:5173/',
    ]);
  });

  it('normalise la saisie, refuse les adresses interdites sans appeler le core', async () => {
    const { c, calls } = setup(() => ({ state: { ...live, url: 'http://localhost:5173' } }));
    expect(await c.open('file:///etc/passwd')).toBe(false);
    expect(c.store.getState().error).toMatch(/http\(s\)/);
    expect(calls).toHaveLength(0);
    expect(await c.open('localhost:5173')).toBe(true);
    expect(calls.at(-1)).toEqual({ type: 'browser.navigate', url: 'http://localhost:5173' });
    expect(c.store.getState()).toMatchObject({
      error: null,
      state: { url: 'http://localhost:5173' },
    });
  });

  it('indicateur d’activité de l’agent : allumé à chaque nouvelle action, éteint après un délai', () => {
    vi.useFakeTimers();
    try {
      const { c, push } = setup();
      push({ type: 'browser.state', state: { ...live, agentActiveAt: 100 } });
      expect(c.store.getState().agentActive).toBe(true);
      vi.advanceTimersByTime(9000);
      expect(c.store.getState().agentActive).toBe(false);
      push({ type: 'browser.state', state: { ...live, agentActiveAt: 100, title: 'x' } });
      expect(c.store.getState().agentActive).toBe(false); // même action : pas de rallumage
    } finally {
      vi.useRealTimers();
    }
  });
});
