import { WorkflowDraft, type WorkflowDraftInput } from '@lumio/protocol';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { AgentService } from '../src/agents';
import { startCore, type CoreHandle } from '../src/server';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import {
  WorkflowService,
  normalizeSteps,
  renderTemplate,
  type WorkflowChange,
} from '../src/workflows';
import { fixture, waitFor } from './helpers';

type Reply = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let storage: Storage;
let chatsDir: string;
let manager: SessionManager;
let agents: AgentService;
let wf: WorkflowService;
let clock: number;
let calls: Array<{ url: string; method: string; body?: string }>;
const draft = (d: WorkflowDraftInput) => WorkflowDraft.parse(d);

beforeEach(() => {
  storage = openStorage(':memory:');
  const repo = new Repo(storage.db);
  chatsDir = mkdtempSync(join(tmpdir(), 'lumio-wf-'));
  clock = new Date(2026, 11, 1, 8, 0, 0).getTime();
  calls = [];
  const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
  manager = new SessionManager(
    repo,
    {
      fake: {
        engine: 'fake',
        capabilities: CLAUDE_CAPABILITIES,
        start: (o, s) => inner.start(o, s),
      },
    },
    undefined,
    { chatsDir },
  );
  agents = new AgentService(storage.db, manager, { engineFor: () => 'fake', now: () => clock });
  wf = new WorkflowService(storage.db, manager, agents, {
    engineFor: () => 'fake',
    now: () => clock,
    fetch: (async (url: URL, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body as string });
      return String(url).includes('/fail')
        ? new Response('boom', { status: 500 })
        : new Response('{"ok":true}', { status: 200 });
    }) as typeof fetch,
  });
});
afterEach(async () => {
  wf.stopScheduler();
  await manager.shutdown();
  storage.close();
  rmSync(chatsDir, { recursive: true, force: true });
});

describe('modèles de texte', () => {
  it('remplace les variables connues, vide pour les inconnues', () => {
    const ctx = {
      triggerText: 'T',
      last: 'L',
      workflowName: 'W',
      outputs: new Map([['a', 'A!']]),
      now: 0,
    };
    expect(
      renderTemplate(
        '{{trigger.text}}|{{last}}|{{workflow.name}}|{{steps.a.output}}|{{ x }}|{{steps.b.output}}',
        ctx,
      ),
    ).toBe('T|L|W|A!||');
  });
  it('identifiants d’étapes auto et uniques', () => {
    const steps = normalizeSteps(
      draft({
        name: 'x',
        steps: [
          { type: 'transform', template: 'a' },
          { type: 'transform', id: 'b', template: 'b' },
        ],
      }).steps,
    );
    expect(steps.map((s) => s.id)).toEqual(['step1', 'b']);
    expect(() =>
      normalizeSteps(
        draft({
          name: 'x',
          steps: [
            { type: 'transform', id: 'a', template: '1' },
            { type: 'transform', id: 'a', template: '2' },
          ],
        }).steps,
      ),
    ).toThrow(/double/);
  });
  it('refuse les secrets en en-tête et un cron invalide', () => {
    expect(() =>
      draft({
        name: 'x',
        steps: [{ type: 'http', url: 'http://a', headers: { Authorization: 'Bearer x' } }],
      }),
    ).toThrow();
    expect(() => draft({ name: 'x', trigger: { type: 'schedule', cron: 'nope' } })).toThrow();
  });
});

describe('WorkflowService', () => {
  it('crée, modifie, supprime, diffuse ; noms uniques ; prochaine échéance', () => {
    const changes: WorkflowChange[] = [];
    wf.subscribe((c) => changes.push(c));
    const w = wf.create(
      draft({
        name: ' Matin ',
        enabled: true,
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        steps: [{ type: 'transform', template: 'x' }],
      }),
    );
    expect(w).toMatchObject({ name: 'Matin', enabled: true, origin: 'user' });
    expect(w.nextRunAt).toBe(new Date(2026, 11, 1, 9, 0).getTime());
    expect(() => wf.create(draft({ name: 'matin' }))).toThrow(/déjà/);
    expect(wf.update(w.id, { enabled: false }).nextRunAt).toBeNull();
    wf.remove(w.id);
    expect(wf.list()).toEqual([]);
    expect(changes.at(-1)).toEqual({ type: 'removed', workflowId: w.id });
  });

  it('enchaîne http → transform → ai (conversation éphémère supprimée) et garde l’historique', async () => {
    const w = wf.create(
      draft({
        name: 'Chaîne',
        steps: [
          {
            type: 'http',
            id: 'api',
            method: 'POST',
            url: 'http://x/{{trigger.text}}',
            body: 'in:{{trigger.text}}',
          },
          { type: 'transform', id: 'fmt', template: 'Reçu {{steps.api.output}}' },
          { type: 'ai', id: 'ia', prompt: 'Résume : {{last}}', provider: 'claude' },
        ],
      }),
    );
    const { done } = wf.start(w.id, 'manual', 'abc');
    const run = await done;
    expect(run.status).toBe('success');
    expect(calls).toEqual([{ url: 'http://x/abc', method: 'POST', body: 'in:abc' }]);
    expect(run.results.map((r) => r.stepId)).toEqual(['api', 'fmt', 'ia']);
    expect(run.results[1]!.output).toBe('Reçu {"ok":true}');
    expect(run.results[2]!.output.length).toBeGreaterThan(0);
    expect(manager.list().filter((s) => s.title.startsWith('Workflow'))).toEqual([]);
    expect(wf.runs(w.id)[0]).toMatchObject({ status: 'success', trigger: 'manual' });
    expect(wf.get(w.id).lastStatus).toBe('success');
  });

  it('une condition fausse arrête sans erreur ; une erreur d’étape arrête en erreur', async () => {
    const stop = wf.create(
      draft({
        name: 'Stop',
        steps: [
          { type: 'transform', template: 'rien' },
          { type: 'condition', value: '{{last}}', operator: 'contains', operand: 'urgent' },
          { type: 'http', url: 'http://x/never' },
        ],
      }),
    );
    const r1 = await wf.start(stop.id, 'manual').done;
    expect(r1.status).toBe('stopped');
    expect(calls).toEqual([]);
    const bad = wf.create(
      draft({
        name: 'Bad',
        steps: [
          { type: 'http', url: 'http://x/fail' },
          { type: 'transform', template: 'jamais' },
        ],
      }),
    );
    const r2 = await wf.start(bad.id, 'manual').done;
    expect(r2.status).toBe('error');
    expect(r2.error).toMatch(/HTTP 500/);
    expect(r2.results).toHaveLength(1);
  });

  it('refuse un double lancement et un workflow vide', async () => {
    expect(() => wf.start(wf.create(draft({ name: 'Vide' })).id, 'manual')).toThrow(/aucune étape/);
    const w = wf.create(draft({ name: 'Lent', steps: [{ type: 'ai', prompt: 'x' }] }));
    const { done } = wf.start(w.id, 'manual');
    expect(() => wf.start(w.id, 'manual')).toThrow(/déjà en cours/);
    await done;
  });

  it('planificateur : seulement activé, une fois par minute', async () => {
    const w = wf.create(
      draft({
        name: 'Cron',
        enabled: true,
        trigger: { type: 'schedule', cron: '0 8 * * *' },
        steps: [{ type: 'transform', template: 'x' }],
      }),
    );
    wf.create(
      draft({
        name: 'Off',
        trigger: { type: 'schedule', cron: '0 8 * * *' },
        steps: [{ type: 'transform', template: 'x' }],
      }),
    );
    expect(wf.tick(new Date(clock))).toEqual([w.id]);
    expect(wf.tick(new Date(clock))).toEqual([]);
    await waitFor(() => wf.get(w.id).lastStatus === 'success' || undefined, 3000, 'fin');
    expect(wf.runs(w.id)[0]!.trigger).toBe('schedule');
  });

  it('IA : création toujours désactivée, modification désactive, pas d’activation', () => {
    const w = wf.create(
      draft({ name: 'IA', enabled: true, steps: [{ type: 'transform', template: 'x' }] }),
      'ai',
    );
    expect(w).toMatchObject({ enabled: false, origin: 'ai' });
    wf.update(w.id, { enabled: true });
    expect(wf.update(w.id, { description: 'maj', enabled: true }, true).enabled).toBe(false);
  });

  it('reprise : une exécution restée « running » est marquée en erreur', () => {
    const w = wf.create(draft({ name: 'Crash', steps: [{ type: 'transform', template: 'x' }] }));
    wf.start(w.id, 'manual');
    const wf2 = new WorkflowService(storage.db, manager, agents, { engineFor: () => 'fake' });
    expect(wf2.runs(w.id)[0]!.status).toBe('error');
  });
});

describe('MCP lumio_workflows (cœur complet)', () => {
  const TOKEN = 'tok-workflows-0123456789';
  const handles: Array<{ close: () => Promise<void> }> = [];
  afterEach(async () => {
    while (handles.length) await handles.pop()!.close();
  });

  it('proposé au chat et au code, jamais aux agents ni aux étapes ; l’IA ne peut rien activer', async () => {
    const starts: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const core: CoreHandle = await startCore({
      dataDir: ':memory:',
      token: TOKEN,
      disableAgentScheduler: true,
      adapters: {
        fake: {
          engine: 'fake',
          capabilities: CLAUDE_CAPABILITIES,
          start: (o, s) => (starts.push(o), inner.start(o, s)),
        },
      },
    });
    const ws = new WebSocket(`${core.url}?token=${TOKEN}`);
    await new Promise<void>((res, rej) => (ws.once('open', res), ws.once('error', rej)));
    let seq = 0;
    const call = (type: string, body: Record<string, unknown> = {}) =>
      new Promise<Reply>((resolve, reject) => {
        const id = `r-${++seq}`;
        const on = (raw: WebSocket.RawData) => {
          const m = JSON.parse(String(raw)) as Reply;
          if (m['id'] !== id) return;
          ws.off('message', on);
          if (m['type'] === 'error') reject(new Error(m['error'].message));
          else resolve(m);
        };
        ws.on('message', on);
        ws.send(JSON.stringify({ id, type, ...body }));
      });
    handles.push({
      close: async () => {
        ws.close();
        await core.close();
      },
    });

    const chat = await call('session.create', {
      kind: 'chat',
      engine: 'fake',
      permissionMode: 'default',
    });
    await call('session.send', { sessionId: chat['data'].session.id, text: 'crée un workflow' });
    await waitFor(() => starts.length >= 1 || undefined, 5000, 'démarrage chat');
    const srv = starts[0]!.mcpServers?.['lumio_workflows'] as {
      url: string;
      headers: Record<string, string>;
    };
    expect(srv.url).toMatch(/\/mcp\/workflows$/);
    expect((await fetch(srv.url, { method: 'POST', body: '{}' })).status).toBe(401);

    const client = new Client({ name: 't', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(srv.url), {
        requestInit: { headers: srv.headers },
      }),
    );
    expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual([
      'create_workflow',
      'delete_workflow',
      'get_workflow',
      'list_workflows',
      'run_workflow',
      'update_workflow',
    ]);
    const created = await client.callTool({
      name: 'create_workflow',
      arguments: {
        name: 'Veille',
        trigger: { type: 'schedule', cron: '0 8 * * *' },
        steps: [
          { type: 'ai', prompt: 'Résume' },
          { type: 'transform', template: '{{last}}' },
        ],
      },
    });
    expect(created.isError).toBeFalsy();
    const listed = (await call('workflow.list')) as Reply;
    expect(listed['data'].workflows[0]).toMatchObject({
      name: 'Veille',
      enabled: false,
      origin: 'ai',
    });
    const id = listed['data'].workflows[0].id as string;

    // Désactivé : l'IA ne peut pas le lancer.
    expect(
      (await client.callTool({ name: 'run_workflow', arguments: { workflow: 'Veille' } })).isError,
    ).toBe(true);
    // Un humain l'active : l'IA peut le lancer.
    await call('workflow.update', { workflowId: id, patch: { enabled: true } });
    const ran = await client.callTool({ name: 'run_workflow', arguments: { workflow: 'Veille' } });
    expect(ran.isError).toBeFalsy();
    // Une modification par l'IA le désactive.
    await client.callTool({
      name: 'update_workflow',
      arguments: { workflow: 'Veille', description: 'maj' },
    });
    expect(((await call('workflow.list')) as Reply)['data'].workflows[0].enabled).toBe(false);
    // Un workflow humain n'est pas supprimable par l'IA.
    await call('workflow.create', {
      draft: { name: 'Perso', steps: [{ type: 'transform', template: 'x' }] },
    });
    expect(
      (await client.callTool({ name: 'delete_workflow', arguments: { workflow: 'Perso' } }))
        .isError,
    ).toBe(true);
    expect(
      (await client.callTool({ name: 'delete_workflow', arguments: { workflow: 'Veille' } }))
        .isError,
    ).toBeFalsy();
    await client.close();

    // Étape IA d'un workflow : pas d'accès au MCP des workflows (pas de récursion).
    const before = starts.length;
    const w = (await call('workflow.create', {
      draft: { name: 'Ia', steps: [{ type: 'ai', prompt: 'x' }] },
    })) as Reply;
    await call('workflow.run', { workflowId: w['data'].workflow.id });
    await waitFor(() => starts.length > before || undefined, 5000, 'démarrage étape ia');
    expect(starts[before]!.mcpServers?.['lumio_workflows']).toBeUndefined();
  });
});
