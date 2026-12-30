import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(join(__dirname, '../src/renderer/public/sw.js'), 'utf8');
const SCOPE = 'https://hote.test/lumio/';

interface Shown {
  title: string;
  options: { body: string; actions?: { action: string }[]; data: Record<string, unknown> };
}

function load(fetchImpl: () => Promise<unknown>) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const shown: Shown[] = [];
  const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<unknown>>(fetchImpl);
  const openWindow = vi.fn(async () => undefined);
  const self = {
    addEventListener: (type: string, h: (e: unknown) => void) => (handlers[type] = h),
    registration: {
      scope: SCOPE,
      showNotification: async (title: string, options: Shown['options']) =>
        void shown.push({ title, options }),
    },
    clients: { matchAll: async () => [], openWindow },
  };
  runInNewContext(source, { self, fetch: fetchMock, URL });
  const fire = async (type: string, event: object) => {
    let done: Promise<unknown> = Promise.resolve();
    handlers[type]!({ ...event, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  };
  const push = (data: unknown) => fire('push', { data: { json: () => data, text: () => '' } });
  const click = (action: string) => {
    const { title, options } = shown[0]!;
    return fire('notificationclick', {
      action,
      notification: { title, data: options.data, close: () => undefined },
    });
  };
  return { shown, fetchMock, openWindow, push, click };
}

const demand = (canApprove = true) => ({
  id: 'n1',
  title: 'Demande',
  body: 'git status',
  url: '#/code',
  action: { token: 'jeton', canApprove },
});

describe('service worker : boutons de la notification', () => {
  it('n’affiche « Autoriser » que si c’est permis, et aucun bouton sans demande', async () => {
    const actionsOf = async (data: unknown) => {
      const sw = load(async () => ({ ok: true }));
      await sw.push(data);
      return sw.shown[0]!.options.actions!.map((a) => a.action);
    };
    expect(await actionsOf(demand())).toEqual(['approve', 'reject']);
    expect(await actionsOf(demand(false))).toEqual(['reject']);
    expect(await actionsOf({ id: 'n', title: 'Terminé' })).toEqual([]);
  });

  it('envoie la décision sous le bon préfixe et confirme', async () => {
    const sw = load(async () => ({ ok: true }));
    await sw.push(demand());
    await sw.click('approve');
    const [url, init] = sw.fetchMock.mock.calls[0]!;
    expect(String(url)).toBe(`${SCOPE}api/push/action`);
    expect(JSON.parse(init.body as string)).toEqual({ token: 'jeton', decision: 'approve' });
    expect(sw.shown[1]!.title).toBe('Autorisé ✓');
    expect(sw.openWindow).not.toHaveBeenCalled();
  });

  it.each([
    ['session expirée', async () => ({ ok: false, status: 401 }), /Session expirée/],
    ['portail', async () => ({ ok: false, status: 0, type: 'opaqueredirect' }), /Session expirée/],
    ['déjà traitée', async () => ({ ok: false, status: 409 }), /n’attend plus/],
    ['hors ligne', () => Promise.reject(new Error('réseau')), /injoignable/],
  ])('signale un échec : %s', async (_nom, impl, message) => {
    const sw = load(impl);
    await sw.push(demand());
    await sw.click('reject');
    expect(sw.shown[1]!.title).toBe('Décision non transmise');
    expect(sw.shown[1]!.options.body).toMatch(message);
  });

  it('toucher la notification ouvre Lumio sans rien décider', async () => {
    const sw = load(async () => ({ ok: true }));
    await sw.push(demand());
    await sw.click('');
    expect(sw.fetchMock).not.toHaveBeenCalled();
    expect(sw.openWindow).toHaveBeenCalledWith(`${SCOPE}#/code`);
  });
});
