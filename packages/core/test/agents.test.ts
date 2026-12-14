import { AgentDraft, cronMatches, nextCronRun, parseCron, type AgentEvent } from '@lumio/protocol';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { AgentService, type AgentChange } from '../src/agents';
import { agentToken } from '../src/agents-mcp';
import { startCore, type CoreHandle } from '../src/server';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture, waitFor } from './helpers';

let storage: Storage;
let chatsDir: string;
let manager: SessionManager;
let agents: AgentService;
let clock: number;
const started: AdapterStartOptions[] = [];
const sent: string[] = [];
const draft = (input: Partial<AgentDraft> & { name: string }) => AgentDraft.parse(input);

function idle(sessionId: string): Promise<void> {
  return new Promise((resolve) => {
    const off = manager.subscribe((e: AgentEvent) => {
      if (e.sessionId === sessionId && e.type === 'turn.completed') {
        off();
        resolve();
      }
    });
  });
}

beforeEach(() => {
  storage = openStorage(':memory:');
  const repo = new Repo(storage.db);
  chatsDir = mkdtempSync(join(tmpdir(), 'lumio-agents-'));
  started.length = 0;
  sent.length = 0;
  clock = new Date(2026, 11, 1, 8, 0, 0).getTime();
  const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
  const ref: { agents?: AgentService } = {};
  manager = new SessionManager(
    repo,
    {
      fake: {
        engine: 'fake',
        capabilities: CLAUDE_CAPABILITIES,
        start: (o, sink) => {
          started.push(o);
          const s = inner.start(o, sink);
          const send = s.send.bind(s);
          s.send = (t) => (sent.push(t), send(t));
          return s;
        },
      },
    },
    undefined,
    { chatsDir, agents: { contextOf: (sid) => ref.agents?.contextOf(sid) } },
  );
  agents = new AgentService(storage.db, manager, { engineFor: () => 'fake', now: () => clock });
  ref.agents = agents;
});
afterEach(async () => {
  agents.stopScheduler();
  await manager.shutdown();
  storage.close();
  rmSync(chatsDir, { recursive: true, force: true });
});

describe('cron', () => {
  it('analyse les expressions à 5 champs', () => {
    expect(parseCron('*/15 8-18 * * 1-5')?.[0]).toEqual([0, 15, 30, 45]);
    expect(parseCron('0 9 * * 7')?.[4]).toEqual([0]);
    expect(parseCron('0 9 * *')).toBeNull();
    expect(parseCron('60 * * * *')).toBeNull();
    expect(parseCron('a * * * *')).toBeNull();
  });
  it('correspondance et prochaine échéance (heure locale)', () => {
    const f = parseCron('30 9 * * 1')!;
    expect(cronMatches(f, new Date(2026, 10, 30, 9, 30))).toBe(true); // lundi
    expect(cronMatches(f, new Date(2026, 11, 1, 9, 30))).toBe(false); // mardi
    expect(nextCronRun('0 8 * * *', new Date(2026, 11, 1, 8, 0))).toBe(
      new Date(2026, 11, 2, 8, 0).getTime(),
    );
  });
});

describe('Agents', () => {
  it('crée, modifie, liste, supprime et diffuse ; noms uniques', async () => {
    const changes: AgentChange[] = [];
    agents.subscribe((c) => changes.push(c));
    const a = agents.create(
      draft({
        name: ' Veille ',
        role: 'Suit l’actualité',
        schedule: '0 8 * * *',
        scheduleEnabled: true,
      }),
    );
    expect(a).toMatchObject({ name: 'Veille', mcp: true, talk: true, sessionId: null });
    expect(a.nextRunAt).toBe(new Date(2026, 11, 2, 8, 0).getTime());
    expect(() => agents.create(draft({ name: 'veille' }))).toThrow(/déjà/);
    const u = await agents.update(a.id, {
      mission: 'Résumer les nouvelles',
      scheduleEnabled: false,
    });
    expect(u.mission).toBe('Résumer les nouvelles');
    expect(u.nextRunAt).toBeNull();
    await agents.remove(a.id);
    expect(agents.list()).toEqual([]);
    expect(changes.at(-1)).toEqual({ type: 'removed', agentId: a.id });
  });

  it('conversation dédiée en mode auto, contexte injecté avec l’équipe', async () => {
    const a = agents.create(
      draft({
        name: 'Rédacteur',
        instructions: 'Style sobre',
        mission: 'Écrire le bilan',
        context: 'Client : ACME',
      }),
    );
    agents.create(draft({ name: 'Analyste', role: 'Chiffres et tableaux' }));
    const { session } = agents.ensureSession(a.id);
    expect(session).toMatchObject({
      kind: 'chat',
      permissionMode: 'auto',
      title: 'Agent · Rédacteur',
    });
    expect(agents.ensureSession(a.id).session.id).toBe(session.id);
    const ctx = agents.contextOf(session.id)!;
    expect(ctx).toContain('<instructions>\nStyle sobre');
    expect(ctx).toContain('<mission>\nÉcrire le bilan');
    expect(ctx).toContain('Client : ACME');
    expect(ctx).toContain('- Analyste : Chiffres et tableaux');
    expect(agents.mcpOf(session.id)).toEqual({
      id: a.id,
      mcp: true,
      talk: true,
      memoryMode: 'none',
    });
    expect(agents.mcpOf('autre')).toBeUndefined();

    const done = idle(session.id);
    const r = await agents.run(a.id, 'manual', 'Insiste sur les délais');
    await done;
    expect(started[0]?.systemPromptAppend).toContain('Rédacteur');
    expect(sent[0]).toContain('Accomplis ta mission');
    expect(sent[0]).toContain('Insiste sur les délais');
    expect(r.agent).toMatchObject({ lastRunTrigger: 'manual', lastRunAt: clock });
  });

  it('agent code : conversation de code dans le projet, avec le contexte de l’agent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-agent-proj-'));
    try {
      new Repo(storage.db).insertProject({
        id: 'p1',
        name: 'Projet',
        path: dir,
        createdAt: 1,
        useClaudeSettings: false,
        useClaudeSettingsOverride: null,
        includeConnectorsOverride: null,
      });
      expect(() => agents.create(draft({ name: 'X', projectId: 'absent' }))).toThrow(
        /Projet inconnu/,
      );
      const a = agents.create(draft({ name: 'Dev', mission: 'Relire le code', projectId: 'p1' }));
      const { session } = agents.ensureSession(a.id);
      expect(session).toMatchObject({ kind: 'code', projectId: 'p1', permissionMode: 'auto' });
      expect(session.cwd).toBe(dir);
      const done = idle(session.id);
      await agents.run(a.id, 'manual');
      await done;
      expect(started.at(-1)?.systemPromptAppend).toContain('Relire le code');
      // Repasser en agent classique repart d'une conversation de chat.
      const u = await agents.update(a.id, { projectId: null });
      expect(u.sessionId).toBeNull();
      expect(agents.ensureSession(a.id).session.kind).toBe('chat');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('un agent écrit à un autre et reçoit sa réponse', async () => {
    const a = agents.create(draft({ name: 'Chef' }));
    agents.create(draft({ name: 'Expert' }));
    const { session } = agents.ensureSession(a.id);
    const answer = await agents.ask(session.id, 'expert', 'Quel est le plan ?');
    expect(answer).toContain('Voici une réponse');
    expect(sent.at(-1)).toContain('[Message de l’agent « Chef »]');
    await expect(agents.ask(session.id, 'Chef', 'moi')).rejects.toThrow(/lui-même/);
    await expect(agents.ask(session.id, 'Inconnu', 'x')).rejects.toThrow(/Expert/);
  });

  it('échec de remise : aucun minuteur ni rejet orphelin (le cœur ne doit pas s’arrêter)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const orphans: unknown[] = [];
    const onUnhandled = (e: unknown) => orphans.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      const a = agents.create(draft({ name: 'Chef' }));
      const b = agents.create(draft({ name: 'Mail' }));
      const { session } = agents.ensureSession(a.id);
      vi.spyOn(
        agents as unknown as { deliver: () => Promise<unknown> },
        'deliver',
      ).mockRejectedValueOnce(new Error('conversation occupée'));
      await expect(agents.ask(session.id, b.name, 'x')).rejects.toThrow(/occupée/);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(11 * 60_000);
      await new Promise((r) => setImmediate(r));
      expect(orphans).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
      vi.useRealTimers();
    }
  });

  it('planificateur : déclenche une fois par minute correspondante', async () => {
    const a = agents.create(draft({ name: 'Matin', schedule: '0 8 * * *', scheduleEnabled: true }));
    agents.create(draft({ name: 'Off', schedule: '0 8 * * *', scheduleEnabled: false }));
    const at = new Date(clock);
    const sid = agents.ensureSession(a.id).session.id;
    const done = idle(sid);
    expect(await agents.tick(at)).toEqual([a.id]);
    expect(await agents.tick(at)).toEqual([]);
    await done;
    expect(sent[0]).toContain('[Exécution planifiée');
    expect(agents.get(a.id).lastRunTrigger).toBe('schedule');
    expect(await agents.tick(new Date(2026, 11, 1, 9, 0))).toEqual([]);
  });

  it('échec de planification : onCronError reçoit l’agent et le message', async () => {
    const errors: Array<[string, string]> = [];
    const svc = new AgentService(storage.db, manager, {
      engineFor: () => 'fake',
      now: () => clock,
      onCronError: (agent, error) => errors.push([agent.name, error]),
    });
    const a = svc.create(draft({ name: 'Ko', schedule: '0 8 * * *', scheduleEnabled: true }));
    vi.spyOn(svc, 'run').mockRejectedValue(new Error('session occupée'));
    expect(await svc.tick(new Date(clock))).toEqual([]);
    expect(errors).toEqual([['Ko', 'session occupée']]);
    expect(svc.get(a.id).lastRunAt).toBeNull();
  });

  it('jeton du MCP des agents propre à chaque session', () => {
    expect(agentToken('s', 'a')).not.toBe(agentToken('s', 'b'));
    expect(agentToken('s', 'a')).toHaveLength(64);
  });
});

describe('MCP lumio_agents depuis une conversation Chat classique', () => {
  const handles: Array<{ close: () => Promise<void> }> = [];
  const TOKEN = 'agents-chat-test-token-123456';

  afterEach(async () => {
    while (handles.length) await handles.pop()!.close();
  });

  async function setupCore() {
    const starts: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const core: CoreHandle = await startCore({
      dataDir: ':memory:',
      token: TOKEN,
      adapters: {
        fake: {
          engine: 'fake',
          capabilities: CLAUDE_CAPABILITIES,
          start: (o, sink) => {
            starts.push(o);
            return inner.start(o, sink);
          },
        },
      },
    });
    const ws = new WebSocket(`${core.url}?token=${TOKEN}`);
    const messages: Array<Record<string, unknown>> = [];
    ws.on('message', (d) => messages.push(JSON.parse(String(d))));
    await new Promise<void>((res, rej) => {
      ws.once('open', res);
      ws.once('error', rej);
    });
    let seq = 0;
    const call = (type: string, body: Record<string, unknown> = {}) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const id = `r-${++seq}`;
        const onMsg = (raw: WebSocket.RawData) => {
          const m = JSON.parse(String(raw)) as Record<string, unknown>;
          if (m['id'] !== id) return;
          ws.off('message', onMsg);
          if (m['type'] === 'error')
            reject(new Error(String((m['error'] as { message: string }).message)));
          else resolve(m);
        };
        ws.on('message', onMsg);
        ws.send(JSON.stringify({ id, type, ...body }));
      });
    handles.push({
      close: async () => {
        ws.close();
        await core.close();
      },
    });
    return { call, messages, starts };
  }

  it('n’injecte pas lumio_agents tant qu’aucun agent n’existe', async () => {
    const { call, starts } = await setupCore();
    const created = (await call('session.create', {
      kind: 'chat',
      engine: 'fake',
      permissionMode: 'default',
    })) as { data: { session: { id: string } } };
    await call('session.send', { sessionId: created.data.session.id, text: 'bonjour' });
    await waitFor(() => starts.length > 0 || undefined, 5000, 'démarrage chat');
    expect(starts[0]?.mcpServers?.['lumio_agents']).toBeUndefined();
    expect(starts[0]?.systemPromptAppend).toBeUndefined();
  });

  it('permet à un chat classique de lister, lire et modifier un agent existant via MCP', async () => {
    const { call, messages, starts } = await setupCore();
    const createdAgent = (await call('agent.create', {
      draft: {
        name: 'Veille',
        role: 'Suit l’actualité tech',
        instructions: 'Style concis',
        mission: 'Résumer les news',
        context: 'Secteur IA',
        schedule: '0 8 * * *',
        scheduleEnabled: false,
      },
    })) as { data: { agent: { id: string; name: string } } };
    const agentId = createdAgent.data.agent.id;

    // Un chat avec toolsEnabled=false ne reçoit pas lumio_agents.
    const noTools = (await call('session.create', {
      kind: 'chat',
      engine: 'fake',
      permissionMode: 'default',
      toolsEnabled: false,
    })) as { data: { session: { id: string } } };
    await call('session.send', { sessionId: noTools.data.session.id, text: 'salut' });
    await waitFor(() => starts.length >= 1 || undefined, 5000, 'démarrage sans outils');
    expect(starts[0]?.mcpServers?.['lumio_agents']).toBeUndefined();

    // Un chat classique reçoit lumio_agents + consigne dans le prompt système.
    const chat = (await call('session.create', {
      kind: 'chat',
      engine: 'fake',
      permissionMode: 'default',
    })) as { data: { session: { id: string } } };
    await call('session.send', {
      sessionId: chat.data.session.id,
      text: 'modifie mon agent Veille',
    });
    await waitFor(() => starts.length >= 2 || undefined, 5000, 'démarrage chat classique');
    const chatStart = starts[1]!;
    expect(chatStart.systemPromptAppend).toContain('lumio_agents');
    const srv = chatStart.mcpServers?.['lumio_agents'] as {
      type: string;
      url: string;
      headers: Record<string, string>;
    };
    expect(srv).toMatchObject({ type: 'http' });
    expect(srv.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/agents$/);

    // Sans jeton : refusé (401).
    const denied = await fetch(srv.url, { method: 'POST', body: '{}' });
    expect(denied.status).toBe(401);

    // Client MCP connecté avec les en-têtes du chat classique.
    const client = new Client({ name: 'chat-test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(srv.url), {
        requestInit: { headers: srv.headers },
      }),
    );

    const toolNames = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(toolNames).toEqual(['get_agent', 'list_agents', 'update_agent']);

    const listed = await client.callTool({ name: 'list_agents', arguments: {} });
    expect(JSON.stringify(listed.content)).toContain('Veille');
    expect(JSON.stringify(listed.content)).toContain(agentId);

    const got = await client.callTool({ name: 'get_agent', arguments: { agent: 'veille' } });
    const gotText = (got.content as Array<{ text: string }>)[0]!.text;
    expect(JSON.parse(gotText)).toMatchObject({
      id: agentId,
      name: 'Veille',
      instructions: 'Style concis',
      mission: 'Résumer les news',
      context: 'Secteur IA',
    });

    // Modification des instructions, mission, contexte et planification.
    const beforeCount = messages.length;
    const upd = await client.callTool({
      name: 'update_agent',
      arguments: {
        agent: 'Veille',
        instructions: 'Style concis avec puces et sources',
        mission: 'Résumer les 5 actualités majeures',
        context: 'Secteur IA + Electron',
        schedule: '0 9 * * 1-5',
        scheduleEnabled: true,
      },
    });
    expect(upd.isError).toBeFalsy();
    expect(JSON.stringify(upd.content)).toContain('Veille');

    // Vérifie la diffusion temps réel WebSocket `agent.updated` et la persistance.
    await waitFor(
      () =>
        messages
          .slice(beforeCount)
          .find(
            (m) =>
              m['type'] === 'agent.updated' &&
              (m['agent'] as { mission?: string }).mission === 'Résumer les 5 actualités majeures',
          ),
      5000,
      'diffusion agent.updated',
    );
    const listedWs = (await call('agent.list')) as {
      data: {
        agents: Array<{
          id: string;
          instructions: string;
          mission: string;
          context: string;
          schedule: string;
          scheduleEnabled: boolean;
        }>;
      };
    };
    expect(listedWs.data.agents[0]).toMatchObject({
      id: agentId,
      instructions: 'Style concis avec puces et sources',
      mission: 'Résumer les 5 actualités majeures',
      context: 'Secteur IA + Electron',
      schedule: '0 9 * * 1-5',
      scheduleEnabled: true,
    });

    // Erreurs gérées proprement : agent inconnu, patch vide.
    const unknown = await client.callTool({
      name: 'get_agent',
      arguments: { agent: 'Inexistant' },
    });
    expect(unknown.isError).toBe(true);
    const emptyPatch = await client.callTool({
      name: 'update_agent',
      arguments: { agent: 'Veille' },
    });
    expect(emptyPatch.isError).toBe(true);

    await client.close();

    // Une session d'agent garde uniquement list_agents + ask_agent (ne peut pas s'auto-modifier via update_agent).
    await call('agent.run', { agentId });
    await waitFor(() => starts.length >= 3 || undefined, 5000, 'démarrage agent');
    const agentSrv = starts[2]!.mcpServers?.['lumio_agents'] as {
      url: string;
      headers: Record<string, string>;
    };
    const agentClient = new Client({ name: 'agent-test', version: '1.0.0' });
    await agentClient.connect(
      new StreamableHTTPClientTransport(new URL(agentSrv.url), {
        requestInit: { headers: agentSrv.headers },
      }),
    );
    expect((await agentClient.listTools()).tools.map((t) => t.name).sort()).toEqual([
      'ask_agent',
      'list_agents',
    ]);
    await agentClient.close();
  });
});
