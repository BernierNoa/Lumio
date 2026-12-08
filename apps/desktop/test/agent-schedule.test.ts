import { parseCron } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import {
  buildCron,
  describeCron,
  parseSchedule,
} from '../src/renderer/src/agents/agents-controller';

describe('planification des agents', () => {
  it('chaque lundi à 6 h', () => {
    const s = { ...parseSchedule(null), mode: 'weekly' as const, days: [1], hour: 6, minute: 0 };
    expect(buildCron(s)).toBe('0 6 * * 1');
    expect(describeCron('0 6 * * 1')).toBe('le lundi à 6 h 00');
  });
  it('tous les jours à 15 h', () => {
    const s = { ...parseSchedule(null), mode: 'daily' as const, hour: 15, minute: 0 };
    expect(buildCron(s)).toBe('0 15 * * *');
    expect(describeCron('0 15 * * *')).toBe('chaque jour à 15 h 00');
  });
  it('relit une expression et reste valide', () => {
    for (const e of ['30 7 * * 1-5', '0 9 * * 1,3,5', '0 8 15 * *', '15 * * * *']) {
      const s = parseSchedule(e);
      expect(s.mode).not.toBe('custom');
      expect(buildCron(s)).toBe(e);
      expect(parseCron(buildCron(s)!)).not.toBeNull();
    }
    expect(parseSchedule('*/5 9-18 * * 1-5').mode).toBe('custom');
  });
  it('décrit plusieurs jours et le mensuel', () => {
    expect(describeCron('0 9 * * 1,3,5')).toBe('le lundi, mercredi, vendredi à 9 h 00');
    expect(describeCron('0 8 1 * *')).toBe('le 1er de chaque mois à 8 h 00');
  });
});
