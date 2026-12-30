import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { LumyAutonomy } from '@lumio/protocol';
import { eq } from 'drizzle-orm';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { LumyService, type LumyNotifyEvent, type LumyServiceOptions } from '../src/lumy';
import { settingsPatchKind, toolVerdict } from '../src/lumy-policy';
import { startCore, type CoreOptions } from '../src/server';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { lumyTasks } from '../src/storage/schema';
import { fixture, waitFor } from './helpers';

const say = (text: string) => ({
  type: 'assistant',
  message: { id: `m-${text}`, content: [{ type: 'text', text }] },
});
const result = (cost = 0) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  duration_ms: 1,
  total_cost_usd: cost,
  usage: { input_tokens: 1, output_tokens: 1 },
});
/** Tour qui dure `ms` puis répond. */
const slow = (ms: number, cost = 0) => [{ $fake: 'delay', ms }, say('fini'), result(cost)];
/** Tour qui demande la permission d'utiliser `tool`. */
const asks = (tool: string, input: Record<string, unknown> = {}) => [
  { $fake: 'permission', tool, input },
  { ...say('outil exécuté'), $when: 'allow' },
  { ...say('outil refusé'), $when: 'deny' },
  result(),
];

let storage: Storage;
let chatsDir: string;
let manager: SessionManager;
let lumy: LumyService;
let notifications: LumyNotifyEvent[];
const open: Array<{ lumy: LumyService; manager: SessionManager }> = [];

function build(lines: Record<string, unknown>[], opts: Partial<LumyServiceOptions> = {}) {
  const ref: { lumy?: LumyService } = {};
  manager = new SessionManager(
    new Repo(storage.db),
    { fake: new FakeAdapter({ fixture: lines }) },
    undefined,
    { chatsDir, lumy: { contextOf: (sid) => ref.lumy?.contextOf(sid) } },
  );
  lumy = new LumyService(storage.db, manager, {
    engineFor: () => 'fake',
    onNotify: (e) => notifications.push(e),
    ...opts,
  });
  ref.lumy = lumy;
  open.push({ lumy, manager });
}

beforeEach(() => {
  storage = openStorage(':memory:');
  chatsDir = mkdtempSync(join(tmpdir(), 'lumio-lumy-safety-'));
  notifications = [];
});
afterEach(async () => {
  for (const o of open.splice(0)) {
    o.lumy.stopScheduler();
    await o.manager.shutdown();
  }
  storage.close();
  rmSync(chatsDir, { recursive: true, force: true });
});

const status = (id: string) => lumy.getTask(id).status;
const until = (id: string, s: string) => waitFor(() => status(id) === s, 5000, `${id} → ${s}`);
const pending = () => lumy.listApprovals().filter((a) => a.status === 'pending');
const modeOf = (id: string) => manager.find(lumy.getTask(id).sessionId!)!.permissionMode;

describe('Reprise après un arrêt', () => {
  it('solde une mission coupée, prévient, et la routine repart', async () => {
    build(slow(60_000));
    const r = lumy.createRoutine({ name: 'Veille', prompt: 'p', schedule: '* * * * *' });
    const { task } = lumy.runRoutine(r.id);
    await until(task.id, 'running');
    const later = lumy.createTask({ title: 'Plus tard', prompt: 'p', startNow: false });
    await manager.shutdown();
    lumy.stopScheduler();

    storage.db.update(lumyTasks).set({ status: 'running' }).where(eq(lumyTasks.id, task.id)).run();
    build(slow(0));
    await lumy.recoverInterrupted();
    expect(lumy.getTask(task.id)).toMatchObject({ status: 'failed' });
    expect(lumy.getTask(task.id).statusNote).toContain('Interrompue');
    expect(lumy.getRoutine(r.id).lastStatus).toBe('error');
    expect(lumy.listInbox().some((i) => i.taskId === task.id && i.kind === 'alert')).toBe(true);
    expect(status(later.id)).toBe('queued');
    expect(await lumy.tick(new Date(Date.now() + 5 * 60_000))).toEqual([r.id]);
    await waitFor(() => lumy.getRoutine(r.id).lastStatus === 'ok', 5000, 'routine relancée');
  });

  it('applique l’autonomie aux conversations créées en mode auto par une ancienne version', async () => {
    build(slow(0));
    const id = lumy.ensureMainSession().session.id;
    await manager.setMode(id, 'auto');
    await lumy.recoverInterrupted();
    expect(manager.find(id)!.permissionMode).toBe('acceptEdits');
  });
});

describe('Résultat des missions', () => {
  it('un échec signalé par la mission reste un échec', async () => {
    build(slow(80));
    const t = lumy.createTask({ title: 'T', prompt: 'p' });
    await until(t.id, 'running');
    lumy.updateTaskFromMcp(t.id, { status: 'failed', statusNote: 'Accès refusé' });
    await waitFor(() => lumy.listInbox().find((i) => i.taskId === t.id), 5000, 'alerte');
    expect(lumy.getTask(t.id)).toMatchObject({ status: 'failed', statusNote: 'Accès refusé' });
    expect(lumy.listInbox().find((i) => i.taskId === t.id)).toMatchObject({ kind: 'alert' });
  });
});

describe('Autonomie appliquée par le code', () => {
  it.each<[LumyAutonomy, string]>([
    ['supervised', 'default'],
    ['balanced', 'acceptEdits'],
    ['autonomous', 'auto'],
  ])('%s : conversation et missions en mode %s', async (autonomy, mode) => {
    build(slow(0));
    await lumy.updateProfile({ autonomy });
    const t = lumy.createTask({ title: 'T', prompt: 'p' });
    await until(t.id, 'completed');
    expect(modeOf(t.id)).toBe(mode);
    expect(lumy.ensureMainSession().session.permissionMode).toBe(mode);
  });

  it('une routine « avec validation » est supervisée même en autonomie complète', async () => {
    build(asks('Write', { file_path: 'a' }));
    await lumy.updateProfile({ autonomy: 'autonomous' });
    const r = lumy.createRoutine({
      name: 'R',
      prompt: 'p',
      schedule: '0 0 1 1 *',
      requireApproval: true,
    });
    const { task } = lumy.runRoutine(r.id);
    await until(task.id, 'waiting_approval');
    expect(modeOf(task.id)).toBe('default');
    lumy.decideApproval(pending()[0]!.id, 'approved');
    await until(task.id, 'completed');
  });

  it.each([
    ['approved', 'outil exécuté'],
    ['rejected', 'outil refusé'],
  ] as const)('Bash en mission : approbation %s → « %s »', async (decision, expected) => {
    build(asks('Bash', { command: 'rm -rf build' }));
    const t = lumy.createTask({ title: 'T', prompt: 'p' });
    await until(t.id, 'waiting_approval');
    expect(pending()[0]).toMatchObject({ action: 'rm -rf build', taskId: t.id, riskLevel: 'high' });
    expect(notifications.some((n) => n.type === 'approval_pending')).toBe(true);
    lumy.decideApproval(pending()[0]!.id, decision);
    await until(t.id, 'completed');
    expect(lumy.getTask(t.id).result).toBe(expected);
  });

  it('se décide depuis la notification, sauf si l’action n’y tient pas ou porte un contenu joint', async () => {
    build(slow(0));
    const ask = (action: string, payload?: string) => {
      const { id } = lumy.requestApproval({ title: 'Test', action, ...(payload ? { payload } : {}) });
      return { id, action: notifications.at(-1)!.action! };
    };
    const short = ask('Lancer les tests');
    expect(short.action.canApprove).toBe(true);
    short.action.decide('approve');
    expect(lumy.getApproval(short.id).status).toBe('approved');
    expect(() => short.action.decide('reject')).toThrow();
    expect(ask('mot '.repeat(80)).action.canApprove).toBe(false);
    const joined = ask('Lancer les tests', 'contenu joint');
    expect(joined.action.canApprove).toBe(false);
    joined.action.decide('reject');
    expect(lumy.getApproval(joined.id).status).toBe('rejected');
  });

  it('sans réponse, l’outil est refusé', async () => {
    build(asks('Bash', { command: 'x' }), { approvalTimeoutMs: 40 });
    const t = lumy.createTask({ title: 'T', prompt: 'p' });
    await until(t.id, 'completed');
    expect(lumy.getTask(t.id).result).toBe('outil refusé');
  });

  it('une réponse donnée dans la conversation solde aussi l’approbation', async () => {
    build(asks('Bash', { command: 'x' }));
    const { session } = lumy.ensureMainSession();
    manager.send(session.id, 'vas-y');
    await waitFor(() => pending().length === 1, 5000, 'approbation');
    const req = manager.get(session.id).events.find((e) => e.type === 'permission.request')!;
    if (req.type !== 'permission.request') throw new Error('inattendu');
    manager.respondPermission(session.id, req.requestId, 'allow');
    expect(pending()).toHaveLength(0);
    expect(lumy.listApprovals()[0]!.status).toBe('approved');
  });

  it('une lecture passe sans demander ; une question en arrière-plan ne bloque pas', async () => {
    build([...asks('WebSearch').slice(0, 1), ...asks('AskUserQuestion')]);
    const t = lumy.createTask({ title: 'T', prompt: 'p' });
    await until(t.id, 'completed');
    expect(lumy.getTask(t.id).result).toBe('outil refusé');
    expect(lumy.listApprovals()).toHaveLength(0);
  });

  it('classe les outils et les réglages', () => {
    expect(toolVerdict('Bash', 'balanced')).toBe('ask');
    expect(toolVerdict('mcp__gmail__send', 'balanced')).toBe('ask');
    expect(toolVerdict('mcp__lumio_browser__browser_click', 'balanced')).toBe('ask');
    expect(toolVerdict('mcp__lumio_agents__run_agent', 'balanced')).toBe('ask');
    expect(toolVerdict('mcp__lumio_workflows__delete_workflow', 'balanced')).toBe('ask');
    expect(toolVerdict('mcp__lumio_agents__list_agents', 'supervised')).toBe('allow');
    expect(toolVerdict('Edit', 'balanced')).toBe('allow');
    expect(toolVerdict('Edit', 'supervised')).toBe('ask');
    expect(settingsPatchKind({ theme: 'aurora', voiceSpeed: 1 })).toBe('write');
    expect(settingsPatchKind({ theme: 'aurora', defaultPermissionMode: 'auto' })).toBe('sensitive');
  });
});

describe('Plafonds', () => {
  it('un seul briefing à la fois', async () => {
    build(slow(60));
    const t = lumy.runHeartbeat();
    expect(() => lumy.runHeartbeat()).toThrow(/déjà en cours/);
    await until(t.id, 'completed');
    await until(lumy.runHeartbeat().id, 'completed');
  });

  it('limite les missions simultanées et enchaîne la file', async () => {
    build(slow(60), { maxConcurrentTasks: 2 });
    const ids = [1, 2, 3, 4].map((n) => lumy.createTask({ title: `T${n}`, prompt: 'p' }).id);
    expect(ids.map(status)).toEqual(['running', 'running', 'queued', 'queued']);
    let max = 0;
    await waitFor(() => {
      max = Math.max(max, ids.filter((i) => status(i) === 'running').length);
      return ids.every((i) => status(i) === 'completed');
    });
    expect(max).toBe(2);
  });

  it('arrête une mission trop longue, sans compter l’attente d’approbation', async () => {
    build(slow(60_000), { taskTimeoutMs: 80 });
    const t = lumy.createTask({ title: 'Boucle', prompt: 'p' });
    await until(t.id, 'failed');
    expect(lumy.getTask(t.id).statusNote).toContain('Durée maximale');

    build(asks('Bash', { command: 'x' }), { taskTimeoutMs: 80 });
    const w = lumy.createTask({ title: 'Attend', prompt: 'p' });
    await until(w.id, 'waiting_approval');
    await new Promise((r) => setTimeout(r, 250));
    lumy.decideApproval(pending()[0]!.id, 'approved');
    await until(w.id, 'completed');
  });

  it('une mission ne peut pas en créer d’autres', async () => {
    build(slow(0));
    const t = lumy.createTask({ title: 'T', prompt: 'p' });
    await until(t.id, 'completed');
    const sid = lumy.getTask(t.id).sessionId!;
    expect(() => lumy.createTaskFromMcp(sid, { title: 'S', prompt: 'p' })).toThrow(/mission de fond/);
    const main = lumy.ensureMainSession().session.id;
    await until(lumy.createTaskFromMcp(main, { title: 'S', prompt: 'p' }).id, 'completed');
  });

  it('plafond quotidien : suspend l’automatique, pas l’utilisateur', async () => {
    build(slow(0, 0.6), { dailyBudgetUsd: 1 });
    const r = lumy.createRoutine({ name: 'R', prompt: 'p', schedule: '* * * * *' });
    const at = (m: number) => new Date(Date.now() + m * 60_000);
    expect(await lumy.tick(at(1))).toEqual([r.id]);
    await waitFor(() => lumy.getRoutine(r.id).lastStatus === 'ok');
    // La conversation de la première exécution est supprimée ici : son coût doit rester compté.
    expect(await lumy.tick(at(2))).toEqual([r.id]);
    await waitFor(() => lumy.getRoutine(r.id).lastStatus === 'ok');
    expect(await lumy.tick(at(3))).toEqual([]);
    expect(notifications.at(-1)!.body).toContain('Plafond quotidien');
    await until(lumy.runRoutine(r.id).task.id, 'completed');
  });
});

describe('Outils MCP et diffusion', () => {
  const TOKEN = 'lumy-safety-token-1234567890';
  let close: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const c of close.reverse()) await c();
    close = [];
  });

  async function setup(options: Partial<CoreOptions> = {}) {
    const starts: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const core = await startCore({
      ...options,
      dataDir: ':memory:',
      token: TOKEN,
      providersCheck: async () => [],
      adapters: {
        fake: {
          engine: 'fake',
          capabilities: CLAUDE_CAPABILITIES,
          start: (o, sink) => (starts.push(o), inner.start(o, sink)),
        },
      },
    });
    close.push(() => core.close());
    const connect = async () => {
      const ws = new WebSocket(`${core.url}?token=${TOKEN}`);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- messages JSON lus librement
      const messages: Array<Record<string, any>> = [];
      ws.on('message', (d) => messages.push(JSON.parse(String(d))));
      await new Promise((res) => ws.once('open', res));
      close.push(async () => ws.close());
      let n = 0;
      const call = async (type: string, body: Record<string, unknown> = {}) => {
        const id = `c${++n}`;
        ws.send(JSON.stringify({ id, type, ...body }));
        const m = await waitFor(() => messages.find((x) => x['id'] === id), 5000, type);
        if (m['type'] === 'error') throw new Error(m['error'].message);
        return m['data'];
      };
      return { call, messages };
    };
    const main = await connect();
    const { session } = await main.call('lumy.session');
    await main.call('session.send', { sessionId: session.id, text: 'bonjour' });
    await waitFor(() => starts.length > 0);
    const srv = starts[0]!.mcpServers!['lumio_lumy'] as {
      url: string;
      headers: Record<string, string>;
    };
    const client = new Client({ name: 't', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: srv.headers } }),
    );
    close.push(() => client.close());
    const tool = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      return { isError: !!r.isError, text: (r.content as Array<{ text: string }>)[0]!.text };
    };
    const approval = async () =>
      waitFor(
        () =>
          main.messages
            .filter((m) => m['type'] === 'lumy.updated')
            .at(-1)
            ?.['snapshot'].approvals.find((a: { status: string }) => a.status === 'pending'),
        5000,
        'approbation',
      );
    const pcTools = async () =>
      (await client.listTools()).tools.filter((t) => t.name.startsWith('pc_')).length;
    return { ...main, connect, tool, approval, pcTools };
  }

  it.each([
    ['lumio_terminal_write', { terminalId: 'x', data: 'rm -rf ~\r' }],
    ['lumio_kanban_start', { taskId: 'x' }],
    ['lumio_update_settings', { patch: { defaultPermissionMode: 'auto' } }],
  ])('%s n’a aucun effet sans accord', async (name, args) => {
    const { call, tool, approval } = await setup();
    const run = tool(name, args);
    const a = await approval();
    await call('lumy.approval.decide', { approvalId: a.id, decision: 'rejected' });
    expect(await run).toMatchObject({ isError: true, text: expect.stringContaining('refus') });
    expect((await call('settings.get')).settings.defaultPermissionMode).toBe('default');
  });

  it('un réglage sensible approuvé est appliqué ; un réglage vocal passe directement', async () => {
    const { call, tool, approval } = await setup();
    await call('settings.update', { patch: { memoryAutoExtract: false } });
    await call('settings.update', { patch: { theme: 'aurora' } });
    expect((await tool('lumio_update_settings', { patch: { voiceSpeed: 1.2 } })).isError).toBe(false);
    // Les autres réglages ne sont pas remis à leur valeur par défaut.
    expect((await call('settings.get')).settings).toMatchObject({
      voiceSpeed: 1.2,
      memoryAutoExtract: false,
    });
    const run = tool('lumio_update_settings', { patch: { defaultPermissionMode: 'plan' } });
    await call('lumy.approval.decide', { approvalId: (await approval()).id, decision: 'approved' });
    expect((await run).isError).toBe(false);
    expect((await call('settings.get')).settings.defaultPermissionMode).toBe('plan');
  });

  it('contrôle du PC : coupé par l’utilisateur seul, jamais proposé sur un serveur', async () => {
    const pc = { call: async () => ({ volume: 50, muted: false }), close: () => {} };
    const local = await setup({ pc });
    expect(await local.pcTools()).toBeGreaterThan(5);
    await local.call('settings.update', { patch: { lumyPcControl: false } });
    expect(await local.pcTools()).toBe(0);
    const on = await local.tool('lumio_update_settings', { patch: { lumyPcControl: true } });
    expect(on).toMatchObject({ isError: true, text: expect.stringContaining('Seul l’utilisateur') });
    expect(await local.pcTools()).toBe(0);
    expect(await (await setup({ pc, serverMode: true })).pcTools()).toBe(0);
  });

  it('diffuse des changements aux clients compatibles, l’état complet aux anciens', async () => {
    const { call, messages, connect } = await setup();
    const modern = await connect();
    await modern.call('lumy.get', { delta: true });
    await call('lumy.space.upsert', { space: { title: 'Suivi' } });
    const m = await waitFor(() =>
      modern.messages.find((x) => x['type'] === 'lumy.delta' && x['delta'].spaces.changed.length),
    );
    expect(m['delta'].spaces.changed[0].title).toBe('Suivi');
    expect(messages.some((x) => x['type'] === 'lumy.delta')).toBe(false);
    expect(
      messages.some((x) => x['type'] === 'lumy.updated' && x['snapshot'].spaces.length === 1),
    ).toBe(true);
  });
});
