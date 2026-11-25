import { BROWSER_REPLY, BrowserRequestSchema, type BrowserState } from '@lumio/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  attachBrowserBridge,
  BrowserController,
  type BrowserViewHandle,
  type BrowserWebContents,
} from '../src/main/browser';

type Listener = (...args: unknown[]) => void;

/** Fausse WebContents : enregistre les appels, simule chargement, scripts et capture. */
function fakeView(opts: { locate?: unknown; loadError?: Error } = {}) {
  const listeners = new Map<string, Listener[]>();
  const inputs: Array<Record<string, unknown>> = [];
  const inserted: string[] = [];
  let url = '';
  let openHandler: ((d: { url: string }) => { action: 'deny' }) | undefined;
  const wc = {
    loadURL: vi.fn(async (u: string) => {
      if (opts.loadError) throw opts.loadError;
      url = u;
    }),
    getURL: () => url,
    getTitle: () => (url ? 'Titre' : ''),
    isLoading: () => false,
    reload: vi.fn(),
    stop: vi.fn(),
    navigationHistory: {
      canGoBack: () => url !== '',
      canGoForward: () => false,
      goBack: vi.fn(),
      goForward: vi.fn(),
    },
    executeJavaScriptInIsolatedWorld: vi.fn(
      async (_w: number, scripts: Array<{ code: string }>) => {
        const code = scripts[0]?.code ?? '';
        if (code.includes('data-lumio-ref="')) return opts.locate ?? null;
        if (code.includes('Éléments interactifs')) return 'Titre : x\n[e1] bouton « OK »';
        return true;
      },
    ),
    sendInputEvent: (e: Record<string, unknown>) => inputs.push(e),
    insertText: vi.fn(async (t: string) => {
      inserted.push(t);
    }),
    capturePage: async () => ({
      isEmpty: () => false,
      getSize: () => ({ width: 2000, height: 1000 }),
      resize: () => ({ toPNG: () => Buffer.from('petit') }),
      toPNG: () => Buffer.from('grand'),
    }),
    on: (ev: string, l: Listener) => {
      listeners.set(ev, [...(listeners.get(ev) ?? []), l]);
    },
    setWindowOpenHandler: (h: (d: { url: string }) => { action: 'deny' }) => {
      openHandler = h;
    },
  };
  const view = {
    webContents: wc as unknown as BrowserWebContents,
    setBounds: vi.fn(),
    setVisible: vi.fn(),
    clearData: vi.fn(async () => undefined),
  } satisfies BrowserViewHandle;
  const fire = (ev: string, ...args: unknown[]) => listeners.get(ev)?.forEach((l) => l(...args));
  return { view, wc, inputs, inserted, fire, openHandler: () => openHandler };
}

function controller(fake: ReturnType<typeof fakeView>) {
  const states: BrowserState[] = [];
  const c = new BrowserController({
    createView: () => fake.view,
    onState: (s) => states.push(s),
    settleMs: 0,
    loadTimeoutMs: 1000,
    now: () => 42,
  });
  return { c, states };
}

const req = (r: Record<string, unknown>) =>
  BrowserRequestSchema.parse({ type: 'lumio:browser', id: 1, ...r });

describe('BrowserController', () => {
  it('n’ouvre que des pages http(s) et tolère une navigation remplacée', async () => {
    const fake = fakeView();
    const { c } = controller(fake);
    const r = await c.handle(req({ op: 'navigate', url: 'http://localhost:5173/' }));
    expect(r.state?.url).toBe('http://localhost:5173/');
    await expect(
      c.handle({ ...req({ op: 'state' }), op: 'navigate', url: 'file:///x' } as never),
    ).rejects.toThrow(/http\(s\)/);
    const aborted = fakeView({ loadError: new Error("ERR_ABORTED (-3) loading 'http://a'") });
    await expect(
      controller(aborted).c.handle(req({ op: 'navigate', url: 'http://a/' })),
    ).resolves.toMatchObject({ ok: true });
    const refused = fakeView({
      loadError: new Error("ERR_CONNECTION_REFUSED (-102) loading 'http://a'"),
    });
    await expect(
      controller(refused).c.handle(req({ op: 'navigate', url: 'http://a/' })),
    ).rejects.toThrow('Chargement impossible : ERR_CONNECTION_REFUSED');
  });

  it('bloque les navigations hors http(s) et ouvre les nouvelles fenêtres dans la même vue', async () => {
    const fake = fakeView();
    const { c } = controller(fake);
    await c.handle(req({ op: 'navigate', url: 'https://a.fr/' }));
    const blocked = { preventDefault: vi.fn() };
    fake.fire('will-navigate', blocked, 'file:///etc/passwd');
    expect(blocked.preventDefault).toHaveBeenCalled();
    const allowed = { preventDefault: vi.fn() };
    fake.fire('will-navigate', allowed, 'https://b.fr/');
    expect(allowed.preventDefault).not.toHaveBeenCalled();
    expect(fake.openHandler()?.({ url: 'https://c.fr/' })).toEqual({ action: 'deny' });
    expect(fake.wc.loadURL).toHaveBeenLastCalledWith('https://c.fr/');
    expect(fake.openHandler()?.({ url: 'javascript:alert(1)' })).toEqual({ action: 'deny' });
    expect(fake.wc.loadURL).toHaveBeenCalledTimes(2);
  });

  it('clic par référence : événements souris réels au centre de l’élément ; référence inconnue → message clair', async () => {
    const ok = fakeView({ locate: { x: 10.4, y: 20.6, editable: false } });
    await controller(ok).c.handle(req({ op: 'click', ref: 'e3' }));
    expect(ok.inputs.map((e) => e['type'])).toEqual(['mouseMove', 'mouseDown', 'mouseUp']);
    expect(ok.inputs[1]).toMatchObject({ x: 10, y: 21, button: 'left' });
    const missing = fakeView({ locate: null });
    await expect(controller(missing).c.handle(req({ op: 'click', ref: 'e9' }))).rejects.toThrow(
      /browser_snapshot/,
    );
  });

  it('saisie : seulement dans un champ ; remplace le contenu ; Entrée si demandé', async () => {
    const field = fakeView({ locate: { x: 1, y: 1, editable: true } });
    await controller(field).c.handle(req({ op: 'type', ref: 'e1', text: 'Lumio', submit: true }));
    expect(field.inserted).toEqual(['Lumio']);
    expect(field.inputs.filter((e) => e['type'] === 'keyDown')).toEqual([
      { type: 'keyDown', keyCode: 'Enter' },
    ]);
    const button = fakeView({ locate: { x: 1, y: 1, editable: false } });
    await expect(
      controller(button).c.handle(req({ op: 'type', ref: 'e1', text: 'x' })),
    ).rejects.toThrow(/pas un champ/);
  });

  it('capture réduite à 1280 px, lecture de la page, activité de l’agent signalée', async () => {
    const fake = fakeView();
    const { c, states } = controller(fake);
    await c.handle(req({ op: 'navigate', url: 'https://a.fr/' }));
    const shot = await c.handle(req({ op: 'screenshot', source: 'agent' }));
    expect(Buffer.from(shot.image ?? '', 'base64').toString()).toBe('petit');
    expect(states.some((s) => s.agentActiveAt === 42)).toBe(true);
    expect((await c.handle(req({ op: 'snapshot' }))).snapshot).toContain('[e1]');
  });

  it('mise en page : masquée sans zone, affichée avec une zone', () => {
    const fake = fakeView();
    const { c } = controller(fake);
    c.setBounds({ x: 0, y: 40, width: 800, height: 600 });
    expect(fake.view.setBounds).toHaveBeenCalledWith({ x: 0, y: 40, width: 800, height: 600 });
    expect(fake.view.setVisible).toHaveBeenLastCalledWith(true);
    c.setBounds(null);
    expect(fake.view.setVisible).toHaveBeenLastCalledWith(false);
    expect(c.currentUrl()).toBeNull(); // rien d'ouvert
  });
});

describe('attachBrowserBridge', () => {
  it('répond aux requêtes valides, ignore les autres messages, renvoie les erreurs', async () => {
    let onMessage: ((m: unknown) => void) | undefined;
    const sent: unknown[] = [];
    const fake = fakeView({ locate: null });
    attachBrowserBridge(
      { on: (_e, l) => (onMessage = l), postMessage: (m) => sent.push(m) },
      controller(fake).c,
    );
    onMessage?.({ type: 'lumio:secret', id: 1, op: 'keys' });
    onMessage?.({ type: 'lumio:browser', id: 7, op: 'state' });
    onMessage?.({ type: 'lumio:browser', id: 8, op: 'click', ref: 'e1' });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).toMatchObject({ type: BROWSER_REPLY, id: 7, ok: true });
    expect(sent[1]).toMatchObject({ type: BROWSER_REPLY, id: 8, ok: false });
  });
});
