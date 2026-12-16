import {
  DEFAULT_ORCHESTRATOR_CONFIG,
  decodeServerMessage,
  encodeClientMessage,
  type AdapterCapabilities,
  type Engine,
  type OrchestratorSessionState,
  type ServerMessage,
} from '@lumio/protocol';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  CLAUDE_CAPABILITIES,
  type AdapterSession,
  type AdapterSink,
  type AdapterStartOptions,
  type AgentAdapter,
} from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { OrchestratorService } from '../src/orchestrator';
import { createOrchestratorMcpServer, ORCHESTRATOR_MCP_PATH } from '../src/orchestrator-mcp';
import { startCore, type CoreHandle } from '../src/server';
import { SettingsService } from '../src/settings';
import { openStorage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture } from './helpers';

const TOKEN = 'orchestrator-test-token-123456';

interface RecordedStart {
  engine: Engine;
  options: AdapterStartOptions;
  prompts: string[];
}

/** Adaptateur programmable pour tester le parallélisme, les coûts, les permissions, les erreurs et l'annulation. */
function makeControlledAdapter(
  engine: Engine,
  behavior: (ctx: {
    start: AdapterStartOptions;
    prompt: string;
    sink: AdapterSink;
    sendCount: number;
  }) => Promise<void> | void,
  recorded: RecordedStart[],
): AgentAdapter {
  const capabilities: AdapterCapabilities = { ...CLAUDE_CAPABILITIES };
  return {
    engine,
    capabilities,
    start(options: AdapterStartOptions, sink: AdapterSink): AdapterSession {
      const rec: RecordedStart = { engine, options, prompts: [] };
      recorded.push(rec);
      let interrupted = false;
      let count = 0;
      return {
        send(text: string) {
          rec.prompts.push(text);
          count++;
          void Promise.resolve(behavior({ start: options, prompt: text, sink, sendCount: count }))
            .catch((err) => {
              if (!interrupted) sink.crash(err);
            });
        },
        async interrupt() {
          interrupted = true;
          sink.emit({ type: 'turn.completed', reason: 'interrupted', durationMs: 5 });
        },
        async setMode() {},
        async setModel() {},
        respondPermission() {},
        async close() {},
      };
    },
  };
}

function connectWs(url: string) {
  const ws = new WebSocket(`${url}/?token=${TOKEN}`);
  const inbox: ServerMessage[] = [];
  const waiters = new Map<string, { resolve: (m: ServerMessage) => void }>();

  ws.on('message', (raw) => {
    const msg = decodeServerMessage(raw.toString());
    inbox.push(msg);
    if ((msg.type === 'reply' || msg.type === 'error') && msg.id) {
      const w = waiters.get(msg.id);
      if (w) {
        waiters.delete(msg.id);
        w.resolve(msg);
      }
    }
  });

  const ready = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

  let seq = 0;
  async function rpc(cmd: Record<string, unknown>): Promise<ServerMessage> {
    await ready;
    const id = `c${++seq}`;
    const p = new Promise<ServerMessage>((resolve) => waiters.set(id, { resolve }));
    ws.send(encodeClientMessage({ ...cmd, id } as never));
    return p;
  }

  return { ws, inbox, rpc, close: () => ws.close() };
}

describe('OrchestratorService', () => {
  const tempDirs: string[] = [];
  const cores: CoreHandle[] = [];

  afterEach(async () => {
    while (cores.length) await cores.pop()!.close();
    while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
  });

  function mkTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-orch-'));
    tempDirs.push(dir);
    return dir;
  }

  it('planifie des tâches, lance des sous-agents en parallèle borné et agrège coûts & comptes rendus', async () => {
    const storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const settings = new SettingsService(repo);
    settings.update({
      orchestrator: {
        ...DEFAULT_ORCHESTRATOR_CONFIG,
        maxParallel: 2,
        workerPermissionMode: 'auto',
      },
    });

    const projectDir = mkTempDir();
    const now = Date.now();
    repo.insertSession({
      id: 'sess-1',
      kind: 'code',
      projectId: null,
      chatProjectId: null,
      title: 'Session Orchestrateur',
      provider: 'claude',
      engine: 'claude',
      model: 'claude-opus-5-5',
      effort: null,
      orchestratorEnabled: true,
      permissionMode: 'default',
      cwd: projectDir,
      branch: null,
      engineSessionId: null,
      preview: null,
      archivedAt: null,
      status: 'idle',
      createdAt: now,
      updatedAt: now,
    });

    const recorded: RecordedStart[] = [];
    let currentRunning = 0;
    let peakRunning = 0;

    const adapter = makeControlledAdapter(
      'fake',
      async ({ start, prompt, sink }) => {
        currentRunning++;
        peakRunning = Math.max(peakRunning, currentRunning);
        sink.emit({
          type: 'tool.call',
          id: `tc-${Math.random().toString(36).slice(2, 6)}`,
          name: 'Edit',
          input: { file_path: join(projectDir, 'src/example.ts'), old_string: 'a', new_string: 'b' },
        });
        await new Promise((r) => setTimeout(r, 30));
        sink.emit({
          type: 'message.completed',
          messageId: `m-${Math.random().toString(36).slice(2, 6)}`,
          text: `Fait avec ${start.model} pour: ${prompt.split('\n')[0]}`,
        });
        sink.emit({
          type: 'turn.completed',
          reason: 'completed',
          durationMs: 30,
          usage: { inputTokens: 200, outputTokens: 80 },
          costUsd: 0.0012,
        });
        currentRunning--;
      },
      recorded,
    );

    const orch = new OrchestratorService(repo, {
      engineFor: () => 'fake',
      adapterFor: () => adapter,
      settings,
    });

    const broadcasts: OrchestratorSessionState[] = [];
    orch.subscribe((s) => broadcasts.push(s));

    // Contexte système injecté uniquement si orchestratorEnabled === true
    const session = repo.getSession('sess-1')!;
    const ctx = orch.contextOf(session);
    expect(ctx).toContain('<lumio_orchestrator>');
    expect(ctx).toContain('haiku');
    expect(ctx).toContain('Parallélisme maximal configuré : 2');
    expect(orch.contextOf({ ...session, orchestratorEnabled: false })).toBeUndefined();

    // Planification
    const planned = orch.planTasks('sess-1', [
      { id: 't1', title: 'Créer le schéma', workerId: 'haiku' },
      { id: 't2', title: 'Écrire les tests', workerId: 'gpt-mini' },
      { id: 't3', title: 'Audit sécurité', workerId: 'gemini-flash' },
    ]);
    expect(planned.tasks).toHaveLength(3);

    // Lancement de 3 tâches avec maxParallel = 2
    const res = await orch.runSubagents('sess-1', [
      { taskId: 't1', title: 'Créer le schéma', prompt: 'Ajoute le schéma Zod', workerId: 'haiku' },
      { taskId: 't2', title: 'Écrire les tests', prompt: 'Écris les tests unitaires', workerId: 'gpt-mini' },
      {
        taskId: 't3',
        title: 'Audit sécurité',
        prompt: 'Vérifie les entrées',
        workerId: 'gemini-flash',
        readOnly: true,
      },
    ]);

    expect(res.runs).toHaveLength(3);
    expect(peakRunning).toBe(2); // parallélisme borné respecté !
    expect(res.runs.every((r) => r.status === 'completed')).toBe(true);
    expect(res.runs[0]!.model).toBe('claude-haiku-5-5');
    expect(res.runs[1]!.model).toBe('gpt-5.4-mini');
    expect(res.runs[2]!.readOnly).toBe(true);
    expect(recorded[2]!.options.permissionMode).toBe('plan'); // readOnly -> mode plan
    expect(recorded[0]!.options.permissionMode).toBe('auto');
    expect(res.runs[0]!.filesTouched).toContain(join(projectDir, 'src/example.ts'));
    expect(res.reportText).toContain('Comptes rendus des sous-agents (3)');
    expect(res.reportText).toContain('Créer le schéma');
    expect(broadcasts.length).toBeGreaterThan(0);

    // Les tâches passent en revue puis l'orchestrateur les valide
    const stateAfter = orch.getState('sess-1');
    expect(stateAfter.tasks.every((t) => t.status === 'review')).toBe(true);

    const updated = orch.updateTask('sess-1', 't1', {
      status: 'completed',
      note: 'Schéma vérifié et propre',
    });
    expect(updated.status).toBe('completed');
    expect(updated.note).toBe('Schéma vérifié et propre');

    // Persistance SQLite vérifiée en recréant un service neuf
    const orch2 = new OrchestratorService(repo, {
      engineFor: () => 'fake',
      adapterFor: () => adapter,
      settings,
    });
    const reloaded = orch2.getState('sess-1');
    expect(reloaded.tasks).toHaveLength(3);
    expect(reloaded.runs).toHaveLength(3);
    expect(reloaded.tasks[0]!.status).toBe('completed');

    // Détail d'un run
    const detail = orch2.getRunDetail('sess-1', res.runs[0]!.id);
    expect(detail.report).toContain('claude-haiku-5-5');

    await orch.dispose();
    await orch2.dispose();
    storage.close();
  });

  it('isole les pannes d’un sous-agent sans bloquer les autres et gère l’arrêt manuel (stopRun)', async () => {
    const storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const settings = new SettingsService(repo);
    const projectDir = mkTempDir();
    const now = Date.now();
    repo.insertSession({
      id: 'sess-err',
      kind: 'code',
      projectId: null,
      chatProjectId: null,
      title: 'Session Erreurs',
      provider: 'claude',
      engine: 'claude',
      model: 'claude-sonnet-5-5',
      effort: null,
      orchestratorEnabled: true,
      permissionMode: 'default',
      cwd: projectDir,
      branch: null,
      engineSessionId: null,
      preview: null,
      archivedAt: null,
      status: 'idle',
      createdAt: now,
      updatedAt: now,
    });

    const recorded: RecordedStart[] = [];
    const adapter = makeControlledAdapter(
      'fake',
      async ({ prompt, sink }) => {
        if (prompt.includes('CRASH')) {
          throw new Error('Panique simulée');
        }
        if (prompt.includes('SLOW')) {
          await new Promise((r) => setTimeout(r, 5000));
          return;
        }
        sink.emit({ type: 'message.completed', messageId: 'ok-1', text: 'Tout est bon' });
        sink.emit({ type: 'turn.completed', reason: 'completed', durationMs: 5 });
      },
      recorded,
    );

    const orch = new OrchestratorService(repo, {
      engineFor: () => 'fake',
      adapterFor: () => adapter,
      settings,
    });

    // 1 qui crashe + 1 qui réussit en parallèle
    const batch = await orch.runSubagents('sess-err', [
      { taskId: 'ok', title: 'Tâche OK', prompt: 'Fais OK', workerId: 'haiku' },
      { taskId: 'ko', title: 'Tâche KO', prompt: 'CRASH maintenant', workerId: 'sonnet' },
    ]);
    expect(batch.runs.find((r) => r.taskId === 'ok')?.status).toBe('completed');
    expect(batch.runs.find((r) => r.taskId === 'ko')?.status).toBe('failed');
    expect(batch.runs.find((r) => r.taskId === 'ko')?.error).toContain('Panique simulée');

    // Arrêt manuel d'un sous-agent lent
    const slowPromise = orch.runSubagents('sess-err', [
      { taskId: 'slow', title: 'Tâche lente', prompt: 'SLOW job', workerId: 'haiku' },
    ]);
    await new Promise((r) => setTimeout(r, 25));
    const runningRun = orch.getState('sess-err').runs.find((r) => r.taskId === 'slow');
    expect(runningRun?.status).toBe('running');
    const afterStop = await orch.stopRun('sess-err', runningRun!.id);
    expect(afterStop.runs.find((r) => r.id === runningRun!.id)?.status).toBe('cancelled');
    const slowResult = await slowPromise;
    expect(slowResult.runs[0]!.status).toBe('cancelled');

    // Clear vide le tableau
    const cleared = orch.clear('sess-err');
    expect(cleared.tasks).toEqual([]);
    expect(cleared.runs).toEqual([]);

    await orch.dispose();
    storage.close();
  });

  it('filtre Ollama en serverMode et expose les outils MCP lumio_orchestrator via serveur complet', async () => {
    const projectDir = mkTempDir();
    const core = await startCore({
      token: TOKEN,
      dataDir: ':memory:',
      serverMode: true,
      disableAgentScheduler: true,
      adapters: {
        fake: new FakeAdapter({ fixture: fixture('fake-chat-basic.jsonl') }),
      },
    });
    cores.push(core);

    const ws = connectWs(core.url);
    try {
      // Ajouter un worker Ollama dans les réglages en serverMode
      const sReply = await ws.rpc({
        type: 'settings.update',
        patch: {
          orchestrator: {
            workers: [
              ...DEFAULT_ORCHESTRATOR_CONFIG.workers,
              {
                id: 'local-qwen',
                label: 'Qwen Local',
                provider: 'ollama',
                model: 'qwen2.5-coder:7b',
                effort: null,
                role: 'Local',
                costTier: 'free',
                enabled: true,
              },
            ],
            maxParallel: 3,
            workerPermissionMode: 'auto',
          },
        },
      });
      expect(sReply.type).toBe('reply');

      // Créer une session Code avec orchestratorEnabled
      const createReply = await ws.rpc({
        type: 'session.create',
        kind: 'code',
        engine: 'fake',
        cwd: projectDir,
        permissionMode: 'default',
        orchestratorEnabled: false,
      });
      expect(createReply.type).toBe('reply');
      const sessionId =
        createReply.type === 'reply' && createReply.command === 'session.create'
          ? createReply.data.session.id
          : '';
      expect(sessionId).toBeTruthy();

      // Activer le mode Orchestrateur via session.setTools
      const toggleReply = await ws.rpc({
        type: 'session.setTools',
        sessionId,
        orchestratorEnabled: true,
      });
      expect(toggleReply.type).toBe('reply');
      if (toggleReply.type === 'reply' && toggleReply.command === 'session.setTools') {
        expect(toggleReply.data.session.orchestratorEnabled).toBe(true);
      }

      // Lire l'état orchestrateur via WS
      const stateReply = await ws.rpc({ type: 'orchestrator.state', sessionId });
      expect(stateReply.type).toBe('reply');
      if (stateReply.type === 'reply' && stateReply.command === 'orchestrator.state') {
        expect(stateReply.data.state).toEqual({ sessionId, tasks: [], runs: [] });
      }

      // L'endpoint MCP /mcp/orchestrator rejette les requêtes non authentifiées (401)
      const httpBase = core.url.replace(/^ws/, 'http');
      const unauth = await fetch(`${httpBase}${ORCHESTRATOR_MCP_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(unauth.status).toBe(401);

      // Et createOrchestratorMcpServer s'instancie sans erreur
      const storage = openStorage(':memory:');
      const repo = new Repo(storage.db);
      const settings = new SettingsService(repo);
      const localOrch = new OrchestratorService(repo, {
        engineFor: () => 'fake',
        adapterFor: () => new FakeAdapter({ fixture: fixture('fake-chat-basic.jsonl') }),
        settings,
        serverMode: true,
      });
      // En serverMode, même si on ajoute Ollama, activeWorkers() l'exclut
      settings.update({
        orchestrator: {
          workers: [
            {
              id: 'local-qwen',
              label: 'Qwen Local',
              provider: 'ollama',
              model: 'qwen2.5-coder:7b',
              effort: null,
              role: 'Local',
              costTier: 'free',
              enabled: true,
            },
            {
              id: 'haiku',
              label: 'Haiku',
              provider: 'claude',
              model: 'claude-haiku-5-5',
              effort: null,
              role: 'Rapide',
              costTier: 'low',
              enabled: true,
            },
          ],
          maxParallel: 3,
          workerPermissionMode: 'auto',
        },
      });
      expect(localOrch.activeWorkers().map((w) => w.id)).toEqual(['haiku']);
      const mcpSrv = await createOrchestratorMcpServer(localOrch, 's1');
      await mcpSrv.close();
      await localOrch.dispose();
      storage.close();
    } finally {
      ws.close();
    }
  });
});
