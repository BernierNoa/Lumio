import { describe, expect, it } from 'vitest';
import {
  MEMORY_CONTEXT_MAX_CHARS,
  MEMORY_MAX_PER_SCOPE,
  MemoryService,
  projectScopeId,
} from '../src/memory';
import { openStorage } from '../src/storage/db';

const svc = () => new MemoryService(openStorage(':memory:').raw);

describe('mémoire persistante', () => {
  it('dédoublonne, cherche en plein texte et oublie', () => {
    const m = svc();
    m.remember('Je préfère les réponses en français');
    m.remember('  je préfère les RÉPONSES en  français ');
    expect(m.list()).toHaveLength(1);
    expect(m.search('français')).toHaveLength(1);
    expect(m.search('anglais')).toHaveLength(0);
    expect(m.forget('réponses')).toBe(1);
    expect(m.list()).toHaveLength(0);
    expect(m.search('français')).toHaveLength(0);
  });

  it('isole les faits de projet et exige une portée', () => {
    const m = svc();
    m.remember('global', { scope: 'global' });
    m.remember('spécifique A', { scope: 'project', scopeId: 'code:a' });
    expect(() => m.remember('x', { scope: 'project' })).toThrow();
    expect(m.list('code:a')).toHaveLength(2);
    expect(m.list('code:b')).toHaveLength(1);
    expect(projectScopeId({ projectId: 'a', chatProjectId: null })).toBe('code:a');
  });

  it('borne le bloc injecté, épinglés en premier, et rien si vide', () => {
    const m = svc();
    expect(m.contextOf({ projectId: null, chatProjectId: null })).toBeUndefined();
    for (let i = 0; i < 100; i++) m.remember(`fait numéro ${i} ${'x'.repeat(100)}`);
    m.remember('IMPORTANT épinglé', { pinned: true });
    const ctx = m.contextOf({ projectId: null, chatProjectId: null })!;
    expect(ctx.length).toBeLessThanOrEqual(MEMORY_CONTEXT_MAX_CHARS);
    expect(ctx).toContain('IMPORTANT épinglé');
  });

  it('évince les plus anciens non épinglés au-delà du plafond', () => {
    const m = svc();
    m.remember('gardé', { pinned: true });
    for (let i = 0; i < MEMORY_MAX_PER_SCOPE + 5; i++) m.remember(`fait ${i}`);
    expect(m.list().length).toBeLessThanOrEqual(MEMORY_MAX_PER_SCOPE + 1);
    expect(m.list().some((i) => i.content === 'gardé')).toBe(true);
  });
});
