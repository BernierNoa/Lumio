import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { LumyAutonomy } from '@lumio/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { LumyService } from '../src/lumy';
import { registerLumyPcTools } from '../src/lumy-pc-tools';
import { needsApproval, type LumyGuardRequest } from '../src/lumy-policy';

const close: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of close.splice(0)) await c();
});

/** Lumy refuse tout ce qui demanderait un accord : ce qui s'exécute est donc ce qui passe sans validation. */
async function setup(autonomy: LumyAutonomy = 'balanced') {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const asked: LumyGuardRequest[] = [];
  const pc = {
    call: async (op: string, args: Record<string, unknown> = {}) => {
      if (op === 'apps')
        return {
          apps: ['Spotify', 'Visual Studio Code', 'Visual Studio 2022', 'Désinstaller X'].map(
            (name) => ({ name, id: `id:${name}` }),
          ),
        };
      if (op === 'windows')
        return {
          windows: [{ id: '42', title: 'Notes', app: 'notepad', state: 'normal', active: true }],
        };
      calls.push([op, args]);
      return op === 'volume' ? { volume: 60, muted: false } : { brightness: 40, text: 'secret' };
    },
    close: () => {},
  };
  const lumy = {
    guard: async (_: string, req: LumyGuardRequest) => {
      if (!needsApproval(autonomy, req.kind)) return null;
      asked.push(req);
      return 'refus';
    },
  } as unknown as LumyService;
  const server = new McpServer({ name: 't', version: '1' });
  registerLumyPcTools(server, lumy, 's', pc);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 't', version: '1' });
  await Promise.all([server.connect(a), client.connect(b)]);
  close.push(() => client.close());
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: !!r.isError, text: (r.content as Array<{ text: string }>)[0]!.text };
  };
  return { tool, calls, asked };
}

describe('Outils pc_*', () => {
  it.each<[string, Record<string, unknown>, string, Record<string, unknown>]>([
    ['pc_launch_app', { name: 'spotify' }, 'launch', { id: 'id:Spotify' }],
    ['pc_volume', { delta: 10 }, 'volume', { delta: 10, muted: false }],
    ['pc_volume', { delta: -10 }, 'volume', { delta: -10 }],
    ['pc_volume', { muted: true }, 'volume', { muted: true }],
    ['pc_brightness', { level: 40 }, 'brightness', { level: 40 }],
    ['pc_media', { action: 'next' }, 'press', { keys: [0xb0] }],
    ['pc_window', { id: '42', action: 'close' }, 'window', { id: '42', action: 'close' }],
    ['pc_open', { target: 'https://lumio.test/' }, 'open', { target: 'https://lumio.test/' }],
    ['pc_power', { action: 'lock' }, 'power', { action: 'lock' }],
  ])('%s %o agit directement en mode équilibré', async (name, args, op, sent) => {
    const { tool, calls } = await setup();
    expect((await tool(name, args)).isError).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe(op);
    expect(JSON.parse(JSON.stringify(calls[0]![1]))).toEqual(sent);
  });

  it.each<[string, Record<string, unknown>]>([
    ['pc_type', { id: '42', text: 'bonjour' }],
    ['pc_clipboard', {}],
    ['pc_power', { action: 'shutdown' }],
    ['pc_power', { action: 'sleep' }],
    ['pc_launch_app', { name: 'Désinstaller X' }],
  ])('%s %o n’a aucun effet sans accord', async (name, args) => {
    const { tool, calls, asked } = await setup();
    expect(await tool(name, args)).toEqual({ isError: true, text: 'refus' });
    expect(asked).toHaveLength(1);
    expect(calls).toEqual([]);
  });

  it('mode supervisé : même le volume est soumis ; l’état reste lisible', async () => {
    const { tool, calls, asked } = await setup('supervised');
    expect((await tool('pc_volume', { level: 20 })).isError).toBe(true);
    expect(asked[0]).toMatchObject({ kind: 'write', action: 'volume à 20 %' });
    expect(calls).toEqual([]);
    expect((await tool('pc_status')).isError).toBe(false);
  });

  it('un nom ambigu ou inconnu ne lance rien', async () => {
    const { tool, calls } = await setup('autonomous');
    expect((await tool('pc_launch_app', { name: 'visual studio' })).text).toContain(
      'Visual Studio 2022',
    );
    expect((await tool('pc_launch_app', { name: 'photoshop' })).isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it('refuse avant de demander : fenêtre absente, raccourci interdit, cible invalide', async () => {
    const { tool, calls, asked } = await setup();
    expect((await tool('pc_type', { id: '7', text: 'x' })).isError).toBe(true);
    expect((await tool('pc_type', { id: '42', shortcuts: ['win+r'] })).isError).toBe(true);
    expect((await tool('pc_open', { target: '\\\\srv\\x' })).isError).toBe(true);
    expect((await tool('pc_volume')).isError).toBe(true);
    expect([calls, asked]).toEqual([[], []]);
  });
});
