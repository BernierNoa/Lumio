import { decodeServerMessage, type ServerMessage } from '@lumio/protocol';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  CLAUDE_CAPABILITIES,
  type AdapterSession,
  type AdapterSink,
  type AdapterStartOptions,
  type AgentAdapter,
} from '../src/adapter';
import {
  KanbanService,
  type ExecToolResult,
  type VerifyCommandResult,
} from '../src/kanban';
import { silentLogger } from '../src/logger';
import { ProjectService } from '../src/project-service';
import type { PushEvent } from '../src/push';
import { startCore, type CoreHandle } from '../src/server';
import { SessionManager } from '../src/session-manager';
import { SettingsService } from '../src/settings';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { waitFor } from './helpers';

const runGit = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });

function createGitProject(dir: string) {
  mkdirSync(dir, { recursive: true });
  runGit(dir, 'init', '-q', '-b', 'main');
  runGit(dir, 'config', 'core.autocrlf', 'false');
  runGit(dir, 'config', 'commit.gpgsign', 'false');
  runGit(dir, 'config', 'user.name', 'Tester');
  runGit(dir, 'config', 'user.email', 'tester@example.com');
  writeFileSync(path.join(dir, 'README.md'), '# Projet Test\n');
  runGit(dir, 'add', '.');
  runGit(dir, 'commit', '-q', '-m', 'init');
}

interface ControlledRun {
  cwd: string;
  options: AdapterStartOptions;
  prompts: string[];
  sink: AdapterSink;
  interrupted: boolean;
  closed: boolean;
  complete(text?: string, reason?: 'completed' | 'interrupted' | 'error'): void;
}

/** Adaptateur déterministe permettant de contrôler précisément chaque tour d'agent dans les tests. */
function makeControlledAdapter(opts: {
  autoComplete?: (run: ControlledRun, prompt: string) => void;
} = {}): { adapter: AgentAdapter; runs: ControlledRun[] } {
  const runs: ControlledRun[] = [];
  const adapter: AgentAdapter = {
    engine: 'fake',
    capabilities: CLAUDE_CAPABILITIES,
    start(options: AdapterStartOptions, sink: AdapterSink): AdapterSession {
      const run: ControlledRun = {
        cwd: options.cwd,
        options,
        prompts: [],
        sink,
        interrupted: false,
        closed: false,
        complete(text = 'Fait.', reason = 'completed') {
          sink.emit({ type: 'message.completed', messageId: `m-${run.prompts.length}`, text });
          sink.emit({ type: 'turn.completed', reason, durationMs: 10 });
        },
      };
      runs.push(run);
      return {
        send(prompt: string) {
          run.prompts.push(prompt);
          if (opts.autoComplete) {
            queueMicrotask(() => opts.autoComplete!(run, prompt));
          }
        },
        async interrupt() {
          run.interrupted = true;
          sink.emit({ type: 'turn.completed', reason: 'interrupted', durationMs: 5 });
        },
        async setMode() {},
        async setModel() {},
        respondPermission() {},
        async close() {
          run.closed = true;
        },
      };
    },
  };
  return { adapter, runs };
}

let base: string;
let repoDir: string;
let worktreesDir: string;
let storage: Storage | undefined;
let core: CoreHandle | undefined;
const sockets: WebSocket[] = [];

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'lumio-kanban-'));
  repoDir = path.join(base, 'repo');
  worktreesDir = path.join(base, 'worktrees');
  createGitProject(repoDir);
});

afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.terminate();
  await core?.close();
  core = undefined;
  storage?.close();
  storage = undefined;
  rmSync(base, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
});

describe('KanbanService — CRUD, file autonome, vérification & fusion', () => {
  it('gère le CRUD complet, le réordonnancement entre colonnes et la suppression en cascade', async () => {
    storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const { adapter } = makeControlledAdapter();
    const manager = new SessionManager(repo, { fake: adapter }, silentLogger);
    const settings = new SettingsService(repo);
    const projects = new ProjectService(repo, manager, settings);
    const project = projects.add(repoDir, 'Demo');

    const kanban = new KanbanService(repo, manager, {
      worktreesDir,
      engineFor: () => 'fake',
      settings,
      projects,
    });

    const t1 = kanban.create({ projectId: project.id, title: 'Tâche 1', priority: 'low' });
    const t2 = kanban.create({ projectId: project.id, title: 'Tâche 2', priority: 'high' });
    const t3 = kanban.create({
      projectId: project.id,
      title: 'Tâche 3',
      description: 'Prompt détaillé',
      priority: 'medium',
    });

    expect(kanban.list(project.id).tasks.map((t) => [t.title, t.position])).toEqual([
      ['Tâche 1', 0],
      ['Tâche 2', 1],
      ['Tâche 3', 2],
    ]);

    const updated = kanban.update(t1.id, { title: 'Tâche 1 bis', priority: 'high' });
    expect(updated.title).toBe('Tâche 1 bis');
    expect(updated.priority).toBe('high');

    // Déplacement dans une autre colonne et réordonnancement
    kanban.move(t3.id, 'review', 0);
    kanban.move(t2.id, 'todo', 0);
    const afterMove = kanban.list(project.id).tasks;
    expect(afterMove.filter((t) => t.column === 'todo').map((t) => [t.id, t.position])).toEqual([
      [t2.id, 0],
      [t1.id, 1],
    ]);
    expect(afterMove.filter((t) => t.column === 'review').map((t) => [t.id, t.position])).toEqual([
      [t3.id, 0],
    ]);

    await kanban.remove(t1.id);
    expect(kanban.list(project.id).tasks).toHaveLength(2);

    // Suppression du projet → cascade sur kanban_tasks
    await projects.remove(project.id);
    expect(repo.listKanbanTasks(project.id)).toEqual([]);
    kanban.dispose();
  });

  it('file concurrente (max_concurrent_tasks) : dépile par priorité puis position et lance la suivante à la fin', async () => {
    storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const { adapter, runs } = makeControlledAdapter();
    const ref: { kanban?: KanbanService } = {};
    const notifications: PushEvent[] = [];

    const manager = new SessionManager(repo, { fake: adapter }, silentLogger, {
      onTurnCompleted: (s, r) => {
        ref.kanban?.handleTurnCompleted(s, r);
      },
    });
    const settings = new SettingsService(repo);
    const projects = new ProjectService(repo, manager, settings);
    const project = projects.add(repoDir, 'QueueProj');

    const kanban = new KanbanService(repo, manager, {
      worktreesDir,
      engineFor: () => 'fake',
      settings,
      projects,
      notify: (ev) => notifications.push(ev),
    });
    ref.kanban = kanban;

    const tLow = kanban.create({ projectId: project.id, title: 'Basse', priority: 'low' });
    const tMed = kanban.create({ projectId: project.id, title: 'Moyenne', priority: 'medium' });
    const tHigh = kanban.create({
      projectId: project.id,
      title: 'Haute',
      description: 'Urgent',
      priority: 'high',
    });

    // Active la file autonome avec concurrence = 2
    kanban.setQueue(project.id, { queueActive: true, maxConcurrentTasks: 2 });

    // Attends que 2 cartes démarrent : Haute puis Moyenne (selon priorité)
    await waitFor(() => runs.length === 2, 15_000, '2 tâches démarrées');

    const activeTasks = kanban.list(project.id).tasks.filter((t) => t.column === 'in_progress');
    expect(activeTasks.map((t) => t.id).sort()).toEqual([tHigh.id, tMed.id].sort());
    expect(kanban.getTask(tLow.id).column).toBe('todo');

    // Vérifie le worktree isolé (`lumio/task-...`) et mode `auto`
    const highTask = kanban.getTask(tHigh.id);
    expect(highTask.worktreeBranch).toMatch(/^lumio\/task-/);
    expect(highTask.sessionId).toBeTruthy();
    const highSession = repo.getSession(highTask.sessionId!)!;
    expect(highSession.permissionMode).toBe('auto');
    expect(existsSync(highSession.cwd)).toBe(true);
    expect(runs[0]!.prompts[0]).toContain('Haute');
    expect(runs[0]!.prompts[0]).toContain('Urgent');

    // Quand la première carte termine, elle passe en review + notification Push, et la 3e (Basse) démarre automatiquement
    runs[0]!.complete('Done high');
    await waitFor(
      () => kanban.getTask(tHigh.id).column === 'review' && runs.length === 3,
      15_000,
      'passage en review + dépilage tâche 3',
    );

    expect(kanban.getTask(tLow.id).column).toBe('in_progress');
    expect(notifications.some((n) => n.title === 'Prêt à relire : Haute')).toBe(true);
    kanban.dispose();
  });

  it('boucle de vérification : auto-fix en cas d’échec puis passage en review quand les tests passent', async () => {
    storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const { adapter, runs } = makeControlledAdapter();
    const ref: { kanban?: KanbanService } = {};
    const notifications: PushEvent[] = [];

    const manager = new SessionManager(repo, { fake: adapter }, silentLogger, {
      onTurnCompleted: (s, r) => {
        ref.kanban?.handleTurnCompleted(s, r);
      },
    });
    const settings = new SettingsService(repo);
    const projects = new ProjectService(repo, manager, settings);
    const project = projects.add(repoDir, 'VerifyProj');

    let verifyCalls = 0;
    const kanban = new KanbanService(repo, manager, {
      worktreesDir,
      engineFor: () => 'fake',
      settings,
      projects,
      notify: (ev) => notifications.push(ev),
      runVerify: async (): Promise<VerifyCommandResult> => {
        verifyCalls++;
        if (verifyCalls === 1) {
          return { ok: false, exitCode: 1, output: 'FAIL src/foo.test.ts: expected 2 to be 3' };
        }
        return { ok: true, exitCode: 0, output: 'All 12 tests passed' };
      },
    });
    ref.kanban = kanban;

    kanban.setQueue(project.id, { verifyCommand: 'pnpm test' });
    const task = kanban.create({
      projectId: project.id,
      title: 'Corriger calcul',
      maxRetries: 2,
    });

    await kanban.startTask(task.id);
    expect(runs).toHaveLength(1);

    // Fin du 1er tour → verify échoue → retry_count passe à 1 et renvoie les erreurs à l'agent
    runs[0]!.complete('Premier essai');
    await waitFor(() => runs[0]!.prompts.length === 2, 3000, 'auto-fix prompt renvoyé');

    const afterFail = kanban.getTask(task.id);
    expect(afterFail.column).toBe('in_progress');
    expect(afterFail.verifyStatus).toBe('failed');
    expect(afterFail.retryCount).toBe(1);
    expect(afterFail.verifyOutput).toContain('expected 2 to be 3');
    expect(runs[0]!.prompts[1]).toContain('expected 2 to be 3');
    expect(notifications).toHaveLength(0);

    // Fin du 2e tour → verify réussit → passage en review + push
    runs[0]!.complete('Corrigé');
    await waitFor(() => kanban.getTask(task.id).column === 'review', 3000, 'passage en review');

    const afterPass = kanban.getTask(task.id);
    expect(afterPass.verifyStatus).toBe('passed');
    expect(afterPass.verifyOutput).toContain('All 12 tests passed');
    expect(notifications).toHaveLength(1);
    expect(notifications[0]!.title).toBe('Prêt à relire : Corriger calcul');
    kanban.dispose();
  });

  it('boucle de vérification : passe en review avec statut failed une fois max_retries atteint', async () => {
    storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const { adapter, runs } = makeControlledAdapter();
    const ref: { kanban?: KanbanService } = {};
    const notifications: PushEvent[] = [];

    const manager = new SessionManager(repo, { fake: adapter }, silentLogger, {
      onTurnCompleted: (s, r) => {
        ref.kanban?.handleTurnCompleted(s, r);
      },
    });
    const settings = new SettingsService(repo);
    const projects = new ProjectService(repo, manager, settings);
    const project = projects.add(repoDir, 'FailProj');

    const kanban = new KanbanService(repo, manager, {
      worktreesDir,
      engineFor: () => 'fake',
      settings,
      projects,
      notify: (ev) => notifications.push(ev),
      runVerify: async () => ({ ok: false, exitCode: 1, output: 'TypeError: boom' }),
    });
    ref.kanban = kanban;

    kanban.setQueue(project.id, { verifyCommand: 'pnpm typecheck' });
    const task = kanban.create({ projectId: project.id, title: 'Tâche dure', maxRetries: 1 });

    await kanban.startTask(task.id);
    runs[0]!.complete('Essai 1');
    await waitFor(() => runs[0]!.prompts.length === 2, 3000, 'retry 1');
    expect(kanban.getTask(task.id).retryCount).toBe(1);

    runs[0]!.complete('Essai 2');
    await waitFor(() => kanban.getTask(task.id).column === 'review', 3000, 'review après max retries');

    const finalTask = kanban.getTask(task.id);
    expect(finalTask.verifyStatus).toBe('failed');
    expect(finalTask.retryCount).toBe(1);
    expect(notifications[0]?.title).toBe('Prêt à relire : Tâche dure');
    kanban.dispose();
  });

  it('fusionne la branche du worktree sur main, nettoie le worktree et passe la carte en done', async () => {
    storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const { adapter, runs } = makeControlledAdapter();
    const ref: { kanban?: KanbanService } = {};

    const manager = new SessionManager(repo, { fake: adapter }, silentLogger, {
      onTurnCompleted: (s, r) => {
        ref.kanban?.handleTurnCompleted(s, r);
      },
    });
    const settings = new SettingsService(repo);
    const projects = new ProjectService(repo, manager, settings);
    const project = projects.add(repoDir, 'MergeProj');

    const kanban = new KanbanService(repo, manager, {
      worktreesDir,
      engineFor: () => 'fake',
      settings,
      projects,
    });
    ref.kanban = kanban;

    const task = kanban.create({ projectId: project.id, title: 'Ajouter feature.txt' });
    const started = await kanban.startTask(task.id);
    const wtPath = started.session.cwd;
    const branch = started.task.worktreeBranch!;

    // Simule le travail de l'agent dans le worktree
    writeFileSync(path.join(wtPath, 'feature.txt'), 'hello kanban\n');
    runs[0]!.complete('Feature ajoutée');
    await waitFor(() => kanban.getTask(task.id).column === 'review', 3000, 'review');

    // Fusion vers main
    const merged = await kanban.mergeTask(task.id);
    expect(merged.targetBranch).toBe('main');
    expect(merged.commits).toBeGreaterThanOrEqual(1);
    expect(merged.task.column).toBe('done');
    expect(readFileSync(path.join(repoDir, 'feature.txt'), 'utf8')).toBe('hello kanban\n');
    expect(existsSync(wtPath)).toBe(false);
    expect(runGit(repoDir, 'branch')).not.toContain(branch);
    kanban.dispose();
  });

  it('crée une PR via fastCommitModel + gh pr create, vérifie la CI et relance fixCi', async () => {
    storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const { adapter, runs } = makeControlledAdapter({
      autoComplete: (run, prompt) => {
        if (prompt.startsWith('[commitmsg]')) {
          run.complete('TITLE: feat: ajouter endpoint stats\n\nAjoute GET /stats et les tests.');
        }
      },
    });
    const ref: { kanban?: KanbanService } = {};

    const manager = new SessionManager(repo, { fake: adapter }, silentLogger, {
      onTurnCompleted: (s, r) => {
        ref.kanban?.handleTurnCompleted(s, r);
      },
    });
    const settings = new SettingsService(repo);
    const projects = new ProjectService(repo, manager, settings);
    const project = projects.add(repoDir, 'PrProj');

    const cliCalls: Array<{ file: string; args: string[] }> = [];
    const execTool = async (file: string, args: string[]): Promise<ExecToolResult> => {
      cliCalls.push({ file, args });
      if (file === 'git' && args[0] === 'diff') {
        return { exitCode: 0, stdout: 'diff --git a/stats.ts b/stats.ts\n+export const ok = 1;\n', stderr: '' };
      }
      if (file === 'git' && args[0] === 'push') {
        return { exitCode: 0, stdout: 'pushed', stderr: '' };
      }
      if (file === 'gh' && args[0] === 'pr' && args[1] === 'create') {
        return { exitCode: 0, stdout: 'https://github.com/acme/demo/pull/99\n', stderr: '' };
      }
      if (file === 'gh' && args[0] === 'pr' && args[1] === 'checks') {
        return {
          exitCode: 1,
          stdout: JSON.stringify([
            {
              name: 'test',
              state: 'FAILURE',
              bucket: 'fail',
              link: 'https://github.com/acme/demo/actions/runs/123456/job/1',
            },
          ]),
          stderr: '',
        };
      }
      if (file === 'gh' && args[0] === 'run' && args[1] === 'view') {
        return { exitCode: 0, stdout: 'AssertionError: expected true to be false', stderr: '' };
      }
      return { exitCode: 0, stdout: '', stderr: '' };
    };

    const kanban = new KanbanService(repo, manager, {
      worktreesDir,
      engineFor: () => 'fake',
      adapterFor: () => adapter,
      settings,
      projects,
      execTool,
    });
    ref.kanban = kanban;

    const task = kanban.create({
      projectId: project.id,
      title: 'Endpoint stats',
      externalRef: '#42',
    });
    const started = await kanban.startTask(task.id);
    writeFileSync(path.join(started.session.cwd, 'stats.ts'), 'export const ok = 1;\n');
    runs[0]!.complete('Fait');
    await waitFor(() => kanban.getTask(task.id).column === 'review', 3000, 'review');

    const pr = await kanban.createPr(task.id);
    expect(pr.prUrl).toBe('https://github.com/acme/demo/pull/99');
    expect(pr.title).toBe('feat: ajouter endpoint stats');
    expect(kanban.getTask(task.id).prUrl).toBe('https://github.com/acme/demo/pull/99');
    const prCall = cliCalls.find((c) => c.file === 'gh' && c.args[0] === 'pr' && c.args[1] === 'create');
    expect(prCall?.args).toContain('feat: ajouter endpoint stats');
    const bodyIdx = prCall!.args.indexOf('--body');
    expect(prCall!.args[bodyIdx + 1]).toContain('Closes #42');

    // Lecture CI
    const ci = await kanban.checkCi(task.id);
    expect(ci.status).toBe('failed');
    expect(ci.checks).toHaveLength(1);

    // Fix CI : aspire `gh run view 123456 --log-failed` dans la session et repasse en in_progress
    const fixed = await kanban.fixCi(task.id);
    expect(fixed.task.column).toBe('in_progress');
    expect(runs[0]!.prompts.at(-1)).toContain('AssertionError: expected true to be false');
    kanban.dispose();
  });
});

describe('Kanban — commandes WS, diffusion temps réel & webhook GitHub Issue', () => {
  const TOKEN = 'kanban-test-token-0123456789';

  async function connectClient(c: CoreHandle) {
    const ws = new WebSocket(`${c.url}/?token=${TOKEN}`);
    sockets.push(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    const messages: ServerMessage[] = [];
    ws.on('message', (d) => messages.push(decodeServerMessage(d.toString())));
    let n = 0;
    return {
      ws,
      messages,
      request: async (type: string, params: Record<string, unknown> = {}) => {
        const id = `k${++n}`;
        ws.send(JSON.stringify({ id, type, ...params }));
        return waitFor(
          () => messages.find((m) => (m.type === 'reply' || m.type === 'error') && m.id === id),
          5000,
          `reply ${type}`,
        );
      },
    };
  }

  it('exécute les commandes WS kanban.*, diffuse kanban.updated et reçoit le webhook GitHub Issue', async () => {
    const { adapter, runs } = makeControlledAdapter();
    core = await startCore({
      token: TOKEN,
      dataDir: ':memory:',
      logger: silentLogger,
      disableAgentScheduler: true,
      adapters: { fake: adapter },
      kanbanRunVerify: async () => ({ ok: true, exitCode: 0, output: 'OK' }),
    });

    const c1 = await connectClient(core);
    const c2 = await connectClient(core);

    const addProj = await c1.request('project.add', { path: repoDir, name: 'WsKanban' });
    expect(addProj.type).toBe('reply');
    const projectId = (addProj as Extract<ServerMessage, { type: 'reply'; command: 'project.add' }>)
      .data.project.id;

    // Création via WS → diffusion kanban.updated vers c2
    const createReply = await c1.request('kanban.create', {
      projectId,
      title: 'Carte WS',
      description: 'Test via WebSocket',
      priority: 'high',
    });
    expect(createReply.type).toBe('reply');
    const taskId = (createReply as Extract<ServerMessage, { type: 'reply'; command: 'kanban.create' }>)
      .data.task.id;

    await waitFor(
      () =>
        c2.messages.some(
          (m) =>
            m.type === 'kanban.updated' &&
            m.projectId === projectId &&
            m.tasks.some((t) => t.id === taskId),
        ),
      3000,
      'kanban.updated sur client 2',
    );

    // Démarrage & interruption via WS
    const startReply = await c1.request('kanban.startTask', { taskId });
    expect(startReply.type).toBe('reply');
    expect(runs).toHaveLength(1);

    const stopReply = await c1.request('kanban.stopTask', { taskId });
    expect(stopReply.type).toBe('reply');
    expect(
      (stopReply as Extract<ServerMessage, { type: 'reply'; command: 'kanban.stopTask' }>).data
        .task.column,
    ).toBe('todo');

    // Configuration file + génération secret webhook GitHub Issue
    const cfgReply = await c1.request('kanban.setQueue', {
      projectId,
      verifyCommand: 'pnpm test',
      maxConcurrentTasks: 3,
      rotateWebhookSecret: true,
    });
    expect(cfgReply.type).toBe('reply');
    const cfgData = (cfgReply as Extract<ServerMessage, { type: 'reply'; command: 'kanban.setQueue' }>)
      .data;
    expect(cfgData.queue.verifyCommand).toBe('pnpm test');
    expect(cfgData.queue.maxConcurrentTasks).toBe(3);
    expect(cfgData.queue.webhookConfigured).toBe(true);
    expect(cfgData.webhookSecret).toBeTruthy();

    const webhookUrl = `http://${core.host}:${core.port}/api/webhooks/kanban/${projectId}`;

    // Mauvais secret → 401
    const badRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-lumio-secret': 'wrong-secret' },
      body: JSON.stringify({}),
    });
    expect(badRes.status).toBe(401);

    // Issue sans label lumio → ignorée (200)
    const ignoredRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-lumio-secret': cfgData.webhookSecret!,
        'x-github-event': 'issues',
      },
      body: JSON.stringify({
        action: 'labeled',
        label: { name: 'bug' },
        issue: { number: 7, title: 'Autre issue', body: 'desc', labels: [{ name: 'bug' }] },
      }),
    });
    expect(ignoredRes.status).toBe(200);
    expect(await ignoredRes.json()).toMatchObject({ ignored: true });

    // Issue avec label lumio → 201 + carte todo créée avec source github_issue et externalRef #42
    const okRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-lumio-secret': cfgData.webhookSecret!,
        'x-github-event': 'issues',
      },
      body: JSON.stringify({
        action: 'labeled',
        label: { name: 'lumio' },
        issue: {
          number: 42,
          title: 'Corriger crash login',
          body: 'Stacktrace ici',
          html_url: 'https://github.com/acme/demo/issues/42',
          labels: [{ name: 'lumio' }, { name: 'high' }],
        },
      }),
    });
    expect(okRes.status).toBe(201);
    const body = (await okRes.json()) as { created: boolean; task: { externalRef: string; source: string; priority: string } };
    expect(body.created).toBe(true);
    expect(body.task.externalRef).toBe('#42');
    expect(body.task.source).toBe('github_issue');
    expect(body.task.priority).toBe('high');

    // Re-livraison dédupliquée → 200 duplicate
    const dupRes = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-lumio-secret': cfgData.webhookSecret!,
        'x-github-event': 'issues',
      },
      body: JSON.stringify({
        action: 'labeled',
        label: { name: 'lumio' },
        issue: {
          number: 42,
          title: 'Corriger crash login',
          body: 'Stacktrace ici',
          labels: [{ name: 'lumio' }],
        },
      }),
    });
    expect(dupRes.status).toBe(200);
    expect(await dupRes.json()).toMatchObject({ duplicate: true });

    // kanban.list renvoie les 2 cartes
    const listReply = await c1.request('kanban.list', { projectId });
    expect(listReply.type).toBe('reply');
    const listed = (listReply as Extract<ServerMessage, { type: 'reply'; command: 'kanban.list' }>)
      .data;
    expect(listed.tasks).toHaveLength(2);
    expect(listed.tasks.some((t) => t.externalRef === '#42')).toBe(true);
  });
});
