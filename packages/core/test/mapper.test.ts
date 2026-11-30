import { AgentEventDraftSchema, type AgentEventDraft } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import { SdkEventMapper } from '../src/adapters/claude-mapper';
import { loadFixture } from '../src/adapters/fake';
import { fixture } from './helpers';

describe('SdkEventMapper (table de mapping PLAN §6)', () => {
  it('dérive les événements Lumio de la fixture réelle enregistrée en Phase 0', () => {
    const mapper = new SdkEventMapper();
    const out: AgentEventDraft[] = loadFixture(fixture('claude-stream.jsonl')).flatMap((m) =>
      mapper.map(m),
    );
    const types = out.map((e) => e.type);

    expect(types.filter((t) => t === 'message.delta').length).toBeGreaterThan(0);
    expect(
      out.filter((e) => e.type === 'tool.call').map((e) => (e as { name: string }).name),
    ).toEqual(['Write', 'Read']);
    // `tool.result` et `message.completed` n'existent pas dans le SDK : dérivés.
    expect(types.filter((t) => t === 'tool.result')).toHaveLength(2);
    expect(types).toContain('message.completed');
    expect(types.at(-1)).toBe('turn.completed');
    expect(out.at(-1)).toMatchObject({ reason: 'completed' });
    for (const e of out) expect(AgentEventDraftSchema.safeParse(e).success).toBe(true);
  });

  it('error_during_execution après interrupt() devient `interrupted`, sans événement error', () => {
    const mapper = new SdkEventMapper();
    mapper.markInterrupted();
    const out = mapper.map({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      duration_ms: 12,
    });
    expect(out).toEqual([{ type: 'turn.completed', reason: 'interrupted', durationMs: 12 }]);
  });

  it('error_during_execution SANS interrupt() reste une erreur', () => {
    const mapper = new SdkEventMapper();
    const out = mapper.map({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      errors: ['boom'],
      duration_ms: 3,
    });
    expect(out.map((e) => e.type)).toEqual(['error', 'turn.completed']);
    expect(out[0]).toMatchObject({ code: 'error_during_execution', message: 'boom' });
    expect(out[1]).toMatchObject({ reason: 'error' });
  });

  it('le drapeau d’interruption ne fuit pas sur le tour suivant', () => {
    const mapper = new SdkEventMapper();
    mapper.markInterrupted();
    mapper.map({ type: 'result', subtype: 'error_during_execution', is_error: true });
    const next = mapper.map({ type: 'result', subtype: 'error_during_execution', is_error: true });
    expect(next.at(-1)).toMatchObject({ reason: 'error' });
  });

  it('TodoWrite produit aussi un plan.update', () => {
    const out = new SdkEventMapper().map({
      type: 'assistant',
      message: {
        id: 'm',
        content: [
          {
            type: 'tool_use',
            id: 't',
            name: 'TodoWrite',
            input: {
              todos: [
                { content: 'a', status: 'in_progress', activeForm: 'Faire a' },
                { content: 'b', status: 'weird' },
              ],
            },
          },
        ],
      },
    });
    expect(out.map((e) => e.type)).toEqual(['tool.call', 'plan.update']);
    expect(out[1]).toMatchObject({
      items: [
        { content: 'a', status: 'in_progress', activeForm: 'Faire a' },
        { content: 'b', status: 'pending' },
      ],
    });
  });

  it('ignore les messages sans équivalent et les entrées invalides', () => {
    const mapper = new SdkEventMapper();
    expect(mapper.map({ type: 'system', subtype: 'init' })).toEqual([]);
    expect(mapper.map({ type: 'rate_limit_event' })).toEqual([]);
    expect(mapper.map(null)).toEqual([]);
    expect(mapper.map('x')).toEqual([]);
  });
});

describe('SdkEventMapper — quotas', () => {
  it('traduit rate_limit_event (fenêtres unifiées, secondes → ms)', () => {
    const mapper = new SdkEventMapper();
    const out = mapper.map({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed_warning',
        resetsAt: 1795184400,
        rateLimitType: 'five_hour',
        unifiedWindows: {
          five_hour: { utilization: 0.82, resetsAt: 1795184400, status: 'allowed_warning' },
          seven_day: { utilization: 0.2, resetsAt: 1795251600, status: 'allowed' },
        },
      },
    });
    expect(out).toEqual([
      {
        type: 'rate.limit',
        status: 'allowed_warning',
        windows: [
          {
            window: 'five_hour',
            utilization: 0.82,
            resetsAt: 1795184400000,
            status: 'allowed_warning',
          },
          { window: 'seven_day', utilization: 0.2, resetsAt: 1795251600000, status: 'allowed' },
        ],
      },
    ]);
  });

  it('sans fenêtres unifiées : utilise la fenêtre principale', () => {
    const out = new SdkEventMapper().map({
      type: 'rate_limit_event',
      rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', utilization: 1 },
    });
    expect(out).toEqual([
      {
        type: 'rate.limit',
        status: 'rejected',
        windows: [{ window: 'seven_day', utilization: 1, status: 'rejected' }],
      },
    ]);
  });

  it('émet le coût du tour (le total du SDK est cumulé), même après une remise à zéro', () => {
    const mapper = new SdkEventMapper();
    const cost = (total: number) => {
      const e = mapper.map({
        type: 'result',
        subtype: 'success',
        total_cost_usd: total,
        duration_ms: 1,
      });
      return (e[0] as { costUsd?: number }).costUsd;
    };
    expect(cost(0.001)).toBeCloseTo(0.001);
    expect(cost(0.004)).toBeCloseTo(0.003);
    expect(cost(0.0005)).toBeCloseTo(0.0005);
  });
});
