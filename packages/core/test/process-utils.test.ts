import { spawn } from 'node:child_process';
import { getPriority } from 'node:os';
import { describe, expect, it } from 'vitest';
import { createLimiter, killProcessTree, lowerPriority } from '../src/process-utils';
import { FakeAdapter } from '../src/adapters/fake';
import { CLAUDE_CAPABILITIES } from '../src/adapter';
import { SessionManager } from '../src/session-manager';
import { openStorage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('./fixtures/fake-chat.jsonl', import.meta.url));

describe('process-utils & optimisation cycle de vie', () => {
  it('createLimiter borne la concurrence active', async () => {
    const limit = createLimiter(2);
    let active = 0;
    let maxActive = 0;
    const task = () =>
      limit(async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 25));
        active--;
        return true;
      });
    const res = await Promise.all([task(), task(), task(), task(), task()]);
    expect(res).toEqual([true, true, true, true, true]);
    expect(maxActive).toBe(2);
  });

  it.skipIf(process.platform === 'win32')(
    'lowerPriority abaisse la priorité OS et killProcessTree termine sans orphelin',
    async () => {
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        detached: true,
        stdio: 'ignore',
      });
      lowerPriority(child.pid, 12);
      expect(getPriority(child.pid!)).toBeGreaterThanOrEqual(10);
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      killProcessTree(child, 'SIGTERM', 1_000);
      await exited;
      expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    },
  );

  it('replayEventsJson produit exactement le même JSON que replay()', () => {
    const storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    repo.insertSession({
      id: 's1',
      kind: 'chat',
      projectId: null,
      chatProjectId: null,
      title: 'Test',
      provider: 'claude',
      engine: 'fake',
      model: null,
      effort: null,
      toolsEnabled: null,
      browserEnabled: null,
      memoryEnabled: null,
      orchestratorEnabled: null,
      permissionMode: 'default',
      cwd: '/tmp',
      branch: null,
      engineSessionId: null,
      preview: null,
      archivedAt: null,
      worktreePath: null,
      worktreeBranch: null,
      worktreeBaseBranch: null,
      worktreeMergedAt: null,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1,
    });
    repo.appendEvent('s1', { type: 'message.user', text: 'bonjour "monde"' }, 10);
    repo.appendEvent('s1', { type: 'tool.result', id: 't1', output: 'ligne1\nligne2', isError: false }, 20);
    repo.appendEvent('s1', { type: 'turn.completed', reason: 'completed', durationMs: 5 }, 30);

    expect(JSON.parse(repo.replayEventsJson('s1'))).toEqual(repo.replay('s1'));
    expect(JSON.parse(repo.replayEventsJson('s1', 0))).toEqual(repo.replay('s1', 0));
    storage.close();
  });

  it('reapIdleSessions ferme les sessions CLI inactives ayant un engineSessionId', async () => {
    const storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const fake = new FakeAdapter({ engine: 'claude', capabilities: CLAUDE_CAPABILITIES, fixture });
    const mgr = new SessionManager(repo, { claude: fake }, undefined, { idleCloseMs: 1_000 });
    const s = mgr.create({ kind: 'chat', provider: 'claude', engine: 'claude', permissionMode: 'default' });

    const done = new Promise<void>((resolve) => {
      const off = mgr.subscribe((e) => {
        if (e.sessionId === s.id && e.type === 'turn.completed') {
          off();
          resolve();
        }
      });
    });
    mgr.send(s.id, 'salut');
    await done;
    expect(mgr.isRunning(s.id)).toBe(true);
    // Pas encore inactif : rien ne ferme
    expect(mgr.reapIdleSessions(Date.now())).toBe(0);
    // Après dépassement du délai d'inactivité : fermé proprement (et reprenable via engineSessionId)
    expect(mgr.reapIdleSessions(Date.now() + 2_000)).toBe(1);
    await new Promise((r) => setTimeout(r, 20));
    expect(mgr.isRunning(s.id)).toBe(false);
    await mgr.shutdown();
    storage.close();
  });
});
