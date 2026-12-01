import { describe, expect, it } from 'vitest';
import { ClaudeAdapter } from '../src/adapters/claude';
import { waitFor } from './helpers';

/** Lance une session avec un faux SDK et rend le `canUseTool` et le mode transmis. */
function start(permissionMode: 'default' | 'auto') {
  const seen: Array<Record<string, unknown>> = [];
  const events: Array<{ type: string }> = [];
  const queryFn = ((args: { options: Record<string, unknown> }) => {
    seen.push(args.options);
    async function* gen() {
      yield { type: 'result', subtype: 'success', is_error: false, duration_ms: 1 };
    }
    return Object.assign(gen(), {
      interrupt: async () => {},
      close: () => {},
      setPermissionMode: async () => {},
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
  return { session, seen, events };
}

describe('mode auto', () => {
  it('accepte les outils MCP sans demander, le reste demande ; le SDK reçoit le mode default', async () => {
    const { seen, events } = start('auto');
    await waitFor(() => events.some((e) => e.type === 'turn.completed'), 3000, 'fin');
    expect(seen[0]?.['permissionMode']).toBe('default');
    const canUse = seen[0]?.['canUseTool'] as (
      t: string,
      i: object,
      o: object,
    ) => Promise<{ behavior: string }>;
    const o = { signal: new AbortController().signal };
    await expect(canUse('mcp__recettes__list', { a: 1 }, o)).resolves.toMatchObject({
      behavior: 'allow',
    });
    void canUse('Bash', { command: 'ls' }, o);
    expect(events.some((e) => e.type === 'permission.request')).toBe(true);
  });

  it('en mode default, un outil MCP demande la permission', async () => {
    const { seen, events } = start('default');
    await waitFor(() => events.some((e) => e.type === 'turn.completed'), 3000, 'fin');
    const canUse = seen[0]?.['canUseTool'] as (t: string, i: object, o: object) => Promise<unknown>;
    void canUse('mcp__x__y', {}, { signal: new AbortController().signal });
    expect(events.some((e) => e.type === 'permission.request')).toBe(true);
  });
});
