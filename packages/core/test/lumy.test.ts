import { DEFAULT_LUMY_RULES, type LumySnapshot } from '@lumio/protocol';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { LumyService, type LumyNotifyEvent } from '../src/lumy';
import { startCore, type CoreHandle } from '../src/server';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture, waitFor } from './helpers';

let storage: Storage;
let chatsDir: string;
let manager: SessionManager;
let lumy: LumyService;
let notifications: LumyNotifyEvent[];
const sent: string[] = [];

function build(opts: { approvalTimeoutMs?: number } = {}) {
  const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
  const ref: { lumy?: LumyService } = {};
  manager = new SessionManager(
    new Repo(storage.db),
    {
      fake: {
        engine: 'fake',
        capabilities: CLAUDE_CAPABILITIES,
        start: (o, sink) => {
          const s = inner.start(o, sink);
          const send = s.send.bind(s);
          s.send = (t) => (sent.push(t), send(t));
          return s;
        },
      },
    },
    undefined,
    { chatsDir, lumy: { contextOf: (sid) => ref.lumy?.contextOf(sid) } },
  );
  lumy = new LumyService(storage.db, manager, {
    engineFor: () => 'fake',
    onNotify: (e) => notifications.push(e),
    ...opts,
  });
  ref.lumy = lumy;
}

beforeEach(() => {
  storage = openStorage(':memory:');
  chatsDir = mkdtempSync(join(tmpdir(), 'lumio-lumy-'));
  notifications = [];
  sent.length = 0;
  build();
});
afterEach(async () => {
  lumy.stopScheduler();
  await manager.shutdown();
  storage.close();
  rmSync(chatsDir, { recursive: true, force: true });
});

const taskDone = (id: string) => waitFor(() => lumy.getTask(id).status === 'completed' || undefined, 5000, 'mission terminée');

describe('Profil et conversation principale', () => {
  it('crée paresseusement le profil par défaut', () => {
    const p = lumy.getProfile();
    expect(p).toMatchObject({
      name: 'Lumy',
      handle: '@lumy',
      autonomy: 'balanced',
      memoryMode: 'read_write',
      heartbeatEnabled: false,
      mainSessionId: null,
    });
    expect(p.rules).toEqual([...DEFAULT_LUMY_RULES]);
    expect(lumy.getProfile().createdAt).toBe(p.createdAt);
  });

  it('updateProfile normalise le handle et notifie les abonnés', async () => {
    const snaps: LumySnapshot[] = [];
    const off = lumy.subscribe((s) => snaps.push(s));
    const p = await lumy.updateProfile({
      name: '  Aura ',
      handle: '@@aura',
      orbStyle: 'orb',
      rules: ['Jamais de suppression'],
      autonomy: 'supervised',
      heartbeatEnabled: true,
      heartbeatCron: '0 9 * * *',
    });
    expect(p).toMatchObject({
      name: 'Aura',
      handle: '@aura',
      rules: ['Jamais de suppression'],
      autonomy: 'supervised',
      heartbeatEnabled: true,
      heartbeatCron: '0 9 * * *',
    });
    expect(p.nextHeartbeatAt).toBeTypeOf('number');
    expect(snaps.at(-1)?.profile.name).toBe('Aura');
    off();
    const n = snaps.length;
    await lumy.updateProfile({ name: 'Autre' });
    expect(snaps).toHaveLength(n);
  });

  it('ensureMainSession est idempotente et construit le contexte XML', async () => {
    const a = lumy.ensureMainSession();
    const b = lumy.ensureMainSession();
    expect(b.session.id).toBe(a.session.id);
    expect(a.profile.mainSessionId).toBe(a.session.id);
    expect(lumy.isLumySession(a.session.id)).toBe(true);
    expect(lumy.isLumySession('inconnue')).toBe(false);
    expect(lumy.contextOf('inconnue')).toBeUndefined();
    await lumy.updateProfile({ rules: ['Pas d’envoi sans accord'], autonomy: 'supervised' });
    const ctx = lumy.contextOf(a.session.id)!;
    expect(ctx).toContain('<lumy_identity>');
    expect(ctx).toContain('<lumy_rules>');
    expect(ctx).toContain('- Pas d’envoi sans accord');
    expect(ctx).toContain('<lumy_autonomy>\nSUPERVISÉE');
    expect(ctx).toContain('<lumy_capabilities>');
    expect(ctx).not.toContain('<lumy_current_task');
  });

  it('resetMainSession crée une nouvelle session et conserve routines, missions et espaces', async () => {
    const first = lumy.ensureMainSession().session.id;
    const r = lumy.createRoutine({ name: 'R', prompt: 'p', schedule: '0 8 * * *' });
    const t = lumy.createTask({ title: 'T', prompt: 'p', startNow: false });
    const s = lumy.upsertSpace({ title: 'Espace' });
    const next = (await lumy.resetMainSession()).session.id;
    expect(next).not.toBe(first);
    expect(lumy.getProfile().mainSessionId).toBe(next);
    expect(lumy.isLumySession(next)).toBe(true);
    expect(lumy.getRoutine(r.id).name).toBe('R');
    expect(lumy.getTask(t.id).title).toBe('T');
    expect(lumy.listSpaces().map((x) => x.id)).toEqual([s.id]);
  });
});

describe('Missions de fond', () => {
  it('createTask(startNow) s’exécute, publie le livrable et notifie', async () => {
    const t = lumy.createTask({ title: 'Veille', prompt: 'Fais une veille' });
    expect(t.status).toBe('queued');
    await taskDone(t.id);
    const done = lumy.getTask(t.id);
    expect(done).toMatchObject({ status: 'completed', progress: 100, source: 'user' });
    expect(done.result).toContain('Fais une veille');
    expect(done.sessionId).toBeTruthy();
    expect(lumy.isLumySession(done.sessionId!)).toBe(true);
    const item = lumy.listInbox().find((i) => i.taskId === t.id)!;
    expect(item.kind).toBe('task_done');
    expect(item.body).toBe(done.result);
    expect(notifications.find((n) => n.type === 'run_finished')).toMatchObject({
      dedupKey: `lumy-task:${t.id}`,
    });
    expect(sent.some((m) => m.includes('Mission de fond') && m.includes(t.id))).toBe(true);
    expect(lumy.contextOf(done.sessionId!)).toContain(`<lumy_current_task id="${t.id}"`);
  });

  it('startNow:false laisse la mission en file ; runTask la lance', async () => {
    const t = lumy.createTask({ title: 'Plus tard', prompt: 'x', startNow: false });
    await new Promise((r) => setTimeout(r, 30));
    expect(lumy.getTask(t.id).status).toBe('queued');
    lumy.runTask(t.id);
    await taskDone(t.id);
  });

  it('steerTask sans session complète le prompt ; avec session envoie la consigne', async () => {
    const t = lumy.createTask({ title: 'Guidée', prompt: 'base', startNow: false });
    const steered = await lumy.steerTask(t.id, 'Plutôt en bref');
    expect(steered.statusNote).toContain('Plutôt en bref');
    expect(steered.prompt).toContain('Consigne de l’utilisateur : Plutôt en bref');

    const t2 = lumy.createTask({ title: 'Deux', prompt: 'autre' });
    await waitFor(() => lumy.getTask(t2.id).sessionId || undefined, 5000, 'session');
    await taskDone(t2.id);
    await expect(lumy.steerTask(t2.id, 'trop tard')).rejects.toThrow(/en cours/);
  });

  it('steerTask transmet une consigne à la session d’une mission en attente d’approbation', async () => {
    const t = lumy.createTask({ title: 'Attente', prompt: 'p' });
    await taskDone(t.id);
    // Force un état actif avec session vivante pour vérifier l'envoi direct.
    lumy.updateTaskFromMcp(t.id, { status: 'running' });
    const before = sent.length;
    const r = await lumy.steerTask(t.id, 'Ajoute un tableau');
    expect(r.statusNote).toContain('Ajoute un tableau');
    await waitFor(() => sent.length > before || undefined, 5000, 'consigne envoyée');
    expect(sent.at(-1)).toContain('Ajoute un tableau');
  });

  it('cancelTask annule et rejette l’approbation en attente', async () => {
    const t = lumy.createTask({ title: 'À annuler', prompt: 'p', startNow: false });
    const a = lumy.requestApproval({ title: 'Envoyer', action: 'mail', taskId: t.id });
    expect(lumy.getTask(t.id).status).toBe('waiting_approval');
    const cancelled = await lumy.cancelTask(t.id);
    expect(cancelled.status).toBe('cancelled');
    expect(lumy.getApproval(a.id)).toMatchObject({ status: 'rejected', decisionNote: 'Mission annulée' });
    expect(lumy.snapshot().pendingApprovalsCount).toBe(0);
    // Idempotent
    expect((await lumy.cancelTask(t.id)).status).toBe('cancelled');
  });

  it('promoteTaskToRoutine crée une routine planifiée', () => {
    const t = lumy.createTask({ title: 'Rapport', prompt: 'Compile', startNow: false });
    const r = lumy.promoteTaskToRoutine(t.id, 'Rapport quotidien', '0 7 * * *');
    expect(r).toMatchObject({ name: 'Rapport quotidien', prompt: 'Compile', schedule: '0 7 * * *' });
    expect(r.description).toContain('Rapport');
    expect(lumy.listRoutines().map((x) => x.id)).toContain(r.id);
  });

  it('removeTask supprime la mission', async () => {
    const t = lumy.createTask({ title: 'X', prompt: 'p', startNow: false });
    await lumy.removeTask(t.id);
    expect(() => lumy.getTask(t.id)).toThrow(/inconnue/);
  });
});

describe('Routines et battement de cœur', () => {
  it('createRoutine / updateRoutine / removeRoutine et nextRunAt', async () => {
    const r = lumy.createRoutine({ name: ' Matin ', prompt: 'p', schedule: '30 8 * * *' });
    expect(r).toMatchObject({ name: 'Matin', runCount: 0, lastRunAt: null, enabled: true });
    expect(r.nextRunAt).toBeTypeOf('number');
    expect(new Date(r.nextRunAt!).getMinutes()).toBe(30);
    const u = lumy.updateRoutine(r.id, { enabled: false, name: 'Soir' });
    expect(u).toMatchObject({ name: 'Soir', enabled: false, nextRunAt: null });
    expect(lumy.updateRoutine(r.id, { enabled: true, schedule: '15 6 * * *' }).nextRunAt).not.toBeNull();
    await lumy.removeRoutine(r.id);
    expect(lumy.listRoutines()).toEqual([]);
    expect(() => lumy.getRoutine(r.id)).toThrow(/inconnue/);
  });

  it('tick déclenche une routine une seule fois par minute', async () => {
    const r = lumy.createRoutine({ name: 'Bilan', prompt: 'Fais le bilan', schedule: '0 8 * * *' });
    const at = new Date(2026, 11, 1, 8, 0, 10);
    expect(await lumy.tick(new Date(2026, 11, 1, 7, 59))).toEqual([]);
    expect(await lumy.tick(at)).toEqual([r.id]);
    expect(await lumy.tick(new Date(2026, 11, 1, 8, 0, 40))).toEqual([]);
    const after = lumy.getRoutine(r.id);
    expect(after.runCount).toBe(1);
    expect(after.lastRunAt).not.toBeNull();
    const task = lumy.listTasks().find((t) => t.routineId === r.id)!;
    expect(task.source).toBe('routine');
    await taskDone(task.id);
    await waitFor(() => lumy.getRoutine(r.id).lastStatus === 'ok' || undefined, 5000, 'routine ok');
    expect(lumy.listInbox().find((i) => i.taskId === task.id)?.kind).toBe('routine_report');
  });

  it('tick ignore les routines désactivées', async () => {
    lumy.createRoutine({ name: 'Off', prompt: 'p', schedule: '0 8 * * *', enabled: false });
    expect(await lumy.tick(new Date(2026, 11, 1, 8, 0))).toEqual([]);
  });

  it('tick déclenche le heartbeat proactif', async () => {
    await lumy.updateProfile({ heartbeatEnabled: true, heartbeatCron: '0 9 * * *' });
    expect(await lumy.tick(new Date(2026, 11, 1, 9, 0, 5))).toEqual(['heartbeat']);
    expect(await lumy.tick(new Date(2026, 11, 1, 9, 0, 45))).toEqual([]);
    expect(lumy.getProfile().lastHeartbeatAt).not.toBeNull();
    const task = lumy.listTasks().find((t) => t.source === 'heartbeat')!;
    expect(task.title).toBe('Briefing proactif');
    await taskDone(task.id);
    expect(lumy.listInbox().find((i) => i.taskId === task.id)?.kind).toBe('briefing');
  });

  it('tick ne déclenche pas le heartbeat quand il est désactivé', async () => {
    expect(await lumy.tick(new Date(2026, 11, 1, 8, 0))).toEqual([]);
    expect(lumy.listTasks()).toEqual([]);
  });

  it('runRoutine refuse une exécution simultanée', () => {
    const r = lumy.createRoutine({ name: 'Une', prompt: 'p', schedule: '0 8 * * *' });
    lumy.runRoutine(r.id);
    expect(() => lumy.runRoutine(r.id)).toThrow(/déjà en cours/);
  });
});

describe('Approbations (HITL)', () => {
  it('requestApproval crée la demande, l’inbox, la notification et le statut', () => {
    const t = lumy.createTask({ title: 'Mission', prompt: 'p', startNow: false });
    lumy.updateTaskFromMcp(t.id, { status: 'running' });
    const a = lumy.requestApproval({ title: 'Supprimer', action: 'rm -rf', taskId: t.id, riskLevel: 'high' });
    expect(a).toMatchObject({ status: 'pending', riskLevel: 'high', taskId: t.id });
    expect(lumy.getTask(t.id).status).toBe('waiting_approval');
    const item = lumy.listInbox().find((i) => i.approvalId === a.id)!;
    expect(item.kind).toBe('approval');
    expect(notifications.find((n) => n.type === 'approval_pending')?.dedupKey).toBe(
      `lumy-approval:${a.id}`,
    );
    const snap = lumy.snapshot();
    expect(snap.pendingApprovalsCount).toBe(1);
    expect(snap.status).toBe('waiting_approval');
  });

  it('waitForApproval se résout dès decideApproval et restaure la mission', async () => {
    const t = lumy.createTask({ title: 'Mission', prompt: 'p', startNow: false });
    lumy.updateTaskFromMcp(t.id, { status: 'running' });
    const a = lumy.requestApproval({ title: 'Envoyer', action: 'mail', taskId: t.id });
    const waiting = lumy.waitForApproval(a.id);
    lumy.decideApproval(a.id, 'approved', 'Go!');
    const done = await waiting;
    expect(done).toMatchObject({ status: 'approved', decisionNote: 'Go!' });
    expect(done.decidedAt).not.toBeNull();
    expect(lumy.listInbox().find((i) => i.approvalId === a.id)?.unread).toBe(false);
    expect(lumy.getTask(t.id).status).toBe('running');
    expect(lumy.snapshot().pendingApprovalsCount).toBe(0);
    expect(() => lumy.decideApproval(a.id, 'rejected')).toThrow(/déjà/);
  });

  it('une approbation expire proprement après le délai', async () => {
    await manager.shutdown();
    storage.close();
    storage = openStorage(':memory:');
    build({ approvalTimeoutMs: 50 });
    const a = lumy.requestApproval({ title: 'Vite', action: 'x' });
    const done = await lumy.waitForApproval(a.id);
    expect(done.status).toBe('expired');
    expect(lumy.snapshot().pendingApprovalsCount).toBe(0);
  });
});

describe('Boîte de réception et espaces', () => {
  it('gère lecture, épinglage, archivage et suppression', () => {
    const a = lumy.postInbox({ kind: 'insight', title: ' A ', body: 'x' });
    const b = lumy.postInbox({ kind: 'alert', title: 'B', notify: true });
    expect(a.title).toBe('A');
    expect(lumy.snapshot().unreadCount).toBe(2);
    expect(notifications.filter((n) => n.dedupKey.startsWith('lumy-inbox:'))).toHaveLength(1);
    lumy.markInboxRead(a.id);
    expect(lumy.snapshot().unreadCount).toBe(1);
    lumy.markInboxRead();
    expect(lumy.snapshot().unreadCount).toBe(0);
    expect(lumy.updateInbox(b.id, { pinned: true, unread: true })).toMatchObject({
      pinned: true,
      unread: true,
    });
    expect(lumy.snapshot().unreadCount).toBe(1);
    lumy.updateInbox(b.id, { archived: true });
    expect(lumy.snapshot().unreadCount).toBe(0);
    expect(() => lumy.updateInbox('nope', { pinned: true })).toThrow();
    lumy.removeInbox(a.id);
    expect(lumy.listInbox().map((i) => i.id)).toEqual([b.id]);
  });

  it('upsertSpace : slug auto, mise à jour par id ou slug, champs préservés', () => {
    const s = lumy.upsertSpace({ title: 'Mon Tableau Été' });
    expect(s.slug).toBe('mon-tableau-ete');
    expect(lumy.upsertSpace({ title: 'Mon Tableau Été' }).slug).toBe('mon-tableau-ete-2');
    const withItems = lumy.upsertSpace({
      id: s.id,
      title: 'Mon Tableau Été',
      content: '# Hello',
      items: [{ id: 'ca', label: 'CA', value: '10', status: 'ok', detail: '' }],
      pinned: true,
    });
    expect(withItems.id).toBe(s.id);
    expect(withItems.items).toHaveLength(1);
    const bySlug = lumy.upsertSpace({ slug: 'mon-tableau-ete', title: 'Nouveau titre' });
    expect(bySlug.id).toBe(s.id);
    expect(bySlug).toMatchObject({ title: 'Nouveau titre', content: '# Hello', pinned: true });
    expect(bySlug.items).toHaveLength(1);
    lumy.removeSpace(s.id);
    expect(lumy.listSpaces().map((x) => x.id)).not.toContain(s.id);
    expect(() => lumy.removeSpace(s.id)).toThrow(/inconnu/);
  });
});

describe('MCP lumio_lumy + RPC WebSocket', () => {
  const TOKEN = 'lumy-test-token-1234567890';
  const handles: Array<{ close: () => Promise<void> }> = [];
  afterEach(async () => {
    while (handles.length) await handles.pop()!.close();
  });

  async function setupCore() {
    const starts: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const core: CoreHandle = await startCore({
      dataDir: ':memory:',
      token: TOKEN,
      providersCheck: async () => [],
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
    const call = <T = Record<string, unknown>>(type: string, body: Record<string, unknown> = {}) =>
      new Promise<{ data: T }>((resolve, reject) => {
        const id = `r-${++seq}`;
        const onMsg = (raw: WebSocket.RawData) => {
          const m = JSON.parse(String(raw)) as {
            id?: string;
            type?: string;
            data?: T;
            error?: { message?: string };
          };
          if (m.id !== id) return;
          ws.off('message', onMsg);
          if (m.type === 'error') reject(new Error(String(m.error?.message ?? 'Erreur RPC')));
          else resolve({ data: m.data as T });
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

  it('pilote Lumy en RPC et diffuse lumy.updated en temps réel', async () => {
    const { call, messages } = await setupCore();
    const got = await call<{ snapshot: LumySnapshot }>('lumy.get');
    expect(got.data.snapshot.profile.name).toBe('Lumy');

    const mark = messages.length;
    const upd = await call<{ profile: { name: string; handle: string } }>('lumy.updateProfile', {
      patch: { name: 'Nova', handle: 'nova' },
    });
    expect(upd.data.profile).toMatchObject({ name: 'Nova', handle: '@nova' });
    await waitFor(
      () =>
        messages
          .slice(mark)
          .find((m) => m['type'] === 'lumy.updated' && (m['snapshot'] as LumySnapshot).profile.name === 'Nova'),
      5000,
      'lumy.updated',
    );

    const sess = await call<{ session: { id: string }; profile: { mainSessionId: string | null } }>(
      'lumy.session',
    );
    expect(sess.data.session.id).toBe(sess.data.profile.mainSessionId);

    const task = await call<{ task: { title: string; status: string } }>('lumy.task.create', {
      draft: { title: 'RPC', prompt: 'Salut', startNow: false },
    });
    expect(task.data.task).toMatchObject({ title: 'RPC', status: 'queued' });

    const routine = await call<{ routine: { nextRunAt: number | null } }>('lumy.routine.create', {
      draft: { name: 'R', prompt: 'p', schedule: '0 8 * * *' },
    });
    expect(routine.data.routine.nextRunAt).toBeTypeOf('number');

    const space = await call<{ space: { slug: string } }>('lumy.space.upsert', {
      space: { title: 'Suivi' },
    });
    expect(space.data.space.slug).toBe('suivi');

    const snap = (await call<{ snapshot: LumySnapshot }>('lumy.get')).data.snapshot;
    expect(snap.tasks).toHaveLength(1);
    expect(snap.routines).toHaveLength(1);
    expect(snap.spaces).toHaveLength(1);

    const mark2 = messages.length;
    await call('lumy.inbox.markRead', { all: true });
    await waitFor(
      () => messages.slice(mark2).find((m) => m['type'] === 'lumy.updated'),
      5000,
      'lumy.updated markRead',
    );
  });

  it('MCP /mcp/lumy : 401 sans jeton, outils accessibles avec le jeton de session Lumy', async () => {
    const { call, starts } = await setupCore();
    const sess = await call<{ session: { id: string } }>('lumy.session');
    const sessionId = sess.data.session.id;
    await call('session.send', { sessionId, text: 'bonjour' });
    await waitFor(() => starts.length > 0 || undefined, 5000, 'démarrage Lumy');
    const srv = starts[0]!.mcpServers?.['lumio_lumy'] as {
      type: string;
      url: string;
      headers: Record<string, string>;
    };
    expect(srv.url).toMatch(/\/mcp\/lumy$/);
    expect(starts[0]!.systemPromptAppend).toContain('<lumy_identity>');

    expect((await fetch(srv.url, { method: 'POST', body: '{}' })).status).toBe(401);
    const forged = await fetch(srv.url, {
      method: 'POST',
      body: '{}',
      headers: { ...srv.headers, authorization: 'Bearer ' + 'a'.repeat(64) },
    });
    expect(forged.status).toBe(401);

    const client = new Client({ name: 'lumy-test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: srv.headers } }),
    );
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'lumy_get_state',
        'lumy_create_task',
        'lumy_request_approval',
        'lumy_upsert_space',
        'lumy_post_inbox',
      ]),
    );
    const space = await client.callTool({
      name: 'lumy_upsert_space',
      arguments: { title: 'Via MCP', content: 'ok' },
    });
    expect(space.isError).toBeFalsy();
    const state = await client.callTool({ name: 'lumy_get_state', arguments: {} });
    expect(JSON.stringify(state.content)).toContain('via-mcp');
    await client.close();
  });

  it('mode J.A.R.V.I.S. : accès complet aux outils Lumio, restrictTools=false, scène live et navigation UI', async () => {
    const { call, messages, starts } = await setupCore();
    const sess = await call<{ session: { id: string } }>('lumy.session');
    const sessionId = sess.data.session.id;
    await call('session.send', { sessionId, text: 'montre-moi la télémétrie' });
    await waitFor(() => starts.length > 0 || undefined, 5000, 'démarrage Lumy JARVIS');

    // Lumy n'a jamais les outils natifs bridés, même sans projet de code lié.
    expect(starts[0]!.restrictTools).toBe(false);
    // Tous les serveurs MCP internes de Lumio sont injectés.
    const servers = starts[0]!.mcpServers ?? {};
    expect(Object.keys(servers)).toEqual(
      expect.arrayContaining([
        'lumio_lumy',
        'lumio_memory',
        'lumio_agents',
        'lumio_workflows',
        'lumio_artifacts',
        'lumio_orchestrator',
      ]),
    );

    const srv = servers['lumio_lumy'] as {
      type: string;
      url: string;
      headers: Record<string, string>;
    };
    const client = new Client({ name: 'lumy-jarvis-test', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(srv.url), { requestInit: { headers: srv.headers } }),
    );
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'lumy_stage_present',
        'lumy_stage_update',
        'lumy_stage_clear',
        'lumio_list_projects',
        'lumio_git_status',
        'lumio_kanban_list',
        'lumio_terminal_list',
        'lumio_list_sessions',
        'lumio_search_history',
        'lumio_get_telemetry',
        'lumio_get_settings',
        'lumio_update_settings',
        'lumio_navigate',
        'lumio_project_add',
        'lumio_code_start',
        'lumio_session_send',
        'lumio_session_wait',
        'lumio_session_interrupt',
      ]),
    );

    // Télémétrie temps réel
    const tel = await client.callTool({ name: 'lumio_get_telemetry', arguments: {} });
    expect(tel.isError).toBeFalsy();
    expect(JSON.stringify(tel.content)).toContain('memTotalMb');

    // Projection holographique HTML animée en direct (génère previewPath sécurisé)
    const present = await client.callTool({
      name: 'lumy_stage_present',
      arguments: {
        title: 'Réacteur Arc',
        scene: {
          kind: 'html',
          html: '<canvas id="c"></canvas>',
          steps: [
            { title: 'Étape 1', caption: 'Allumage' },
            { title: 'Étape 2', caption: 'Stabilisation' },
          ],
          activeStep: 0,
        },
      },
    });
    expect(present.isError).toBeFalsy();

    const snap1 = (await call<{ snapshot: LumySnapshot }>('lumy.get')).data.snapshot;
    expect(snap1.stage?.title).toBe('Réacteur Arc');
    expect(snap1.stage?.scene.kind).toBe('html');
    if (snap1.stage?.scene.kind === 'html') {
      expect(snap1.stage.scene.previewPath).toMatch(/^\/artifact\/[0-9a-f]{48}$/);
      expect(snap1.stage.scene.activeStep).toBe(0);
    }

    // Changement d'étape côté utilisateur via RPC
    const stepped = await call<{ stage: LumySnapshot['stage'] }>('lumy.stage.setStep', { step: 1 });
    expect(stepped.data.stage?.scene.kind === 'html' && stepped.data.stage.scene.activeStep).toBe(1);

    // Sauvegarde de la scène comme artéfact persistant
    const saved = await call<{ artifact: { title: string; kind: string } }>('lumy.stage.saveArtifact');
    expect(saved.data.artifact).toMatchObject({ title: 'Réacteur Arc', kind: 'html' });

    // Navigation UI pilotée par Lumy -> broadcast WS lumy.action
    const mark = messages.length;
    const nav = await client.callTool({
      name: 'lumio_navigate',
      arguments: { route: 'code' },
    });
    expect(nav.isError).toBeFalsy();
    await waitFor(
      () =>
        messages
          .slice(mark)
          .find(
            (m) =>
              m['type'] === 'lumy.action' &&
              (m['action'] as { type?: string; route?: string })?.route === 'code',
          ),
      5000,
      'lumy.action navigate',
    );

    // Fermeture de la projection via RPC
    await call('lumy.stage.clear');
    const snap2 = (await call<{ snapshot: LumySnapshot }>('lumy.get')).data.snapshot;
    expect(snap2.stage).toBeNull();

    // Pilotage de vraies sessions de code : création dans un projet, consigne, suivi et relance
    const dir = mkdtempSync(join(tmpdir(), 'lumio-lumy-code-'));
    try {
      const proj = await call<{ project: { id: string } }>('project.add', {
        path: dir,
        name: 'LumyCode',
      });
      const projectId = proj.data.project.id;
      const started = await client.callTool({
        name: 'lumio_code_start',
        arguments: { projectId, prompt: 'Range le projet', title: 'Mission code test' },
      });
      expect(started.isError).toBeFalsy();
      const startedBody = JSON.parse(
        (started.content as Array<{ text?: string }>)[0]?.text ?? '{}',
      ) as { kind?: string; title?: string; sessionId?: string; status?: string };
      expect(startedBody.kind).toBe('code');
      expect(startedBody.title).toBe('Mission code test');
      expect(startedBody.sessionId).toBeTruthy();
      const codeSessionId = startedBody.sessionId!;

      const waited = await client.callTool({
        name: 'lumio_session_wait',
        arguments: { sessionId: codeSessionId, timeoutSeconds: 10 },
      });
      expect(waited.isError).toBeFalsy();
      const waitedBody = JSON.parse(
        (waited.content as Array<{ text?: string }>)[0]?.text ?? '{}',
      ) as { outcome?: string; lastAssistantMessage?: string; title?: string };
      expect(waitedBody.outcome).toBe('idle');
      expect(waitedBody.title).toBe('Mission code test');
      expect(waitedBody.lastAssistantMessage).toContain('Range le projet');

      const sentMore = await client.callTool({
        name: 'lumio_session_send',
        arguments: { sessionId: codeSessionId, text: 'Continue', waitSeconds: 10 },
      });
      expect(sentMore.isError).toBeFalsy();
      const sentBody = JSON.parse(
        (sentMore.content as Array<{ text?: string }>)[0]?.text ?? '{}',
      ) as { outcome?: string; lastAssistantMessage?: string };
      expect(sentBody.outcome).toBe('idle');
      expect(sentBody.lastAssistantMessage).toContain('Continue');

      const listed = await client.callTool({
        name: 'lumio_list_sessions',
        arguments: { kind: 'code', limit: 5 },
      });
      expect(JSON.stringify(listed.content)).toContain(codeSessionId);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // Accès à lumio_agents (même sans agent pré-existant : Lumy peut créer un agent)
    const agentsSrv = servers['lumio_agents'] as {
      url: string;
      headers: Record<string, string>;
    };
    const agentsClient = new Client({ name: 'lumy-agents-test', version: '1.0.0' });
    await agentsClient.connect(
      new StreamableHTTPClientTransport(new URL(agentsSrv.url), {
        requestInit: { headers: agentsSrv.headers },
      }),
    );
    const agentTools = (await agentsClient.listTools()).tools.map((t) => t.name);
    expect(agentTools).toEqual(
      expect.arrayContaining(['list_agents', 'create_agent', 'run_agent', 'ask_agent']),
    );
    await agentsClient.close();
    await client.close();
  });
});

describe('Optimisations de latence Lumy', () => {
  it('getProfile() retourne par défaut fastMode: true et fastModel: null', () => {
    const p = lumy.getProfile();
    expect(p.fastMode).toBe(true);
    expect(p.fastModel).toBeNull();
  });

  it('updateProfile(fastMode/fastModel) met à jour sans fermer la session chaude', async () => {
    const { session } = lumy.ensureMainSession();
    let closes = 0;
    const origClose = manager.close.bind(manager);
    manager.close = async (id: string) => {
      if (id === session.id) closes++;
      return origClose(id);
    };

    const updated = await lumy.updateProfile({
      fastMode: false,
      fastModel: 'claude-haiku-5-5',
    });
    expect(updated.fastMode).toBe(false);
    expect(updated.fastModel).toBe('claude-haiku-5-5');
    expect(closes).toBe(0);
  });

  it('contextOf() reste stable à la minute près (identique à 10h01 et 10h02)', () => {
    const { session } = lumy.ensureMainSession();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 4, 1, 10, 1, 0));
      const ctx1 = lumy.contextOf(session.id);
      vi.setSystemTime(new Date(2026, 4, 1, 10, 2, 0));
      const ctx2 = lumy.contextOf(session.id);
      expect(ctx1).toBeDefined();
      expect(ctx1).toBe(ctx2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('routage rapide via startCore + session.send selon le type de message', async () => {
    const TOKEN = 'lumy-fast-routing-token-0123456789';
    const calls: Array<{ kind: 'setModel' | 'setFast'; value: unknown }> = [];
    const adapterOptsList: Array<{ mcpScope?: unknown }> = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });

    const core: CoreHandle = await startCore({
      dataDir: ':memory:',
      token: TOKEN,
      providersCheck: async () => [],
      adapters: {
        claude: {
          engine: 'claude',
          capabilities: CLAUDE_CAPABILITIES,
          start: (o, sink) => {
            const s = inner.start(o, sink);
            const origSend = s.send.bind(s);
            s.send = (t, media, opts) => {
              adapterOptsList.push({ mcpScope: opts?.mcpScope });
              origSend(t, media, opts);
            };
            const origSetModel = s.setModel.bind(s);
            s.setModel = async (m) => {
              calls.push({ kind: 'setModel', value: m });
              return origSetModel(m);
            };
            s.setFast = async (fast) => {
              calls.push({ kind: 'setFast', value: fast });
            };
            return s;
          },
        },
      },
    });

    const ws = new WebSocket(`${core.url}?token=${TOKEN}`);
    const events: Array<{ type?: string; event?: { type?: string; sessionId?: string } }> = [];
    ws.on('message', (d) => events.push(JSON.parse(String(d))));
    await new Promise<void>((res, rej) => {
      ws.once('open', res);
      ws.once('error', rej);
    });

    let seq = 0;
    const call = <T = Record<string, unknown>>(type: string, body: Record<string, unknown> = {}) =>
      new Promise<{ data: T }>((resolve, reject) => {
        const id = `r-${++seq}`;
        const onMsg = (raw: WebSocket.RawData) => {
          const m = JSON.parse(String(raw)) as {
            id?: string;
            type?: string;
            data?: T;
            error?: { message?: string };
          };
          if (m.id !== id) return;
          ws.off('message', onMsg);
          if (m.type === 'error') reject(new Error(m.error?.message ?? 'ws error'));
          else resolve({ data: m.data as T });
        };
        ws.on('message', onMsg);
        ws.send(JSON.stringify({ id, type, ...body }));
      });

    try {
      await call('lumy.updateProfile', {
        patch: {
          provider: 'claude',
          model: 'claude-sonnet-4-6',
          fastMode: true,
          fastModel: 'claude-haiku-4-5',
        },
      });
      const { data: openData } = await call<{ session: { id: string } }>('lumy.session');
      const sid = openData.session.id;

      const sendAndWait = async (text: string) => {
        const before = events.filter((e) => e.type === 'event' && e.event?.sessionId === sid && e.event?.type === 'turn.completed').length;
        await call('session.send', { sessionId: sid, text });
        await waitFor(
          () =>
            events.filter((e) => e.type === 'event' && e.event?.sessionId === sid && e.event?.type === 'turn.completed').length >
            before || undefined,
          5000,
          `turn.completed pour ${text}`,
        );
      };

      // 1. Message simple -> fastModel + mcpScope === 'none'
      await sendAndWait('Salut !');
      expect(calls).toContainEqual({ kind: 'setModel', value: 'claude-haiku-4-5' });
      expect(adapterOptsList.at(-1)?.mcpScope).toBe('none');

      // 2. Action PC -> mcpScope === 'lumy_only'
      calls.length = 0;
      await sendAndWait('Monte le son');
      expect(adapterOptsList.at(-1)?.mcpScope).toBe('lumy_only');

      // 3. Message complexe -> modèle principal + setFast(false) + mcpScope === 'all'
      calls.length = 0;
      await sendAndWait('Analyse le code dans src/app.ts');
      expect(calls).toContainEqual({ kind: 'setModel', value: 'claude-sonnet-4-6' });
      expect(calls).toContainEqual({ kind: 'setFast', value: false });
      expect(adapterOptsList.at(-1)?.mcpScope).toBe('all');
    } finally {
      ws.close();
      await core.close();
    }
  });
});
