import { describe, expect, it } from 'vitest';
import {
  compact,
  limitLevel,
  resetIn,
  splitMarks,
  windowLabel,
} from '../src/renderer/src/usage/usage-logic';
import { findShortcut } from '../src/renderer/src/shortcuts';

describe('quotas : affichage', () => {
  it('formate les tokens et les remises à zéro', () => {
    expect(compact(950)).toBe('950');
    expect(compact(1234)).toBe('1,2 k');
    expect(compact(3_400_000)).toBe('3,4 M');
    expect(resetIn(undefined, 0)).toBe('');
    expect(resetIn(1000, 2000)).toBe('remise à zéro');
    expect(resetIn(30 * 60_000, 0)).toBe('dans 30 min');
    expect(resetIn(125 * 60_000, 0)).toBe('dans 2 h 05');
    expect(resetIn(5 * 86_400_000, 0)).toBe('dans 5 j');
    expect(windowLabel('five_hour')).toBe('Fenêtre de 5 heures');
    expect(windowLabel('weird_one')).toBe('weird one');
  });

  it('classe les fenêtres de limite', () => {
    expect(limitLevel({ utilization: 0.5, expired: false })).toBe('ok');
    expect(limitLevel({ utilization: 0.8, expired: false })).toBe('warn');
    expect(limitLevel({ status: 'allowed_warning', expired: false })).toBe('warn');
    expect(limitLevel({ status: 'rejected', expired: false })).toBe('danger');
    expect(limitLevel({ utilization: 1, expired: true })).toBe('ok');
  });
});

describe('recherche globale', () => {
  it('découpe les passages trouvés', () => {
    expect(splitMarks('a \u0002bc\u0003 d')).toEqual([
      { text: 'a ', mark: false },
      { text: 'bc', mark: true },
      { text: ' d', mark: false },
    ]);
  });

  it('Ctrl+Maj+F ouvre la recherche', () => {
    const e = { key: 'F', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true };
    expect(findShortcut(e)?.id).toBe('search');
  });
});

import { elapsedLabel, exhaustedAt, paceVerdict, windowElapsed } from '../src/renderer/src/usage/usage-logic';

describe('quotas : rythme et marqueur « maintenant »', () => {
  const now = 1_000_000_000_000;
  const lim = (window: string, utilization: number, resetsAt: number) => ({
    provider: 'claude' as const,
    window,
    utilization,
    resetsAt,
    updatedAt: now,
    expired: false,
  });
  it('calcule l’avancement et son libellé', () => {
    const el = windowElapsed('five_hour', now + 3_600_000 * 3.6, now)!;
    expect(el).toBeCloseTo(0.28, 2);
    expect(elapsedLabel('five_hour', el)).toBe('Maintenant : 1 h 24 min sur 5 h');
    expect(elapsedLabel('seven_day', 0.5)).toBe('Maintenant : jour 4 sur 7');
    expect(windowElapsed('overage', now + 1, now)).toBeNull();
  });
  it('juge le rythme', () => {
    const half = now + 2.5 * 3_600_000;
    expect(paceVerdict([lim('five_hour', 0.15, half)], now)?.level).toBe('ok');
    expect(paceVerdict([lim('five_hour', 0.6, half)], now)?.level).toBe('danger');
    expect(paceVerdict([], now)).toBeNull();
  });
  it('nomme le CLI menacé et estime quand la fenêtre sera pleine', () => {
    const day = 86_400_000;
    // Mois Go : 10 jours écoulés sur 30, 50 % consommés → plein dans 10 jours.
    const month = { ...lim('monthly', 0.5, now + 20 * day), provider: 'opencode' as const };
    expect(exhaustedAt(month, now)).toBeCloseTo(now + 10 * day, -3);
    expect(paceVerdict([lim('five_hour', 0.1, now + 3_600_000), month], now)).toMatchObject({
      level: 'danger',
      text: expect.stringMatching(/^OpenCode \(mois\) : .*dans 10 j/),
    });
    expect(exhaustedAt(lim('five_hour', 0.15, now + 2.5 * 3_600_000), now)).toBeNull();
    expect(elapsedLabel('monthly', 0.5)).toBe('Maintenant : jour 16 sur 30');
    expect(windowElapsed('five_hour:3p', now + 2.5 * 3_600_000, now)).toBeCloseTo(0.5);
  });
});
