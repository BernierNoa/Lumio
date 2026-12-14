import type { AgentEvent, MemoryItemInfo } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import { buildTranscript } from '../src/renderer/src/chat/transcript';
import {
  buildMemoryExport,
  parseMemoryFiles,
  parseMemoryImport,
} from '../src/renderer/src/memory/memory-controller';

const item = (over: Partial<MemoryItemInfo>): MemoryItemInfo => ({
  id: 'i1',
  scope: 'global',
  scopeId: '',
  scopeLabel: '',
  content: 'Réponds en français',
  category: 'preference',
  tags: ['style'],
  entities: [],
  importance: 4,
  confidence: 1,
  status: 'active',
  supersededBy: null,
  sourceType: 'manual',
  sourceSession: null,
  pinned: false,
  uses: 3,
  lastAccessedAt: 2,
  expiresAt: null,
  archivedAt: null,
  hasEmbedding: false,
  createdAt: 1,
  updatedAt: 2,
  ...over,
});

describe('page Mémoire : export / import v2', () => {
  it('exporte un format portable v2 puis le relit à l’identique', () => {
    const json = buildMemoryExport([
      item({ pinned: true }),
      item({ id: 'i2', scope: 'project', scopeId: 'code:p', content: 'Convention X', category: 'decision' }),
    ]);
    expect(json).not.toContain('uses');
    expect(json).not.toContain('"id"');
    const back = parseMemoryImport(json);
    expect(back).toHaveLength(2);
    expect(back[0]).toMatchObject({ content: 'Réponds en français', pinned: true, category: 'preference' });
    expect(back[1]).toMatchObject({ scope: 'project', scopeId: 'code:p', category: 'decision' });
  });

  it('accepte un tableau JSON et du Markdown (filtre le frontmatter YAML et nettoie les wikilinks)', () => {
    expect(parseMemoryImport('["a", {"content":"b","pinned":true}]').map((i) => i.content)).toEqual(
      ['a', 'b'],
    );
    expect(
      parseMemoryImport('- Utilise pnpm\n* Réponds en français\n\n3. Tests Vitest').map(
        (i) => i.content,
      ),
    ).toEqual(['Utilise pnpm', 'Réponds en français', 'Tests Vitest']);

    const obsidian = `---
name: "investing"
description: "Personal investing via PEA"
---
- Portefeuille PEA chez Boursorama
- A écarté [[elevenlogs]] pour le projet ML
`;
    const parsed = parseMemoryImport(obsidian, 'investing.md');
    expect(parsed).toHaveLength(2);
    expect(parsed.every((p) => !p.content.startsWith('name:') && !p.content.startsWith('description:'))).toBe(true);
    expect(parsed[1]?.content).toBe('A écarté elevenlogs pour le projet ML');
    expect(parsed[1]?.entities).toEqual(['elevenlogs']);
    expect(parsed[0]?.tags).toContain('investing');
  });

  it('combine plusieurs fichiers importés et refuse les fichiers invalides', () => {
    const multi = parseMemoryFiles([
      { name: 'a.md', content: '- Fait A' },
      { name: 'b.md', content: '- Fait B' },
    ]);
    expect(multi.map((i) => i.content)).toEqual(['Fait A', 'Fait B']);

    expect(() => parseMemoryImport('  ')).toThrow(/vide/);
    expect(() => parseMemoryImport('{oups')).toThrow(/JSON invalide/);
    expect(() => parseMemoryImport('{"autre":1}')).toThrow(/Format non reconnu/);
    expect(() => parseMemoryImport('[{"content":"x","scope":"project"}]')).toThrow(/Aucun fait/);
  });

  it('regroupe les événements memory.updated consécutifs en une seule pill dans le transcript', () => {
    const events: AgentEvent[] = [
      { type: 'message.user', sessionId: 's1', seq: 1, ts: 1, text: 'bonjour' },
      {
        type: 'memory.updated',
        sessionId: 's1',
        seq: 2,
        ts: 2,
        action: 'added',
        memoryId: 'm1',
        content: 'Fait 1',
        source: 'auto_extract',
      },
      {
        type: 'memory.updated',
        sessionId: 's1',
        seq: 3,
        ts: 3,
        action: 'added',
        memoryId: 'm2',
        content: 'Fait 2',
        source: 'auto_extract',
      },
    ];
    const transcript = buildTranscript(events);
    expect(transcript).toHaveLength(2);
    expect(transcript[1]?.kind).toBe('memory');
    if (transcript[1]?.kind === 'memory') {
      expect(transcript[1].entries).toHaveLength(2);
      expect(transcript[1].entries.map((e) => e.memoryId)).toEqual(['m1', 'm2']);
    }
  });
});
