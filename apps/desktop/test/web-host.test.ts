import { WebCoreConnection } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import {
  WebUnauthorized,
  fetchBootstrap,
  webLogin,
  webBasePath,
  webSocketOrigin,
} from '../src/renderer/src/host/web-host';

const reply = (status: number, body: unknown) =>
  (() =>
    Promise.resolve(new Response(JSON.stringify(body), { status }))) as unknown as typeof fetch;

describe('interface web — amorçage', () => {
  it('adresse WebSocket de la même origine', () => {
    const at = (protocol: string, host: string, pathname = '/') => ({ protocol, host, pathname });
    expect(webSocketOrigin(at('https:', 'lumio.ex.fr'))).toBe('wss://lumio.ex.fr');
    expect(webSocketOrigin(at('http:', '127.0.0.1:8417', '/index.html'))).toBe(
      'ws://127.0.0.1:8417',
    );
    // Derrière un proxy qui sert l'interface sous un sous-chemin
    expect(webSocketOrigin(at('https:', 'ex.fr', '/lumio/'))).toBe('wss://ex.fr/lumio');
    expect(webBasePath({ pathname: '/lumio/index.html' })).toBe('/lumio/');
    expect(webBasePath({ pathname: '/' })).toBe('/');
  });

  it('WebCoreConnection accepte une origine, CoreConnection reste limité à 127.0.0.1', () => {
    const c = { url: 'wss://lumio.ex.fr', token: 'x'.repeat(64), engine: 'claude' };
    expect(WebCoreConnection.safeParse(c).success).toBe(true);
    expect(WebCoreConnection.safeParse({ ...c, url: 'wss://ex.fr/lumio' }).success).toBe(true);
    expect(WebCoreConnection.safeParse({ ...c, url: 'wss://ex.fr/lumio/' }).success).toBe(false);
    expect(WebCoreConnection.safeParse({ ...c, url: 'wss://ex.fr/a?b' }).success).toBe(false);
    expect(WebCoreConnection.safeParse({ ...c, url: 'wss://u@lumio.ex.fr' }).success).toBe(false);
  });

  it('bootstrap : 401 → WebUnauthorized ; 200 validé', async () => {
    await expect(fetchBootstrap(reply(401, {}))).rejects.toBeInstanceOf(WebUnauthorized);
    await expect(fetchBootstrap(reply(500, {}))).rejects.toThrow(/500/);
    const ok = { token: 'a'.repeat(64), engine: 'claude', version: '0.3.0' };
    await expect(fetchBootstrap(reply(200, ok))).resolves.toEqual(ok);
    await expect(fetchBootstrap(reply(200, { token: 'court' }))).rejects.toThrow();
  });

  it('connexion : message d’erreur du serveur', async () => {
    expect(await webLogin('x', reply(200, { ok: true }))).toEqual({ ok: true });
    expect(await webLogin('x', reply(401, { error: 'Mot de passe incorrect' }))).toEqual({
      ok: false,
      error: 'Mot de passe incorrect',
    });
    expect(await webLogin('x', reply(502, 'oops'))).toEqual({ ok: false, error: 'Erreur 502' });
  });
});
