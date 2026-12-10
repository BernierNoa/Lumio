import { AgentDraft, WidgetDaily, WorkflowDraft } from '@lumio/protocol';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLAUDE_CAPABILITIES } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { AgentService } from '../src/agents';
import { silentLogger } from '../src/logger';
import { startCore, type CoreHandle } from '../src/server';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { WorkflowService } from '../src/workflows';
import { createWidgetHandler, dailySummary } from '../src/widget';
import { fixture } from './helpers';

const draft = (d: Parameters<typeof WorkflowDraft.parse>[0]) => WorkflowDraft.parse(d);

let storage: Storage;
let chatsDir: string;
let manager: SessionManager;
let agents: AgentService;
let wf: WorkflowService;
let clock: number;

beforeEach(() => {
  storage = openStorage(':memory:');
  const repo = new Repo(storage.db);
  chatsDir = mkdtempSync(join(tmpdir(), 'lumio-widget-'));
  clock = new Date(2026, 11, 10, 9, 0, 0).getTime();
  manager = new SessionManager(
    repo,
    {
      fake: {
        engine: 'fake',
        capabilities: CLAUDE_CAPABILITIES,
        start: (o, s) => new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }).start(o, s),
      },
    },
    undefined,
    { chatsDir },
  );
  agents = new AgentService(storage.db, manager, { engineFor: () => 'fake', now: () => clock });
  wf = new WorkflowService(storage.db, manager, agents, {
    engineFor: () => 'fake',
    now: () => clock,
  });
});

afterEach(async () => {
  wf.stopScheduler();
  await manager.shutdown();
  storage.close();
  rmSync(chatsDir, { recursive: true, force: true });
});

describe('résumé du jour', () => {
  it('agrège brief, validations, agents planifiés et erreurs', async () => {
    const brief = wf.create(
      draft({
        name: 'Brief du matin',
        description: '',
        enabled: true,
        trigger: { type: 'schedule', cron: '0 9 * * *' },
        steps: [{ type: 'transform', id: 'txt', template: 'Bonjour {{now}}' }],
      }),
    );
    await wf.start(brief.id, 'schedule').done;

    const gated = wf.create(
      draft({
        name: 'Publication',
        description: '',
        enabled: true,
        trigger: { type: 'manual' },
        steps: [{ type: 'approval', id: 'ok', prompt: 'Publier ?', content: '{{last}}' }],
      }),
    );
    await wf.start(gated.id, 'manual').done;

    const broken = wf.create(
      draft({
        name: 'Cassé',
        description: '',
        enabled: true,
        trigger: { type: 'manual' },
        steps: [
          { type: 'http', id: 'api', method: 'GET', url: 'http://127.0.0.1:1/ko', headers: {}, body: '' },
        ],
      }),
    );
    await wf.start(broken.id, 'manual').done;

    agents.create(
      AgentDraft.parse({
      name: 'Veille',
      role: '',
      instructions: '',
      mission: 'Veiller',
      context: '',
      provider: 'claude',
      model: null,
      effort: null,
      mcp: true,
      talk: true,
      projectId: null,
      schedule: '0 8 * * *',
      scheduleEnabled: true,
      freshSessionOnCron: false,
      }),
    );

    const summary = dailySummary({ workflows: wf, agents, now: () => clock });
    expect(summary.date).toBe('2026-12-10');
    expect(summary.brief).toMatchObject({ workflowName: 'Brief du matin', status: 'success' });
    expect(summary.brief!.output).toContain('Bonjour');
    expect(summary.approvals).toHaveLength(1);
    expect(summary.approvals[0]).toMatchObject({
      workflowName: 'Publication',
      prompt: 'Publier ?',
    });
    expect(summary.agents).toHaveLength(1);
    expect(summary.agents[0]).toMatchObject({ name: 'Veille', schedule: '0 8 * * *' });
    expect(summary.agents[0]!.nextRunAt).toBeGreaterThan(clock);
    expect(summary.errors).toHaveLength(1);
    expect(summary.errors[0]).toMatchObject({ kind: 'workflow', name: 'Cassé' });
    expect(WidgetDaily.parse(summary)).toEqual(summary);
  });

  it('reste valide sans aucune donnée', () => {
    const summary = dailySummary({ workflows: wf, agents, now: () => clock });
    expect(summary).toMatchObject({ brief: null, approvals: [], agents: [], errors: [] });
  });
});

describe('endpoint /api/widget/daily', () => {
  const TOKEN = 'test-token-0123456789abcdef';
  let dir: string;
  let root: string;
  let core: CoreHandle | undefined;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'lumio-widget-http-'));
    root = join(dir, 'web');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>Lumio</title>');
    core = await startCore({
      token: TOKEN,
      dataDir: dir,
      logger: silentLogger,
      adapters: { fake: new FakeAdapter({ fixture: fixture('fake-chat.jsonl') }) },
      disableAgentScheduler: true,
      web: { root, publicOrigin: 'http://lumio.test', engine: 'fake', version: '9.9.9' },
    });
  });

  afterEach(async () => {
    await core?.close();
    core = undefined;
    rmSync(dir, { recursive: true, force: true });
  });

  it('exige une authentification', async () => {
    const r = await fetch(`${core!.url.replace(/^ws/, 'http')}/api/widget/daily`);
    expect(r.status).toBe(401);
  });

  it('renvoie le résumé au client authentifié', async () => {
    const r = await fetch(`${core!.url.replace(/^ws/, 'http')}/api/widget/daily`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    const body = WidgetDaily.parse(await r.json());
    expect(body.agents).toEqual([]);
    expect(body.brief).toBeNull();
  });

  it('refuse les méthodes autres que GET', () => {
    const handler = createWidgetHandler({
      workflows: wf,
      agents,
      authorized: () => true,
    });
    let status = 0;
    const res = {
      writeHead: (s: number) => {
        status = s;
        return res;
      },
      end: () => undefined,
    } as unknown as ServerResponse;
    const handled = handler(
      { url: '/api/widget/daily', method: 'POST' } as IncomingMessage,
      res,
    );
    expect(handled).toBe(true);
    expect(status).toBe(405);
  });
});
