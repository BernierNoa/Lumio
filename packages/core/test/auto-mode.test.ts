import { describe, expect, it } from 'vitest';
import { ClaudeAdapter } from '../src/adapters/claude';
import { FakeAdapter } from '../src/adapters/fake';
import { SessionManager } from '../src/session-manager';
import { openStorage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture, waitFor } from './helpers';

/** Lance une session avec un faux SDK et rend le `canUseTool`, les modes et les événements. */
function start(permissionMode: 'default' | 'auto') {
  const seen: Array<Record<string, unknown>> = [];
  const modes: string[] = [];
  const events: Array<{ type: string }> = [];
  const queryFn = ((args: { options: Record<string, unknown> }) => {
    seen.push(args.options);
    async function* gen() {
      yield { type: 'result', subtype: 'success', is_error: false, duration_ms: 1 };
    }
    return Object.assign(gen(), {
      interrupt: async () => {},
      close: () => {},
      setPermissionMode: async (m: string) => {
        modes.push(m);
      },
      setModel: async () => {},
    });
  }) as never;
  const session = new ClaudeAdapter({ queryFn }).start(
    { cwd: '/tmp', permissionMode },
    {
      emit: (d) => events.push(d as never),
      setEngineSessionId: () => {},
      crash: (e) => {
        throw e;
      },
    },
  );
  return { session, seen, modes, events };
}

describe('mode auto', () => {
  it('accepte tous les outils (MCP, Bash, Edit, Write…) sans demander ; le SDK reçoit acceptEdits', async () => {
    const { seen, events } = start('auto');
    await waitFor(() => events.some((e) => e.type === 'turn.completed'), 3000, 'fin');
    expect(seen[0]?.['permissionMode']).toBe('acceptEdits');
    const canUse = seen[0]?.['canUseTool'] as (
      t: string,
      i: object,
      o: object,
    ) => Promise<{ behavior: string }>;
    const o = { signal: new AbortController().signal };
    await expect(canUse('mcp__recettes__list', { a: 1 }, o)).resolves.toMatchObject({
      behavior: 'allow',
    });
    await expect(canUse('Bash', { command: 'ls' }, o)).resolves.toMatchObject({
      behavior: 'allow',
    });
    await expect(canUse('Write', { file_path: '/tmp/a.txt' }, o)).resolves.toMatchObject({
      behavior: 'allow',
    });
    expect(events.some((e) => e.type === 'permission.request')).toBe(false);

    // Une question interactive reste soumise à l’utilisateur.
    void canUse('AskUserQuestion', { questions: [] }, o);
    expect(events.some((e) => e.type === 'permission.request')).toBe(true);
  });

  it('en mode default, les outils demandent la permission, puis setMode(auto) les accepte', async () => {
    const { session, seen, modes, events } = start('default');
    await waitFor(() => events.some((e) => e.type === 'turn.completed'), 3000, 'fin');
    const canUse = seen[0]?.['canUseTool'] as (
      t: string,
      i: object,
      o: object,
    ) => Promise<{ behavior: string }>;
    const o = { signal: new AbortController().signal };
    void canUse('mcp__x__y', {}, o);
    expect(events.some((e) => e.type === 'permission.request')).toBe(true);

    events.length = 0;
    await session.setMode('auto');
    expect(modes).toEqual(['acceptEdits']);
    await expect(canUse('Bash', { command: 'echo ok' }, o)).resolves.toMatchObject({
      behavior: 'allow',
    });
    expect(events.some((e) => e.type === 'permission.request')).toBe(false);
  });

  it('SessionManager : passer en mode auto approuve immédiatement une permission déjà en attente', async () => {
    const storage = openStorage(':memory:');
    try {
      const repo = new Repo(storage.db);
      const fake = new FakeAdapter({ fixture: fixture('fake-code-perm.jsonl') });
      const manager = new SessionManager(repo, { fake });
      const s = manager.create({
        kind: 'code',
        engine: 'fake',
        cwd: '/tmp',
        permissionMode: 'default',
      });
      const events: Array<{ type: string; decision?: string }> = [];
      manager.subscribe((e) => {
        if (e.sessionId === s.id) events.push(e as { type: string; decision?: string });
      });
      manager.send(s.id, '[perm] test');
      await waitFor(() => events.some((e) => e.type === 'permission.request'), 3000, 'demande');
      await manager.setMode(s.id, 'auto');
      await waitFor(() => events.some((e) => e.type === 'turn.completed'), 3000, 'fin');
      expect(events.some((e) => e.type === 'permission.response' && e.decision === 'allow')).toBe(
        true,
      );
      await manager.shutdown();
    } finally {
      storage.close();
    }
  });
});
