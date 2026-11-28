import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ARTIFACT_CSP, ArtifactStore, createArtifactHandler } from '../src/artifacts';

let server: Server | undefined;
afterEach(() => server?.close());

async function serve(store: ArtifactStore): Promise<string> {
  const handle = createArtifactHandler(store);
  server = createServer((req, res) => {
    if (!handle(req, res)) res.writeHead(404).end();
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

describe('pages d’aperçu', () => {
  it('sert la page déposée avec un CSP isolant, et refuse une adresse inconnue', async () => {
    const store = new ArtifactStore();
    const base = await serve(store);
    const path = store.put('<h1>Salut</h1>');
    expect(path).toMatch(/^\/artifact\/[0-9a-f]{48}$/);
    const ok = await fetch(base + path);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('<h1>Salut</h1>');
    expect(ok.headers.get('content-security-policy')).toBe(ARTIFACT_CSP);
    expect(ok.headers.get('content-security-policy')).toContain('sandbox');
    expect(ok.headers.get('content-security-policy')).not.toContain('connect-src');
    expect((await fetch(`${base}/artifact/${'0'.repeat(48)}`)).status).toBe(404);
    expect((await fetch(`${base}/artifact/../x`)).status).toBe(404);
  });

  it('ne garde que les pages les plus récentes', () => {
    const store = new ArtifactStore();
    const first = store.put('a');
    for (let i = 0; i < 40; i++) store.put(String(i));
    expect(store.get(first.slice('/artifact/'.length))).toBeUndefined();
  });
});
