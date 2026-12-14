import {
  containsMemorySecret,
  decodeClientMessage,
  parseMemoryText,
} from '@lumio/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import {
  MEMORY_CONTEXT_MAX_CHARS,
  MEMORY_MAX_PER_SCOPE,
  MemoryService,
  projectScopeId,
  type MemoryEmbeddingProvider,
} from '../src/memory';
import { consolidateMemories, extractMemoriesFromSession } from '../src/memory-extract';
import { startCore, type CoreHandle } from '../src/server';
import { openStorage } from '../src/storage/db';
import { fixture, waitFor } from './helpers';

const svc = () => new MemoryService(openStorage(':memory:').raw);

/** Faux fournisseur d'embeddings déterministe pour tester la recherche vectorielle cross-lingue FR/EN. */
function fakeEmbedder(): MemoryEmbeddingProvider {
  const vecFor = (text: string): Float32Array => {
    const t = text.toLowerCase();
    // 4 axes sémantiques : [investissement/pea, école/ingénieur, sport/fitness, dev/lumio]
    const v = new Float32Array([
      /(pea|etf|invest|bourse|boursorama|nasdaq|acwi)/.test(t) ? 1 : 0.05,
      /(insa|polytech|ingénieur|ecole|école|candidature|alternance|but2)/.test(t) ? 1 : 0.05,
      /(sport|muscu|gym|cardio|salle|nutrition|fitness)/.test(t) ? 1 : 0.05,
      /(lumio|pnpm|typescript|sqlite|code|github|ml|python)/.test(t) ? 1 : 0.05,
    ]);
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    for (let i = 0; i < v.length; i++) v[i]! /= norm;
    return v;
  };
  return {
    modelId: 'fake-multilingual-v1',
    dims: 4,
    isReady: () => true,
    embedPassage: async (t) => vecFor(t),
    embedQuery: async (t) => vecFor(t),
  };
}

describe('mémoire persistante v2', () => {
  it('dédoublonne, cherche en plein texte (sans stop-words) et oublie (soft-delete restaurable)', () => {
    const m = svc();
    const first = m.remember('Je préfère les réponses en français');
    m.remember('  je préfère les RÉPONSES en  français ');
    expect(m.list()).toHaveLength(1);
    expect(m.search('réponses en français')).toHaveLength(1);
    expect(m.search('anglais')).toHaveLength(0);

    expect(m.forget('réponses')).toBe(1);
    expect(m.list()).toHaveLength(0);
    expect(m.search('français')).toHaveLength(0);

    // Corbeille restaurable + purge définitive
    expect(m.listAll({ includeArchived: true })).toHaveLength(1);
    expect(m.restore(first.id)?.status).toBe('active');
    expect(m.list()).toHaveLength(1);
    expect(m.purge(first.id)).toBe(1);
    expect(m.listAll({ includeArchived: true })).toHaveLength(0);
  });

  it('refuse les secrets et découpe sans tronquer au milieu d’un mot', () => {
    const m = svc();
    expect(containsMemorySecret('ma clé est sk-ant-api03-abcdefghijklmnopqrstuvwxyz')).toBe(true);
    expect(() => m.remember('Voici ma clé sk-ant-api03-abcdefghijklmnopqrstuvwxyz')).toThrow(/secret/i);

    const longSentence = 'Phrase complète numéro un. '.repeat(35);
    const saved = m.remember(longSentence);
    expect(saved.content.length).toBeLessThanOrEqual(600);
    expect(saved.content.endsWith('.')).toBe(true);
  });

  it('gère update, supersede (historique non destructif), expiration et graphe d’entités', () => {
    const m = svc();
    const old = m.remember('Vise INSA Rouen, INSA HdF et EPITA Rennes', {
      category: 'goal',
      entities: ['INSA Rouen', 'EPITA'],
    });
    const newer = m.remember('Vise uniquement INSA Rouen (TIIA) et Polytech Lille (ISIA)', {
      category: 'goal',
      entities: ['INSA Rouen', 'Polytech Lille'],
      replacesId: old.id,
    });
    expect(m.get(old.id)?.status).toBe('superseded');
    expect(m.get(old.id)?.supersededBy).toBe(newer.id);
    expect(m.list()).toHaveLength(1);

    const related = m.remember('Prépare un projet vélos IA pour son dossier INSA Rouen', {
      category: 'project',
      entities: ['INSA Rouen'],
    });
    const g = m.graph();
    expect(g.entities.some((e) => e.name === 'INSA Rouen' && e.count >= 2)).toBe(true);
    expect(
      g.links.some(
        (l) =>
          (l.sourceId === related.id && l.targetId === newer.id) ||
          (l.sourceId === newer.id && l.targetId === related.id),
      ),
    ).toBe(true);

    // Mise à jour inline
    const edited = m.update(newer.id, { importance: 5, pinned: true });
    expect(edited.importance).toBe(5);
    expect(edited.pinned).toBe(true);

    // Expiration automatique
    m.remember('Examen mardi prochain', { expiresAt: Date.now() - 1000 });
    expect(m.list().some((i) => i.content.includes('Examen mardi'))).toBe(false);
    expect(m.health().expired).toHaveLength(1);
  });

  it('isole les faits de projet et d’agent et exige une portée', () => {
    const m = svc();
    m.remember('global', { scope: 'global' });
    m.remember('spécifique A', { scope: 'project', scopeId: 'code:a' });
    m.remember('mémoire agent 1', { scope: 'agent', scopeId: 'agent:ag1' });
    expect(() => m.remember('x', { scope: 'project' })).toThrow();
    expect(() => m.remember('x', { scope: 'agent' })).toThrow();
    expect(m.list('code:a')).toHaveLength(2);
    expect(m.list('code:b')).toHaveLength(1);
    expect(m.list('code:b', ['agent:ag1'])).toHaveLength(2);
    expect(projectScopeId({ projectId: 'a', chatProjectId: null })).toBe('code:a');
  });

  it('borne le bloc injecté, injecte dynamiquement selon la requête et inclut les thèmes', async () => {
    const m = svc();
    const emb = fakeEmbedder();
    m.setEmbeddingProvider(emb);

    expect(m.contextOf({ projectId: null, chatProjectId: null })).toBeUndefined();
    const pea = m.remember('Personal investing via PEA with Boursorama and ACWI ETF', {
      category: 'fact',
      tags: ['investing'],
    });
    const gym = m.remember('Goes to the gym 3 times a week for strength training', {
      category: 'fact',
      tags: ['fitness'],
    });
    const dev = m.remember('Développe Lumio en TypeScript avec pnpm et SQLite', {
      category: 'project',
      tags: ['lumio'],
    });
    const pref = m.remember('Réponds toujours en français', {
      category: 'preference',
      pinned: true,
    });
    await m.indexMissingEmbeddings();
    expect(m.get(pea.id)?.hasEmbedding).toBe(true);

    // Requête en français sur la bourse → retrouve le fait EN sur le PEA grâce aux embeddings !
    const hits = await m.searchHybrid('conseil bourse pour investir mon argent', '', 3);
    expect(hits[0]?.item.id).toBe(pea.id);
    expect(hits.some((h) => h.item.id === gym.id)).toBe(false);

    // Contexte dynamique pour une question sur Lumio
    const built = await m.contextOfAsync(
      { projectId: null, chatProjectId: null },
      'Comment améliorer le code TypeScript de Lumio ?',
      { budgetChars: 1200 },
    );
    expect(built.block).toBeDefined();
    expect(built.block!.length).toBeLessThanOrEqual(1200);
    expect(built.block).toContain(pref.content);
    expect(built.block).toContain(dev.content);
    expect(built.block).toContain('<topics>');

    // Test plafond strict avec 100 faits
    for (let i = 0; i < 100; i++) m.remember(`fait numéro ${i} ${'x'.repeat(100)}`);
    const ctx = m.contextOf({ projectId: null, chatProjectId: null })!;
    expect(ctx.length).toBeLessThanOrEqual(MEMORY_CONTEXT_MAX_CHARS);
    expect(ctx).toContain('Réponds toujours en français');
  });

  it('diagnostique et nettoie les artefacts YAML, et synchronise .lumio/memory.md', () => {
    const m = svc();
    m.remember('---');
    m.remember('name: "investing"');
    m.remember('description: "Personal investing via PEA"');
    m.remember('Utilise pnpm dans ce repo', { scope: 'project', scopeId: 'code:p1', pinned: true });

    const h = m.health();
    expect(h.yamlArtifacts).toHaveLength(3);
    expect(m.cleanup({ removeYaml: true })).toBe(3);
    expect(m.listAll()).toHaveLength(1);

    const md = m.exportProjectMarkdown('code:p1', 'Lumio');
    expect(md).toContain('[pin] Utilise pnpm dans ce repo');
    const m2 = svc();
    expect(m2.importProjectMarkdown('code:p1', md)).toBe(1);
    const imported = m2.list('code:p1')[0]!;
    expect(imported.content).toBe('Utilise pnpm dans ce repo');
    expect(imported.pinned).toBe(true);
  });

  it('parse proprement un fichier Markdown Obsidian avec frontmatter YAML et wikilinks', () => {
    const md = `---
name: "software-projects"
description: "Personal software work"
tags: [dev, ml]
---
# Projets IA
- A écarté [[elevenlogs]] et [[pronogoat]] pour son premier projet ML
- Utilise [[Obsidian|son coffre Obsidian]] tous les jours
---
`;
    const items = parseMemoryText(md, 'software-projects.md');
    expect(items).toHaveLength(2);
    expect(items[0]?.content).toBe('A écarté elevenlogs et pronogoat pour son premier projet ML');
    expect(items[0]?.entities).toEqual(['elevenlogs', 'pronogoat']);
    expect(items[0]?.tags).toContain('software-projects');
    expect(items[1]?.content).toBe('Utilise son coffre Obsidian tous les jours');
    expect(items[1]?.entities).toEqual(['Obsidian']);
  });

  it('gère la mémoire épisodique (résumés de sessions) et l’extraction/consolidation de secours', async () => {
    const storage = openStorage(':memory:');
    const m = new MemoryService(storage.raw);
    const now = Date.now();
    storage.raw
      .prepare(
        `INSERT INTO sessions (id, kind, title, provider, engine, permission_mode, cwd, status, created_at, updated_at)
         VALUES ('s1', 'chat', 'Choix école ingénieur', 'claude', 'fake', 'default', '/tmp', 'idle', ?, ?)`,
      )
      .run(now, now);

    const ext = await extractMemoriesFromSession({
      cwd: '/tmp',
      sessionId: 's1',
      scopeId: '',
      afterSeq: 0,
      memory: m,
      force: true,
      events: [
        {
          type: 'message.user',
          sessionId: 's1',
          seq: 1,
          ts: now,
          text: 'Je hésite entre INSA Rouen TIIA et Polytech Lille ISIA pour 2027.',
        },
        {
          type: 'message.completed',
          sessionId: 's1',
          seq: 2,
          ts: now + 1,
          messageId: 'm1',
          text: 'INSA Rouen TIIA est très orienté IA et apprentissage.',
        },
      ],
    });
    expect(ext.summarySaved).toBe(true);
    const sessHits = m.searchSessions('INSA Rouen');
    expect(sessHits).toHaveLength(1);
    expect(sessHits[0]?.sessionId).toBe('s1');

    m.remember('Préfère les réponses directes', { category: 'preference', pinned: true });
    const cons = await consolidateMemories({ cwd: '/tmp', memory: m });
    expect(cons.coreUpdated).toBe(true);
    expect(m.getMeta('core_summary')).toContain('réponses directes');
  });

  it('évince les plus anciens non épinglés au-delà du plafond', () => {
    const m = svc();
    m.remember('gardé', { pinned: true });
    for (let i = 0; i < MEMORY_MAX_PER_SCOPE + 5; i++) m.remember(`fait ${i}`);
    expect(m.list().length).toBeLessThanOrEqual(MEMORY_MAX_PER_SCOPE + 1);
    expect(m.list().some((i) => i.content === 'gardé')).toBe(true);
  });
});

type Item = { id: string; content: string; pinned: boolean; category?: string; status?: string };

describe('mémoire : commandes WebSocket, mode privé et injection', () => {
  const handles: Array<() => Promise<void>> = [];
  afterEach(async () => {
    while (handles.length) await handles.pop()!();
  });
  const TOKEN = 'memory-ws-test-token-123456';

  async function setup() {
    const starts: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const core: CoreHandle = await startCore({
      dataDir: ':memory:',
      token: TOKEN,
      adapters: {
        fake: {
          engine: 'fake',
          capabilities: CLAUDE_CAPABILITIES,
          start: (o, sink) => (starts.push(o), inner.start(o, sink)),
        },
      },
    });
    const ws = new WebSocket(`${core.url}?token=${TOKEN}`);
    await new Promise<void>((res, rej) => (ws.once('open', res), ws.once('error', rej)));
    let seq = 0;
    const call = (type: string, body: Record<string, unknown> = {}) =>
      new Promise<{
        data: {
          items: Item[];
          imported: number;
          cleaned: number;
          session: { id: string; memoryEnabled?: boolean | null };
          preview: { block: string; chars: number };
          health: { yamlArtifacts: string[]; active: number };
          result: { coreUpdated: boolean };
          graph: { entities: Array<{ name: string; count: number }> };
        };
      }>((resolve, reject) => {
        const id = `m-${++seq}`;
        const on = (raw: WebSocket.RawData) => {
          const m = JSON.parse(String(raw));
          if (m.id !== id) return;
          ws.off('message', on);
          if (m.type === 'error') reject(new Error(m.error.message));
          else resolve(m);
        };
        ws.on('message', on);
        ws.send(JSON.stringify({ id, type, ...body }));
      });
    handles.push(async () => (ws.close(), core.close()));
    return { call, starts };
  }

  it('ajoute, modifie, épingle, restaure, prévisualise, nettoie, importe et vide', async () => {
    const { call } = await setup();
    await call('memory.add', { content: 'Réponds en français', category: 'preference', pinned: true });
    await call('memory.add', { content: 'Fait à supprimer' });
    await call('memory.add', { content: 'name: "yaml-junk"' });
    let { items } = (await call('memory.list')).data;
    expect(items).toHaveLength(3);
    expect(items[0]!.content).toBe('Réponds en français');
    expect(items[0]!.pinned).toBe(true);

    // Health + cleanup YAML
    const { health } = (await call('memory.health')).data;
    expect(health.yamlArtifacts).toHaveLength(1);
    const cleaned = (await call('memory.cleanup', { removeYaml: true })).data;
    expect(cleaned.cleaned).toBe(1);
    expect(cleaned.items).toHaveLength(2);

    // Update inline
    const updated = (
      await call('memory.update', {
        memoryId: cleaned.items[0]!.id,
        patch: { content: 'Réponds toujours en français concis', importance: 5 },
      })
    ).data.items;
    expect(updated[0]!.content).toBe('Réponds toujours en français concis');

    // Preview simulator
    const { preview } = (await call('memory.preview', { query: 'français' })).data;
    expect(preview.block).toContain('Réponds toujours en français concis');

    await expect(call('memory.add', { content: 'x', scope: 'project' })).rejects.toThrow(/projet/);

    const del = updated.find((i) => i.content === 'Fait à supprimer');
    items = (await call('memory.remove', { memoryId: del!.id })).data.items;
    expect(items).toHaveLength(1);

    // Restore from trash
    const restoredAll = (await call('memory.restore', { memoryId: del!.id })).data.items;
    expect(restoredAll.filter((i) => i.status === 'active')).toHaveLength(2);

    items = (await call('memory.pin', { memoryId: updated[0]!.id, pinned: false })).data.items;
    expect(items.find((i) => i.id === updated[0]!.id)!.pinned).toBe(false);

    const r = (
      await call('memory.import', {
        items: [
          { content: 'Réponds toujours en français concis' },
          { content: 'Utilise pnpm', pinned: true },
          { content: 'Convention X', scope: 'project', scopeId: 'code:p1' },
        ],
      })
    ).data;
    expect(r.imported).toBe(3);

    expect(() =>
      decodeClientMessage(
        JSON.stringify({
          id: 'x',
          type: 'memory.import',
          items: [{ content: 'a', scope: 'project' }],
        }),
      ),
    ).toThrow();

    expect((await call('memory.clear')).data.items).toHaveLength(0);
  });

  it('injecte la mémoire dynamiquement, découple chatTools et respecte le mode privé par session', async () => {
    const { call, starts } = await setup();
    await call('memory.add', { content: 'Préfère pnpm à npm', category: 'preference' });
    const mk = async (extra: Record<string, unknown> = {}) =>
      (
        await call('session.create', {
          kind: 'chat',
          engine: 'fake',
          permissionMode: 'default',
          ...extra,
        })
      ).data.session.id;

    // Même avec chatTools=false, la mémoire reste disponible tant que memoryEnabled=true !
    await call('settings.update', { patch: { chatTools: false } });
    await call('session.send', { sessionId: await mk(), text: 'salut' });
    await waitFor(() => starts.length > 0 || undefined, 5000, 'démarrage 1');
    expect(starts[0]?.systemPromptAppend).toContain('Préfère pnpm à npm');
    expect(starts[0]?.mcpServers?.['lumio_memory']).toBeDefined();

    // Mode privé sur UNE session (memoryEnabled: false) : rien injecté, pas de MCP mémoire
    await call('session.send', {
      sessionId: await mk({ memoryEnabled: false }),
      text: 'question privée',
    });
    await waitFor(() => starts.length > 1 || undefined, 5000, 'démarrage 2');
    expect(starts[1]?.systemPromptAppend ?? '').not.toContain('Préfère pnpm');
    expect(starts[1]?.mcpServers?.['lumio_memory']).toBeUndefined();

    // Coupée globalement par le réglage
    await call('settings.update', { patch: { memoryEnabled: false } });
    await call('session.send', { sessionId: await mk(), text: 'salut' });
    await waitFor(() => starts.length > 2 || undefined, 5000, 'démarrage 3');
    expect(starts[2]?.systemPromptAppend ?? '').not.toContain('Préfère pnpm');
    expect(starts[2]?.mcpServers?.['lumio_memory']).toBeUndefined();
  });
});
