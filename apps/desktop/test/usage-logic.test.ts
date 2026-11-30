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
