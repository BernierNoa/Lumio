import { decodeClientMessage } from '@lumio/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { startCore, type CoreHandle } from '../src/server';
import { fixture, waitFor } from './helpers';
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

type Item = { id: string; content: string; pinned: boolean };

describe('mémoire : commandes WebSocket et injection', () => {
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
      new Promise<{ data: { items: Item[]; imported: number; session: { id: string } } }>(
        (resolve, reject) => {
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
        },
      );
    handles.push(async () => (ws.close(), core.close()));
    return { call, starts };
  }

  it('ajoute, épingle, exporte/importe, supprime et vide', async () => {
    const { call } = await setup();
    await call('memory.add', { content: 'Réponds en français', pinned: true });
    await call('memory.add', { content: 'Fait à supprimer' });
    let { items } = (await call('memory.list')).data;
    expect(items).toHaveLength(2);
    expect(items[0]!.content).toBe('Réponds en français');
    expect(items[0]!.pinned).toBe(true);

    await expect(call('memory.add', { content: 'x', scope: 'project' })).rejects.toThrow(/projet/);

    const del = items.find((i) => i.content === 'Fait à supprimer');
    items = (await call('memory.remove', { memoryId: del!.id })).data.items;
    expect(items).toHaveLength(1);
    items = (await call('memory.pin', { memoryId: items[0]!.id, pinned: false })).data.items;
    expect(items[0]!.pinned).toBe(false);

    const r = (
      await call('memory.import', {
        items: [
          { content: 'Réponds en français' },
          { content: 'Utilise pnpm', pinned: true },
          { content: 'Convention X', scope: 'project', scopeId: 'code:p1' },
        ],
      })
    ).data;
    expect(r.imported).toBe(3);
    expect(r.items).toHaveLength(3); // le doublon est fusionné
    // Rejeté au décodage (donc sans identifiant de réponse) : fait de projet sans scopeId.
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

  it('injecte la mémoire au démarrage d’une session et expose lumio_memory ; coupée par le réglage', async () => {
    const { call, starts } = await setup();
    await call('memory.add', { content: 'Préfère pnpm à npm' });
    const mk = async () =>
      (
        await call('session.create', {
          kind: 'chat',
          engine: 'fake',
          permissionMode: 'default',
        })
      ).data.session.id;
    await call('session.send', { sessionId: await mk(), text: 'salut' });
    await waitFor(() => starts.length > 0 || undefined, 5000, 'démarrage');
    expect(starts[0]?.systemPromptAppend).toContain('Préfère pnpm à npm');
    expect(starts[0]?.mcpServers?.['lumio_memory']).toBeDefined();

    await call('settings.update', { patch: { memoryEnabled: false } });
    await call('session.send', { sessionId: await mk(), text: 'salut' });
    await waitFor(() => starts.length > 1 || undefined, 5000, 'démarrage 2');
    expect(starts[1]?.systemPromptAppend ?? '').not.toContain('Préfère pnpm');
    expect(starts[1]?.mcpServers?.['lumio_memory']).toBeUndefined();
  });
});
