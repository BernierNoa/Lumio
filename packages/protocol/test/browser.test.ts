import { describe, expect, it } from 'vitest';
import {
  BrowserRequestSchema,
  ClientMessageSchema,
  detectLocalUrls,
  isAllowedBrowserUrl,
  normalizeBrowserUrl,
} from '../src/index';

describe('navigateur intégré — adresses', () => {
  it('n’autorise que http(s) et about:blank', () => {
    expect(isAllowedBrowserUrl('https://exemple.fr')).toBe(true);
    expect(isAllowedBrowserUrl('http://localhost:5173/a?b=1')).toBe(true);
    expect(isAllowedBrowserUrl('about:blank')).toBe(true);
    for (const bad of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'chrome://settings',
      'data:text/html,x',
      'ftp://x',
      '',
    ])
      expect(isAllowedBrowserUrl(bad), bad).toBe(false);
  });

  it('normalise la saisie de la barre d’adresse', () => {
    expect(normalizeBrowserUrl('localhost:5173')).toBe('http://localhost:5173');
    expect(normalizeBrowserUrl('127.0.0.1:8080/app')).toBe('http://127.0.0.1:8080/app');
    expect(normalizeBrowserUrl('exemple.fr/page')).toBe('https://exemple.fr/page');
    expect(normalizeBrowserUrl('  https://a.b  ')).toBe('https://a.b');
    expect(normalizeBrowserUrl('file:///C:/x')).toBeNull();
    expect(normalizeBrowserUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeBrowserUrl('   ')).toBeNull();
  });

  it('repère les serveurs de développement locaux dans une sortie (couleurs ANSI comprises)', () => {
    const out =
      '\x1b[32m  ➜  Local:\x1b[39m   \x1b[36mhttp://localhost:5173/\x1b[39m\n  Network: http://192.168.1.2:5173/\n' +
      'Server on http://0.0.0.0:3000. Docs: https://vite.dev and http://127.0.0.1:8000/api,';
    expect(detectLocalUrls(out)).toEqual([
      'http://localhost:5173/',
      'http://localhost:3000',
      'http://127.0.0.1:8000/api',
    ]);
    expect(detectLocalUrls('aucune adresse ici')).toEqual([]);
  });
});

describe('navigateur intégré — messages', () => {
  it('pont : refuse une URL interdite, une référence ou une touche inconnue', () => {
    const base = { type: 'lumio:browser', id: 1 } as const;
    expect(
      BrowserRequestSchema.safeParse({ ...base, op: 'navigate', url: 'https://a.fr' }).success,
    ).toBe(true);
    expect(
      BrowserRequestSchema.safeParse({ ...base, op: 'navigate', url: 'file:///x' }).success,
    ).toBe(false);
    expect(BrowserRequestSchema.safeParse({ ...base, op: 'click', ref: 'e12' }).success).toBe(true);
    expect(BrowserRequestSchema.safeParse({ ...base, op: 'click', ref: '#id' }).success).toBe(
      false,
    );
    expect(BrowserRequestSchema.safeParse({ ...base, op: 'press', key: 'Enter' }).success).toBe(
      true,
    );
    expect(BrowserRequestSchema.safeParse({ ...base, op: 'press', key: 'Control+W' }).success).toBe(
      false,
    );
    const parsed = BrowserRequestSchema.parse({ ...base, op: 'type', ref: 'e1', text: 'x' });
    expect(parsed).toMatchObject({ source: 'user', submit: false });
  });

  it('commande WebSocket : browser.navigate validée', () => {
    expect(
      ClientMessageSchema.safeParse({
        id: 'c1',
        type: 'browser.navigate',
        url: 'http://localhost:1',
      }).success,
    ).toBe(true);
    expect(
      ClientMessageSchema.safeParse({ id: 'c1', type: 'browser.navigate', url: 'file:///x' })
        .success,
    ).toBe(false);
  });
});
