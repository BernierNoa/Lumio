import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';
import type { QueryFn } from '../src/adapters/claude';
import { parseClaudeRateLimits, probeClaudeQuotas } from '../src/claude-quotas';

const NOW = Date.UTC(2026, 11, 30, 17);
const win = (utilization: number | null, resets_at: string | null, precise?: number) => ({
  utilization,
  resets_at,
  ...(precise === undefined ? {} : { utilization_precise: precise }),
});

/** Faux SDK : `usage` répond à la commande de contrôle. */
function fakeQuery(usage: () => Promise<unknown>) {
  const close = vi.fn();
  const fn = vi.fn(
    () =>
      ({
        usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: usage,
        close,
      }) as unknown as Query,
  );
  return { queryFn: fn as unknown as QueryFn, fn, close };
}

describe('quotas Claude (/usage du SDK)', () => {
  it('lit les fenêtres 5 h et semaine, ignore les champs vides ou internes', () => {
    const limits = parseClaudeRateLimits(
      {
        five_hour: win(33, '2026-12-30T19:00:00.412+00:00', 32.3),
        seven_day: win(85, '2027-01-02T09:00:00+00:00'),
        seven_day_opus: null,
        cinder_cove: win(99, null),
        extra_usage: { is_enabled: false, utilization: 0 },
        model_scoped: [],
      },
      NOW,
    );
    expect(limits).toEqual([
      {
        window: 'five_hour',
        utilization: expect.closeTo(0.323),
        resetsAt: Date.UTC(2026, 11, 30, 19),
        status: 'allowed',
        provider: 'claude',
        updatedAt: NOW,
        expired: false,
        source: 'cli_probe',
      },
      expect.objectContaining({
        window: 'seven_day',
        utilization: 0.85,
        status: 'allowed_warning',
      }),
    ]);
  });

  it('limite atteinte : le pourcentage arrondi fait foi', () => {
    const [l] = parseClaudeRateLimits({ five_hour: win(100, null, 99.7) }, NOW);
    expect(l).toMatchObject({ utilization: 1, status: 'rejected' });
  });

  it('fenêtre pas encore ouverte : 0 % sans heure de remise à zéro ; illisible : rien', () => {
    const [l] = parseClaudeRateLimits({ five_hour: win(0, null) }, NOW);
    expect(l).toMatchObject({ utilization: 0, status: 'allowed', expired: false });
    expect(l).not.toHaveProperty('resetsAt');
    expect(parseClaudeRateLimits({ five_hour: win(null, null) }, NOW)).toEqual([]);
    expect(parseClaudeRateLimits(null, NOW)).toEqual([]);
  });

  it('limites par modèle : une fenêtre par famille, sans doublon', () => {
    const limits = parseClaudeRateLimits(
      {
        seven_day_opus: win(10, null),
        model_scoped: [
          { display_name: 'Fable', ...win(40, null) },
          { display_name: 'Claude Opus', ...win(99, null) },
        ],
      },
      NOW,
    );
    expect(limits.map((l) => [l.window, l.label, l.utilization])).toEqual([
      ['seven_day_opus', undefined, 0.1],
      ['seven_day_fable', 'Semaine — Fable', 0.4],
    ]);
  });

  it('interroge sans envoyer de message, sans clé API, puis ferme le processus', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-test');
    try {
      const { queryFn, fn, close } = fakeQuery(async () => ({
        rate_limits_available: true,
        rate_limits: { five_hour: win(20, null) },
      }));
      const limits = await probeClaudeQuotas({ queryFn, now: NOW });
      expect(limits).toHaveLength(1);
      expect(close).toHaveBeenCalledOnce();
      const [params] = fn.mock.calls[0] as unknown as Parameters<QueryFn>;
      expect(params.options).toMatchObject({
        settingSources: [],
        persistSession: false,
        tools: [],
      });
      expect(params.options?.env).not.toHaveProperty('ANTHROPIC_API_KEY');
      const sent: unknown[] = [];
      for await (const m of params.prompt) sent.push(m);
      expect(sent).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('échecs lisibles, processus toujours fermé', async () => {
    const cases: Array<[() => Promise<unknown>, RegExp]> = [
      [async () => ({ rate_limits_available: false, rate_limits: null }), /abonnement/],
      [async () => ({ rate_limits_available: true, rate_limits: null }), /pas renvoyé/],
      [() => Promise.reject(new Error('spawn claude ENOENT')), /introuvable/],
      [() => new Promise(() => undefined), /à temps/],
    ];
    for (const [usage, message] of cases) {
      const { queryFn, close } = fakeQuery(usage);
      await expect(probeClaudeQuotas({ queryFn, timeoutMs: 20 })).rejects.toThrow(message);
      expect(close).toHaveBeenCalledOnce();
    }
  });
});
