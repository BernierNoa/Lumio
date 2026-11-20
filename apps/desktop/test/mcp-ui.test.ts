import type { AgentEvent, McpServerInfo } from '@lumio/protocol';
import { buildLaunch, displayCommand } from '@lumio/protocol';
import { describe, expect, it, vi } from 'vitest';
import type { CoreClient } from '../src/renderer/src/core/client';
import { McpController } from '../src/renderer/src/mcp/mcp-controller';
import { isProblem, scopeLabel, sessionMcp, statusOf } from '../src/renderer/src/mcp/mcp-logic';
import { describeTool, parseMcpTool } from '../src/renderer/src/code/tools';
import { createChatStore } from '../src/renderer/src/store';

const server = (over: Partial<McpServerInfo> = {}): McpServerInfo => ({
  id: 's1',
  name: 'notion',
  description: '',
  transport: 'stdio',
  command: 'npx',
  args: ['-y', 'x'],
  url: null,
  envKeys: ['TOKEN'],
  headerKeys: [],
  enabled: true,
  enabledGlobal: false,
  bindings: [],
  createdAt: 1,
  lastTest: null,
  ...over,
});
const ok = { ok: true, ms: 12, tools: [{ name: 'a', description: '' }], at: 1 };

describe('statut et portée', () => {
  it('désactivé > jamais testé > connecté / erreur', () => {
    expect(statusOf(server({ enabled: false, lastTest: ok }))).toBe('disabled');
    expect(statusOf(server())).toBe('untested');
    expect(statusOf(server({ lastTest: ok }))).toBe('connected');
    expect(statusOf(server({ lastTest: { ...ok, ok: false, tools: [], error: 'x' } }))).toBe(
      'error',
    );
  });

  it('libellé de portée', () => {
    const names = { p1: 'Alpha', p2: 'Beta' };
    expect(scopeLabel(server({ enabledGlobal: true }), names)).toBe('Global');
    expect(
      scopeLabel(
        server({ enabledGlobal: true, bindings: [{ projectId: 'p2', enabled: false }] }),
        names,
      ),
    ).toBe('Global (sauf Beta)');
    expect(scopeLabel(server(), names)).toBe('Aucun projet');
    expect(scopeLabel(server({ bindings: [{ projectId: 'p1', enabled: true }] }), names)).toBe(
      'Alpha',
    );
    expect(
      scopeLabel(
        server({
          bindings: [
            { projectId: 'p1', enabled: true },
            { projectId: 'p2', enabled: true },
          ],
        }),
        names,
      ),
    ).toBe('2 projets');
  });
});

describe('outils MCP dans la conversation', () => {
  it('reconnaît mcp__serveur__outil (le nom d’outil peut contenir des tirets bas)', () => {
    expect(parseMcpTool('mcp__notion__search_pages')).toEqual({
      server: 'notion',
      tool: 'search_pages',
    });
    expect(parseMcpTool('mcp__my-server__a__b')).toEqual({ server: 'my-server', tool: 'a__b' });
    expect(parseMcpTool('Write')).toBeNull();
    expect(describeTool({ name: 'mcp__lumio_test__echo', input: { text: 'salut' } })).toMatchObject(
      {
        kind: 'mcp',
        title: 'echo',
        server: 'lumio_test',
        summary: 'salut',
      },
    );
  });

  it('état de session : le dernier mcp.status de chaque serveur l’emporte', () => {
    const events = [
      {
        type: 'mcp.status',
        sessionId: 's',
        seq: 0,
        ts: 1,
        servers: [
          { name: 'a', status: 'pending' },
          { name: 'b', status: 'skipped', error: 'secret' },
        ],
      },
      { type: 'message.user', sessionId: 's', seq: 1, ts: 1, text: 'x' },
      {
        type: 'mcp.status',
        sessionId: 's',
        seq: 2,
        ts: 2,
        servers: [{ name: 'a', status: 'connected' }],
      },
    ] as AgentEvent[];
    const state = sessionMcp(events);
    expect(state).toEqual([
      { name: 'a', status: 'connected' },
      { name: 'b', status: 'skipped', error: 'secret' },
    ]);
    expect(state.map((s) => isProblem(s.status))).toEqual([false, true]);
    expect(sessionMcp(undefined)).toEqual([]);
  });
});

describe('commande affichée avant d’ajouter un serveur stdio', () => {
  it('montre exactement ce qui sera exécuté (cmd /c sous Windows)', () => {
    expect(displayCommand(buildLaunch('npx', ['-y', '@notionhq/notion-mcp-server'], 'win32'))).toBe(
      'cmd /c npx -y @notionhq/notion-mcp-server',
    );
    expect(displayCommand(buildLaunch('npx', ['-y', 'a b'], 'linux'))).toBe('npx -y "a b"');
  });
});

describe('store et contrôleur MCP', () => {
  function setup(handler: (cmd: Record<string, unknown>) => unknown) {
    const store = createChatStore();
    const calls: Array<Record<string, unknown>> = [];
    const client = {
      request: vi.fn((cmd: Record<string, unknown>) => {
        calls.push(cmd);
        try {
          return Promise.resolve({
            type: 'reply',
            id: 'x',
            command: cmd['type'],
            data: handler(cmd),
          });
        } catch (e) {
          return Promise.reject(e);
        }
      }),
    } as unknown as CoreClient;
    return { store, calls, ctl: new McpController(client, store) };
  }

  it('ajout : fiche stockée et sélectionnée ; les valeurs secrètes ne sont envoyées qu’une fois', async () => {
    const t = setup(() => ({ server: server() }));
    await t.ctl.add({
      name: 'notion',
      description: '',
      enabled: true,
      enabledGlobal: false,
      transport: 'stdio',
      command: 'npx',
      args: [],
      env: { TOKEN: 'valeur-secrete' },
    });
    expect(t.store.getState().mcp).toMatchObject({ selectedId: 's1' });
    expect(t.store.getState().mcp.servers).toHaveLength(1);
    expect(JSON.stringify(t.store.getState())).not.toContain('valeur-secrete');
  });

  it('messages poussés : mcp.updated / mcp.removed ; test : fiche mise à jour', async () => {
    const t = setup((c) =>
      c['type'] === 'mcp.test' ? { server: server({ lastTest: ok }), result: ok } : {},
    );
    t.store.actions.applyServerMessage({ type: 'mcp.updated', server: server() });
    expect(t.store.getState().mcp.servers).toHaveLength(1);
    const res = await t.ctl.test('s1');
    expect(res?.ok).toBe(true);
    expect(t.store.getState().mcp.servers[0]?.lastTest?.ok).toBe(true);
    expect(t.store.getState().mcp.testing).toEqual({});
    t.store.actions.selectMcp('s1');
    t.store.actions.applyServerMessage({ type: 'mcp.removed', serverId: 's1' });
    expect(t.store.getState().mcp).toMatchObject({ servers: [], selectedId: null });
  });

  it('un échec de test devient un avertissement, pas une exception ; l’indicateur charge les serveurs actifs', async () => {
    const t = setup((c) => {
      if (c['type'] === 'mcp.test') throw new Error('boum');
      return { servers: [{ name: 'a', transport: 'stdio' }] };
    });
    expect(await t.ctl.test('s1')).toBeNull();
    expect(t.store.getState().notices.at(-1)?.message).toBe('boum');
    await t.ctl.loadActive('p1');
    expect(t.store.getState().mcp.active['p1']).toEqual([{ name: 'a', transport: 'stdio' }]);
  });
});
