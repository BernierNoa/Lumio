import type { AgentEvent } from '@lumio/protocol';
import { describe, expect, it, vi } from 'vitest';
import { contextUsage, formatTokens } from '../src/renderer/src/chat/context';
import { buildTranscript } from '../src/renderer/src/chat/transcript';
import type { CoreClient } from '../src/renderer/src/core/client';
import { SkillsController } from '../src/renderer/src/skills/skills-controller';

const base = { sessionId: 's', ts: 0 };
const turn = (seq: number, extra: Record<string, unknown>) =>
  ({
    ...base,
    seq,
    type: 'turn.completed',
    reason: 'completed',
    durationMs: 1,
    ...extra,
  }) as AgentEvent;

describe('jauge de contexte', () => {
  it('prend le contexte du dernier tour, puis celui après compaction ; cumule cache et coût', () => {
    const events: AgentEvent[] = [
      turn(1, {
        usage: {
          inputTokens: 2,
          outputTokens: 50,
          cacheReadTokens: 9000,
          cacheCreationTokens: 4000,
        },
        costUsd: 0.01,
        contextTokens: 13_002,
        contextWindow: 200_000,
      }),
      turn(2, {
        usage: {
          inputTokens: 3,
          outputTokens: 80,
          cacheReadTokens: 120_000,
          cacheCreationTokens: 1000,
        },
        costUsd: 0.02,
        contextTokens: 121_003,
      }),
    ];
    const u = contextUsage(events)!;
    expect(u).toMatchObject({
      tokens: 121_003,
      window: 200_000,
      turns: 2,
      cacheRead: 129_000,
      outputTokens: 130,
    });
    expect(u.ratio).toBeCloseTo(0.605, 3);
    expect(u.costUsd).toBeCloseTo(0.03);

    events.push({
      ...base,
      seq: 3,
      type: 'context.compacted',
      trigger: 'manual',
      preTokens: 121_003,
      postTokens: 8000,
    } as AgentEvent);
    expect(contextUsage(events)?.tokens).toBe(8000);
    expect(contextUsage([turn(1, { usage: { inputTokens: 1, outputTokens: 1 } })])).toBeNull();
    expect(contextUsage(undefined)).toBeNull();
  });

  it('formatage et repère de compaction dans la conversation', () => {
    expect(formatTokens(950)).toBe('950');
    expect(formatTokens(13_002).replace(/\s/g, ' ')).toBe('13 k');
    expect(formatTokens(2_400).replace(/\s/g, ' ')).toBe('2,4 k');
    const items = buildTranscript([
      {
        ...base,
        seq: 1,
        type: 'context.compacted',
        trigger: 'auto',
        preTokens: 150_000,
        postTokens: 9000,
      } as AgentEvent,
    ]);
    expect(items).toEqual([
      { kind: 'compacted', seq: 1, trigger: 'auto', preTokens: 150_000, postTokens: 9000 },
    ]);
  });
});

describe('SkillsController', () => {
  it('liste, active, enregistre (renommage) et propage les erreurs du cœur au formulaire', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const skills = [
      { id: 'lumio:revue', name: 'revue', description: 'd', source: 'lumio', enabled: true },
    ];
    const client = {
      request: vi.fn((cmd: Record<string, unknown>) => {
        calls.push(cmd);
        if (cmd['type'] === 'skills.save' && (cmd['skill'] as { name: string }).name === 'doublon')
          return Promise.reject(new Error('Un skill « doublon » existe déjà'));
        return Promise.resolve({ type: 'reply', id: 'x', command: cmd['type'], data: { skills } });
      }),
    } as unknown as CoreClient;
    const c = new SkillsController(client);
    await c.refresh();
    expect(c.store.getState()).toMatchObject({ loaded: true, skills });
    await c.setEnabled('simplify', true);
    expect(calls.at(-1)).toEqual({ type: 'skills.setEnabled', skillId: 'simplify', enabled: true });
    await c.save({ name: 'relecture', description: 'd', instructions: 'i' }, 'revue');
    expect(calls.at(-1)).toMatchObject({ type: 'skills.save', previousName: 'revue' });
    await expect(c.save({ name: 'doublon', description: 'd', instructions: '' })).rejects.toThrow(
      /existe déjà/,
    );
  });
});
