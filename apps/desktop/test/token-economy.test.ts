import type { AgentEvent } from '@lumio/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  BrowserController,
  dedupeConsoleLines,
  type BrowserViewHandle,
  type BrowserWebContents,
} from '../src/main/browser';
import { CACHE_TTL_MS, contextUsage, isCacheExpiredAdvice } from '../src/renderer/src/chat/context';
import {
  IMAGE_MAX_EDGE,
  estimateImageTokens,
  estimateMediaTokens,
  fitImageDimensions,
} from '../src/renderer/src/chat/media';

describe('Vague 1 — économie de tokens (@lumio/desktop)', () => {
  it('fitImageDimensions conserve les petites images et réduit les images 4K à 1568 px max', () => {
    expect(fitImageDimensions(800, 600)).toEqual({ width: 800, height: 600, resized: false });
    const uhd = fitImageDimensions(3840, 2160);
    expect(uhd.resized).toBe(true);
    expect(uhd.width).toBe(IMAGE_MAX_EDGE);
    expect(uhd.height).toBe(882);

    const portrait = fitImageDimensions(1000, 3136);
    expect(portrait).toEqual({ width: 500, height: IMAGE_MAX_EDGE, resized: true });
  });

  it('estime le poids en tokens des images et PDF', () => {
    expect(estimateImageTokens(1568, 750)).toBe(1568);
    expect(estimateImageTokens(3136, 1500)).toBe(1568); // redimensionné avant calcul
    expect(estimateMediaTokens({ kind: 'pdf', size: 100_000, estimatedTokens: 4200 })).toBe(4200);
    expect(estimateMediaTokens({ kind: 'pdf', size: 100_000, pages: 4 })).toBe(2600);
    expect(estimateMediaTokens({ kind: 'image', size: 50_000, width: 750, height: 750 })).toBe(750);
  });

  it('dedupeConsoleLines regroupe les répétitions consécutives et borne la sortie', () => {
    const out = dedupeConsoleLines(['[error] boom', '[error] boom', '[error] boom', '[log] ok']);
    expect(out).toEqual(['[error] boom (×3)', '[log] ok']);

    const many = Array.from({ length: 100 }, (_, i) => `[log] #${i}`);
    expect(dedupeConsoleLines(many, 10)).toHaveLength(10);
    expect(dedupeConsoleLines(many, 10)[0]).toBe('[log] #90');
  });

  it('BrowserController capture en JPEG 1024 px et déduplique la console', async () => {
    const listeners = new Map<string, Array<(...a: unknown[]) => void>>();
    const resizeCalls: number[] = [];
    const jpegCalls: number[] = [];
    const wc = {
      loadURL: vi.fn(async () => undefined),
      getURL: () => 'https://example.test/',
      getTitle: () => 'Test',
      isLoading: () => false,
      reload: vi.fn(),
      stop: vi.fn(),
      navigationHistory: {
        canGoBack: () => false,
        canGoForward: () => false,
        goBack: vi.fn(),
        goForward: vi.fn(),
      },
      executeJavaScriptInIsolatedWorld: vi.fn(async () => ''),
      sendInputEvent: vi.fn(),
      insertText: vi.fn(async () => undefined),
      capturePage: async () => ({
        isEmpty: () => false,
        getSize: () => ({ width: 1920, height: 1080 }),
        resize: (o: { width: number }) => {
          resizeCalls.push(o.width);
          return {
            toPNG: () => Buffer.from('png'),
            toJPEG: (q: number) => {
              jpegCalls.push(q);
              return Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
            },
          };
        },
        toPNG: () => Buffer.from('png'),
      }),
      on: (ev: string, l: (...a: unknown[]) => void) => {
        listeners.set(ev, [...(listeners.get(ev) ?? []), l]);
      },
      setWindowOpenHandler: vi.fn(),
    };
    const view: BrowserViewHandle = {
      webContents: wc as unknown as BrowserWebContents,
      setBounds: vi.fn(),
      setVisible: vi.fn(),
      clearData: vi.fn(async () => undefined),
    };
    const ctrl = new BrowserController({
      createView: () => view,
      onState: () => undefined,
      settleMs: 0,
    });
    await ctrl.handle({
      type: 'lumio:browser',
      id: 1,
      source: 'agent',
      op: 'navigate',
      url: 'https://example.test/',
    });
    const shot = await ctrl.handle({
      type: 'lumio:browser',
      id: 2,
      source: 'agent',
      op: 'screenshot',
    });
    expect(resizeCalls).toEqual([1024]);
    expect(jpegCalls).toEqual([80]);
    expect(shot.image?.startsWith('/9j/')).toBe(true);

    for (let i = 0; i < 4; i++) {
      listeners.get('console-message')?.forEach((fn) => fn({ level: 'error', message: '404' }));
    }
    const cons = await ctrl.handle({
      type: 'lumio:browser',
      id: 3,
      source: 'agent',
      op: 'console',
    });
    expect(cons.console).toEqual(['[error] 404 (×4)']);
  });

  it('isCacheExpiredAdvice signale uniquement Claude après 5 min d’inactivité et contexte significatif', () => {
    const t0 = 1_700_000_000_000;
    const evs: AgentEvent[] = [
      {
        type: 'turn.completed',
        sessionId: 's1',
        seq: 0,
        ts: t0,
        reason: 'completed',
        durationMs: 100,
        contextTokens: 30_000,
        contextWindow: 200_000,
        usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 29_000 },
      },
    ];
    const u = contextUsage(evs)!;
    expect(u.lastTurnTs).toBe(t0);
    // Cache encore chaud (2 min)
    expect(isCacheExpiredAdvice(u, t0 + 120_000, 'claude')).toBe(false);
    // Cache expiré (> 5 min) + 30k tokens sur Claude → alerte
    expect(isCacheExpiredAdvice(u, t0 + CACHE_TTL_MS + 1000, 'claude')).toBe(true);
    // Autre fournisseur → pas d'alerte cache Anthropic
    expect(isCacheExpiredAdvice(u, t0 + CACHE_TTL_MS + 1000, 'codex')).toBe(false);
    // Petite conversation (5k tokens) → pas besoin de déranger
    expect(
      isCacheExpiredAdvice(
        { tokens: 5_000, ratio: 0.025, lastTurnTs: t0 },
        t0 + CACHE_TTL_MS + 1000,
        'claude',
      ),
    ).toBe(false);
  });
});
