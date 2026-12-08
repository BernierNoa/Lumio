import type { UpdateState } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import { friendlyUpdateError, reduceUpdate, retryDelayMs } from '../src/main/update-machine';

describe('machine de mise à jour', () => {
  it('cycle complet : recherche → téléchargement → prête', () => {
    let s: UpdateState = { state: 'idle' };
    s = reduceUpdate(s, { type: 'checking' });
    expect(s).toEqual({ state: 'checking' });
    s = reduceUpdate(s, { type: 'available', version: '0.1.9' });
    s = reduceUpdate(s, { type: 'progress', percent: 42.4 });
    expect(s).toEqual({ state: 'downloading', version: '0.1.9', percent: 42 });
    s = reduceUpdate(s, { type: 'downloaded', version: '0.1.9' });
    expect(s).toEqual({ state: 'ready', version: '0.1.9' });
  });
  it('une version prête n’est jamais écrasée par une erreur ou une nouvelle recherche', () => {
    const ready: UpdateState = { state: 'ready', version: '0.1.9' };
    expect(reduceUpdate(ready, { type: 'error', message: 'x', at: 1 })).toBe(ready);
    expect(reduceUpdate(ready, { type: 'checking' })).toBe(ready);
    expect(reduceUpdate(ready, { type: 'none', at: 1 })).toBe(ready);
  });
  it('la progression reste entre 0 et 100 et ignore les évènements hors téléchargement', () => {
    const d: UpdateState = { state: 'downloading', version: '1', percent: 10 };
    expect(reduceUpdate(d, { type: 'progress', percent: 250 })).toMatchObject({ percent: 100 });
    const idle: UpdateState = { state: 'idle' };
    expect(reduceUpdate(idle, { type: 'progress', percent: 5 })).toBe(idle);
  });
  it('les tentatives s’espacent puis plafonnent à 30 min', () => {
    expect([1, 2, 3].map(retryDelayMs)).toEqual([60_000, 120_000, 240_000]);
    expect(retryDelayMs(20)).toBe(30 * 60_000);
  });
});

describe('messages d’erreur de mise à jour', () => {
  it('traduit les causes courantes', () => {
    expect(friendlyUpdateError(new Error('Cannot find latest.yml: 404 Not Found'))).toMatch(
      /introuvable/,
    );
    expect(friendlyUpdateError(new Error('net::ERR_INTERNET_DISCONNECTED'))).toBe(
      'réseau indisponible',
    );
    expect(friendlyUpdateError(new Error('délai dépassé'))).toBe('délai dépassé');
    expect(friendlyUpdateError('boom\nstack')).toBe('boom');
  });
});
