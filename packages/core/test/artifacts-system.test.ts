import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import {
  ArtifactService,
  SHARED_ARTIFACT_CSP,
  SHARED_STATIC_CSP,
  createSharedArtifactHandler,
  renderMarkdownHtml,
} from '../src/artifacts';
import { startCore } from '../src/server';
import { openStorage } from '../src/storage/db';
import { fixture, waitFor } from './helpers';

let server: Server | undefined;
const closes: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closes.length) await closes.pop()!();
  server?.close();
  server = undefined;
});

const svc = () => new ArtifactService(openStorage(':memory:').db);

async function serve(service: ArtifactService): Promise<string> {
  const handle = createSharedArtifactHandler(service);
  server = createServer((req, res) => {
    if (!handle(req, res)) res.writeHead(404).end();
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

describe('artéfacts persistants (service)', () => {
  it('crée, met à jour (version), partage par lien révocable et supprime', () => {
    const s = svc();
    const changes: string[] = [];
    s.subscribe((c) =>
      changes.push(c.type === 'updated' ? `updated:${c.artifact.version}` : 'removed'),
    );
    const a = s.create({ title: 'Tableau de bord', kind: 'html', content: '<h1>v1</h1>' });
    expect(a).toMatchObject({
      title: 'Tableau de bord',
      kind: 'html',
      version: 1,
      shared: false,
      sharePath: null,
      sessionId: null,
    });
    expect(a.id).toBeTruthy();
    expect(s.list().map((x) => x.id)).toEqual([a.id]);

    const updated = s.update(a.id, { content: '<h1>v2</h1>', title: 'Tableau v2' });
    expect(updated).toMatchObject({ title: 'Tableau v2', version: 2, content: '<h1>v2</h1>' });
    expect(s.get(a.id).content).toBe('<h1>v2</h1>');

    const shared = s.share(a.id);
    expect(shared.shared).toBe(true);
    expect(shared.sharePath).toMatch(/^\/a\/[0-9a-f]{48}$/);
    // Le jeton reste stable entre deux partages et survit à une mise à jour.
    expect(s.share(a.id).sharePath).toBe(shared.sharePath);
    const v3 = s.update(a.id, { content: '<h1>v3</h1>' });
    expect(v3.sharePath).toBe(shared.sharePath);
    const token = shared.sharePath!.slice('/a/'.length);
    expect(s.shared(token)?.content).toBe('<h1>v3</h1>');
    expect(s.shared(token)?.version).toBe(3);

    const unshared = s.unshare(a.id);
    expect(unshared).toMatchObject({ shared: false, sharePath: null });
    expect(s.shared(token)).toBeUndefined();
    // Un nouveau partage après dépublication émet un nouveau jeton.
    expect(s.share(a.id).sharePath).not.toBe(shared.sharePath);

    const removed = s.remove(a.id);
    expect(removed.id).toBe(a.id);
    expect(s.list()).toEqual([]);
    expect(s.shared(token)).toBeUndefined();
    expect(() => s.get(a.id)).toThrow(/Artéfact inconnu/);
    expect(changes).toEqual([
      'updated:1',
      'updated:2',
      'updated:2',
      'updated:3',
      'updated:3',
      'updated:3',
      'removed',
    ]);
  });

  it('refuse titre/contenu vides ou trop volumineux', () => {
    const s = svc();
    expect(() => s.create({ title: '  ', kind: 'html', content: 'x' })).toThrow(/Titre/);
    expect(() => s.create({ title: 'ok', kind: 'markdown', content: '  ' })).toThrow(/Contenu/);
    expect(() => s.create({ title: 'x'.repeat(161), kind: 'svg', content: '<svg></svg>' })).toThrow(
      /Titre/,
    );
    expect(() => s.create({ title: 'ok', kind: 'html', content: 'x'.repeat(2_000_001) })).toThrow(
      /volumineux/,
    );
    expect(s.listForSession('inconnue')).toEqual([]);
  });
});

describe('pages publiques partagées', () => {
  it('HTML : sert la dernière version avec CSP isolée et réseau https, puis 404 après dépublication', async () => {
    const s = svc();
    const base = await serve(s);
    const a = s.create({ title: 'Page', kind: 'html', content: '<h1>Salut</h1>' });
    const { sharePath } = s.share(a.id);
    const url = `${base}${sharePath}`;
    const r = await fetch(url);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/html');
    expect(r.headers.get('content-security-policy')).toBe(SHARED_ARTIFACT_CSP);
    expect(r.headers.get('content-security-policy')).toContain('sandbox allow-scripts');
    expect(r.headers.get('content-security-policy')).not.toContain('allow-same-origin');
    expect(r.headers.get('content-security-policy')).toContain('connect-src https:');
    expect(r.headers.get('x-robots-tag')).toContain('noindex');
    const body = await r.text();
    expect(body).toContain('<h1>Salut</h1>');
    expect(body).toContain('<!doctype html>');

    s.update(a.id, { content: '<h1>Nouvelle version</h1>' });
    expect(await (await fetch(url)).text()).toContain('<h1>Nouvelle version</h1>');

    // Document HTML complet : conservé tel quel.
    const full = s.create({
      title: 'Full',
      kind: 'html',
      content: '<!doctype html><html><body><p>complet</p></body></html>',
    });
    const fullBody = await (await fetch(`${base}${s.share(full.id).sharePath}`)).text();
    expect(fullBody).toBe('<!doctype html><html><body><p>complet</p></body></html>');

    s.unshare(a.id);
    expect((await fetch(url)).status).toBe(404);
    expect((await fetch(`${base}/a/${'0'.repeat(48)}`)).status).toBe(404);
    expect((await fetch(`${base}/a/../x`)).status).toBe(404);
  });

  it('Markdown : HTML échappé, sans script, CSP statique', async () => {
    const s = svc();
    const base = await serve(s);
    const a = s.create({
      title: 'Doc',
      kind: 'markdown',
      content: [
        '# Titre',
        '',
        'Texte **gras**, `code` et [lien](https://example.com).',
        '<script>alert(1)</script>',
        '',
        '- un',
        '- deux',
        '',
        '```js',
        'const x = 1 < 2;',
        '```',
      ].join('\n'),
    });
    const r = await fetch(`${base}${s.share(a.id).sharePath}`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-security-policy')).toBe(SHARED_STATIC_CSP);
    const body = await r.text();
    expect(body).toContain('<h1>Titre</h1>');
    expect(body).toContain('<strong>gras</strong>');
    expect(body).toContain('<code>code</code>');
    expect(body).toContain(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">lien</a>',
    );
    expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('<ul><li>un</li><li>deux</li></ul>');
    expect(body).toContain('<pre><code>const x = 1 &lt; 2;</code></pre>');
    // Lien non http(s) refusé (reste du texte).
    expect(renderMarkdownHtml('[x](javascript:alert(1))')).not.toContain('href');
  });

  it('SVG : embarqué en image de données, sans script exécutable', async () => {
    const s = svc();
    const base = await serve(s);
    const a = s.create({
      title: 'Icône "test"',
      kind: 'svg',
      content:
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle r="4"/></svg>',
    });
    const r = await fetch(`${base}${s.share(a.id).sharePath}`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-security-policy')).toBe(SHARED_STATIC_CSP);
    const body = await r.text();
    expect(body).toContain('data:image/svg+xml;base64,');
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('alt="Icône &quot;test&quot;"');
  });
});

describe('MCP lumio_artifacts et commandes de l’interface', () => {
  const TOKEN = 'artifacts-test-token-0123456789';

  it('injecte le MCP dans le Chat, crée/actualise/supprime et partage par lien', async () => {
    const starts: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const core = await startCore({
      dataDir: ':memory:',
      token: TOKEN,
      disableAgentScheduler: true,
      adapters: {
        fake: {
          engine: 'fake',
          capabilities: CLAUDE_CAPABILITIES,
          start: (o, s) => (starts.push(o), inner.start(o, s)),
        },
      },
    });
    const ws = new WebSocket(`${core.url}?token=${TOKEN}`);
    const messages: Array<Record<string, unknown>> = [];
    ws.on('message', (d) => messages.push(JSON.parse(String(d)) as Record<string, unknown>));
    await new Promise<void>((res, rej) => {
      ws.once('open', res);
      ws.once('error', rej);
    });
    closes.push(async () => {
      ws.close();
      await core.close();
    });
    let seq = 0;
    const call = (type: string, body: Record<string, unknown> = {}) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      new Promise<Record<string, any>>((resolve, reject) => {
        const id = `r-${++seq}`;
        const on = (raw: WebSocket.RawData) => {
          const m = JSON.parse(String(raw)) as Record<string, unknown>;
          if (m['id'] !== id) return;
          ws.off('message', on);
          if (m['type'] === 'error')
            reject(new Error(String((m['error'] as { message: string }).message)));
          else resolve(m);
        };
        ws.on('message', on);
        ws.send(JSON.stringify({ id, type, ...body }));
      });

    const created = await call('session.create', {
      kind: 'chat',
      engine: 'fake',
      permissionMode: 'default',
    });
    const sessionId = created['data'].session.id as string;
    await call('session.send', { sessionId, text: 'fais une page' });
    await waitFor(() => starts.length > 0 || undefined, 5000, 'démarrage chat');

    const srv = starts[0]!.mcpServers?.['lumio_artifacts'] as {
      url: string;
      headers: Record<string, string>;
    };
    expect(srv.url).toMatch(/\/mcp\/artifacts$/);
    expect((await fetch(srv.url, { method: 'POST', body: '{}' })).status).toBe(401);

    const client = new Client({ name: 't', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(srv.url), {
        requestInit: { headers: srv.headers },
      }),
    );
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([
      'create_artifact',
      'delete_artifact',
      'get_artifact',
      'list_artifacts',
      'update_artifact',
    ]);

    const made = await client.callTool({
      name: 'create_artifact',
      arguments: {
        title: 'Veille IA',
        kind: 'html',
        content: '<h1>Contenu unique v1</h1>',
      },
    });
    expect(made.isError).toBeFalsy();
    const listed = await call('artifact.list');
    const info = listed['data'].artifacts[0];
    expect(info).toMatchObject({
      title: 'Veille IA',
      kind: 'html',
      version: 1,
      shared: false,
      sharePath: null,
      sessionId,
    });
    const id = info.id as string;

    // Événement synthétique dans la conversation, sans le contenu de l'artéfact.
    const ev = await waitFor(
      () =>
        messages.find((m) => {
          if (m['type'] !== 'event') return false;
          const e = m['event'] as { type?: string; artifact?: { id?: string } };
          return e.type === 'artifact.updated' && e.artifact?.id === id;
        }) as Record<string, any> | undefined, // eslint-disable-line @typescript-eslint/no-explicit-any
      3000,
      'événement artifact.updated',
    );
    expect(ev['event']).toMatchObject({ action: 'created', artifact: { title: 'Veille IA' } });
    expect(JSON.stringify(ev)).not.toContain('Contenu unique v1');

    const upd = await client.callTool({
      name: 'update_artifact',
      arguments: { artifactId: id, content: '<h1>Contenu unique v2</h1>' },
    });
    expect(upd.isError).toBeFalsy();
    const got = await client.callTool({
      name: 'get_artifact',
      arguments: { artifactId: id },
    });
    expect(JSON.stringify(got)).toContain('Contenu unique v2');
    expect((await call('artifact.get', { artifactId: id }))['data'].artifact.version).toBe(2);

    // L'humain partage par l'interface : lien public qui sert la dernière version.
    const shared = await call('artifact.share', { artifactId: id });
    const sharePath = shared['data'].artifact.sharePath as string;
    expect(shared['data'].artifact.shared).toBe(true);
    expect(sharePath).toMatch(/^\/a\/[0-9a-f]{48}$/);
    const base = core.url.replace(/^ws/, 'http');
    const page = await fetch(`${base}${sharePath}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Contenu unique v2');
    await call('artifact.unshare', { artifactId: id });
    expect((await fetch(`${base}${sharePath}`)).status).toBe(404);

    const del = await client.callTool({
      name: 'delete_artifact',
      arguments: { artifactId: id },
    });
    expect(del.isError).toBeFalsy();
    expect((await call('artifact.list'))['data'].artifacts).toEqual([]);
    // Deuxième suppression : erreur claire.
    const again = await client.callTool({
      name: 'delete_artifact',
      arguments: { artifactId: id },
    });
    expect(again.isError).toBe(true);
    await client.close();
  });
});
