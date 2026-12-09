import type { MemoryItemInfo } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import { buildMemoryExport, parseMemoryImport } from '../src/renderer/src/memory/memory-controller';

const item = (over: Partial<MemoryItemInfo>): MemoryItemInfo => ({
  id: 'i1',
  scope: 'global',
  scopeId: '',
  scopeLabel: '',
  content: 'Réponds en français',
  pinned: false,
  uses: 3,
  createdAt: 1,
  updatedAt: 2,
  ...over,
});

describe('page Mémoire : export / import', () => {
  it('exporte un format portable puis le relit à l’identique', () => {
    const json = buildMemoryExport([
      item({ pinned: true }),
      item({ id: 'i2', scope: 'project', scopeId: 'code:p', content: 'Convention X' }),
    ]);
    expect(json).not.toContain('uses');
    expect(json).not.toContain('"id"');
    const back = parseMemoryImport(json);
    expect(back).toHaveLength(2);
    expect(back[0]).toMatchObject({ content: 'Réponds en français', pinned: true });
    expect(back[1]).toMatchObject({ scope: 'project', scopeId: 'code:p' });
  });

  it('accepte un tableau JSON et du texte brut (une ligne = un fait)', () => {
    expect(parseMemoryImport('["a", {"content":"b","pinned":true}]').map((i) => i.content)).toEqual(
      ['a', 'b'],
    );
    expect(
      parseMemoryImport('- Utilise pnpm\n* Réponds en français\n\n3. Tests Vitest').map(
        (i) => i.content,
      ),
    ).toEqual(['Utilise pnpm', 'Réponds en français', 'Tests Vitest']);
  });

  it('refuse les fichiers vides, invalides ou sans fait exploitable', () => {
    expect(() => parseMemoryImport('  ')).toThrow(/vide/);
    expect(() => parseMemoryImport('{oups')).toThrow(/JSON invalide/);
    expect(() => parseMemoryImport('{"autre":1}')).toThrow(/Format non reconnu/);
    expect(() => parseMemoryImport('[{"content":"x","scope":"project"}]')).toThrow(/Aucun fait/);
  });
});
