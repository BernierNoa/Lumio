import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  BROWSER_UNAVAILABLE,
  ProtocolError,
  decodeServerMessage,
  type BrowserReply,
  type BrowserState,
  type ServerMessage,
} from '@lumio/protocol';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CLAUDE_CAPABILITIES } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import type { BrowserBackend, BrowserCall, BrowserSource } from '../src/browser/remote-browser';
import { RemoteBrowser } from '../src/browser/remote-browser';
import { silentLogger } from '../src/logger';
import { startCore, type CoreHandle } from '../src/server';
import { fixture, waitFor } from './helpers';

const TOKEN = 'test-token-0123456789abcdef';
let core: CoreHandle | undefined;
let ws: WebSocket | undefined;
let root: string;

/** Faux navigateur : enregistre les appels, simule état, lecture et capture. */
class FakeBrowser implements BrowserBackend {
  readonly available = true;
  calls: Array<{ call: BrowserCall; source: BrowserSource }> = [];
  current: BrowserState = { ...BROWSER_UNAVAILABLE, available: true };
  private listeners = new Set<(s: BrowserState) => void>();
  state() {
    return this.current;
  }
  subscribe(l: (s: BrowserState) => void) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  push(patch: Partial<BrowserState>) {
    this.current = { ...this.current, ...patch };
    for (const l of this.listeners) l(this.current);
  }
  async call(call: BrowserCall, source: BrowserSource): Promise<BrowserReply> {
    this.calls.push({ call, source });
    const base = { type: 'lumio:browser-reply' as const, id: 0, ok: true };
    switch (call.op) {
      case 'navigate':
        this.push({ url: call.url, title: 'Page de test' });
        return { ...base, state: this.current };
      case 'snapshot':
        return { ...base, snapshot: '[e1] bouton « OK »' };
      case 'screenshot':
        return { ...base, image: Buffer.from('png').toString('base64'), state: this.current };
      case 'click':
        throw new ProtocolError('browser_error', `Élément ${call.ref} introuvable`);
      default:
        return { ...base, state: this.current };
    }
  }
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'lumio-browser-')));
});
afterEach(async () => {
  ws?.terminate();
  await core?.close();
  core = undefined;
  rmSync(root, { recursive: true, force: true });
});

async function setup(browser?: BrowserBackend) {
  const starts: Array<Record<string, unknown> | undefined> = [];
  const fake = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
  const spy = {
    engine: 'fake' as const,
    capabilities: CLAUDE_CAPABILITIES,
    start: (o: Parameters<FakeAdapter['start']>[0], sink: Parameters<FakeAdapter['start']>[1]) => {
      starts.push(o.mcpServers);
      return fake.start(o, sink);
    },
  };
  core = await startCore({
    token: TOKEN,
    dataDir: ':memory:',
    logger: silentLogger,
    adapters: { fake: spy },
    ...(browser ? { browser } : {}),
  });
  const sock = new WebSocket(`${core.url}/?token=${TOKEN}`);
  ws = sock;
  const messages: ServerMessage[] = [];
  sock.on('message', (d) => messages.push(decodeServerMessage(d.toString())));
  await new Promise((r) => sock.once('open', r));
  let n = 0;
  const call = async (type: string, params: Record<string, unknown> = {}) => {
    const id = `c${++n}`;
    sock.send(JSON.stringify({ id, type, ...params }));
    return waitFor(
      () => messages.find((m) => (m.type === 'reply' || m.type === 'error') && m.id === id),
      5000,
      type,
    );
  };
  /** Démarre une session de code et renvoie les serveurs MCP reçus par l'adaptateur. */
  const startSession = async () => {
    const added = (await call('project.add', { path: root })) as {
      data: { project: { id: string } };
    };
    const created = (await call('session.create', {
      kind: 'code',
      engine: 'fake',
      cwd: root,
      projectId: added.data.project.id,
    })) as { data: { session: { id: string } } };
    await call('session.send', { sessionId: created.data.session.id, text: 'bonjour' });
    await waitFor(() => starts.length > 0 || undefined, 5000, 'démarrage');
    return starts[0];
  };
  return { call, messages, startSession };
}

describe('navigateur intégré — core', () => {
  it('injecte le MCP lumio_browser dans les sessions de code ; l’agent le pilote avec le jeton', async () => {
    const browser = new FakeBrowser();
    const { startSession } = await setup(browser);
    const servers = await startSession();
    const srv = servers?.['lumio_browser'] as {
      type: string;
      url: string;
      headers: Record<string, string>;
    };
    expect(srv).toMatchObject({ type: 'http' });
    expect(srv.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/browser$/);

    // Sans jeton : refusé.
    const denied = await fetch(srv.url, { method: 'POST', body: '{}' });
    expect(denied.status).toBe(401);

    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(srv.url), {
        requestInit: { headers: srv.headers },
      }),
    );
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual([
      'browser_back',
      'browser_click',
      'browser_console',
      'browser_navigate',
      'browser_press_key',
      'browser_screenshot',
      'browser_snapshot',
      'browser_type',
    ]);
    const nav = await client.callTool({
      name: 'browser_navigate',
      arguments: { url: 'http://localhost:5173/' },
    });
    expect(JSON.stringify(nav.content)).toContain('Page de test');
    expect(browser.calls.at(-1)).toEqual({
      call: { op: 'navigate', url: 'http://localhost:5173/' },
      source: 'agent',
    });
    const shot = await client.callTool({ name: 'browser_screenshot', arguments: {} });
    expect((shot.content as Array<{ type: string }>)[0]).toMatchObject({
      type: 'image',
      mimeType: 'image/png',
    });
    const click = await client.callTool({ name: 'browser_click', arguments: { ref: 'e9' } });
    expect(click.isError).toBe(true);
    expect(JSON.stringify(click.content)).toContain('introuvable');
    const bad = await client.callTool({
      name: 'browser_navigate',
      arguments: { url: 'file:///etc/passwd' },
    });
    expect(bad.isError).toBe(true);
    expect(
      browser.calls.some(
        (c) => c.call.op === 'navigate' && 'url' in c.call && c.call.url.startsWith('file:'),
      ),
    ).toBe(false);
    await client.close();
  });

  it('pas injecté si le réglage est désactivé, ni sans navigateur (core seul)', async () => {
    const a = await setup(new FakeBrowser());
    await a.call('settings.update', { patch: { browserForAgent: false } });
    expect(Object.keys((await a.startSession()) ?? {})).not.toContain('lumio_browser');
    ws?.terminate();
    await core?.close();

    const b = await setup();
    expect(Object.keys((await b.startSession()) ?? {})).not.toContain('lumio_browser');
    expect(await b.call('browser.state')).toMatchObject({ data: { state: { available: false } } });
    expect(await b.call('browser.navigate', { url: 'https://a.fr' })).toMatchObject({
      type: 'error',
      error: { code: 'browser_unavailable' },
    });
  });

  it('commandes de l’interface relayées (source utilisateur) et état diffusé', async () => {
    const browser = new FakeBrowser();
    const { call, messages } = await setup(browser);
    const r = await call('browser.navigate', { url: 'http://localhost:3000/' });
    expect(r).toMatchObject({ type: 'reply', data: { state: { url: 'http://localhost:3000/' } } });
    expect(browser.calls.at(-1)?.source).toBe('user');
    browser.push({ title: 'Nouveau titre', loading: true });
    await waitFor(
      () => messages.find((m) => m.type === 'browser.state' && m.state.title === 'Nouveau titre'),
      2000,
      'diffusion',
    );
    // Message invalide : rejeté dès la validation du schéma (erreur sans id corrélable), jamais relayé.
    const before = browser.calls.length;
    ws?.send(JSON.stringify({ id: 'x', type: 'browser.navigate', url: 'javascript:alert(1)' }));
    await waitFor(
      () => messages.find((m) => m.type === 'error' && m.error.code === 'invalid_message'),
      2000,
      'refus',
    );
    expect(browser.calls.length).toBe(before);
  });
});

describe('RemoteBrowser (pont vers le processus principal)', () => {
  it('corrèle les réponses, applique l’état poussé, transforme les erreurs', async () => {
    let onMessage: ((e: { data: unknown }) => void) | undefined;
    const sent: Array<Record<string, unknown>> = [];
    const remote = new RemoteBrowser(
      {
        postMessage: (m) => sent.push(m as Record<string, unknown>),
        on: (_e, l) => (onMessage = l),
      },
      1000,
    );
    const states: string[] = [];
    remote.subscribe((s) => states.push(s.url));
    onMessage?.({
      data: {
        type: 'lumio:browser-state',
        state: { ...BROWSER_UNAVAILABLE, available: true, url: 'https://a.fr/' },
      },
    });
    expect(remote.state().url).toBe('https://a.fr/');
    expect(states).toEqual(['https://a.fr/']);

    const ok = remote.call({ op: 'snapshot' }, 'agent');
    expect(sent[0]).toMatchObject({ type: 'lumio:browser', op: 'snapshot', source: 'agent' });
    onMessage?.({
      data: { type: 'lumio:browser-reply', id: sent[0]?.['id'], ok: true, snapshot: 'x' },
    });
    await expect(ok).resolves.toMatchObject({ snapshot: 'x' });

    const ko = remote.call({ op: 'click', ref: 'e1' }, 'agent');
    onMessage?.({
      data: { type: 'lumio:browser-reply', id: sent[1]?.['id'], ok: false, error: 'introuvable' },
    });
    await expect(ko).rejects.toMatchObject({ code: 'browser_error', message: 'introuvable' });
  });
});
