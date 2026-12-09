import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEventDraft } from '@lumio/protocol';
import { describe, expect, it } from 'vitest';
import { AgyAdapter } from '../src/adapters/agy';

/** Faux `agy` : le mode décide du scénario (1er lancement) ; relancé avec --conversation il termine le travail. */
function fakeAgy(scenario: 'exit0' | 'tool-then-result'): string {
  const dir = mkdtempSync(join(tmpdir(), 'fake-agy-'));
  const file = join(dir, 'agy');
  writeFileSync(
    file,
    `#!/usr/bin/env node
const resumed = process.argv.includes('--conversation');
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const tool = (i) => out({ event: 'step_update', step_update: { step_index: i, step_type: 'tool', state: 'DONE', tool_name: 'read_file', tool_info: { output: 'ok' } } });
const text = (i, t) => { out({ event: 'step_update', step_update: { step_index: i, step_type: 'agent_response', text_delta: t, state: 'DONE' } }); };
const result = () => out({ event: 'result', result: { status: 'SUCCESS', duration_seconds: 1 } });
let buf = '';
let n = 0;
process.stdin.on('data', (c) => {
  buf += c;
  if (!buf.includes('\\n')) return;
  buf = '';
  n += 1;
  out({ event: 'init', conversation_id: 'conv-1' });
  if (resumed || n > 1) { text(5, 'Terminé.'); result(); return; }
  tool(1);
  if (${JSON.stringify(scenario)} === 'exit0') process.exit(0);
  result();
});
`,
  );
  chmodSync(file, 0o755);
  return file;
}

function run(binary: string): Promise<AgentEventDraft[]> {
  const events: AgentEventDraft[] = [];
  const adapter = new AgyAdapter({ binary, env: process.env });
  return new Promise((resolve, reject) => {
    const session = adapter.start(
      { cwd: tmpdir(), permissionMode: 'auto' },
      {
        emit(d) {
          events.push(d);
          if (d.type === 'turn.completed') {
            void session.close();
            resolve(events);
          }
        },
        setEngineSessionId() {},
        crash: reject,
      },
    );
    session.send('fais le travail');
    setTimeout(() => reject(new Error('délai : ' + JSON.stringify(events))), 15_000);
  });
}

// Le faux `agy` est un script à shebang : non exécutable directement sous Windows (comme fake-agy-deny.mjs).
describe.skipIf(process.platform === 'win32')(
  'agy : reprise quand le processus s’arrête en plein tour',
  () => {
    it('relance la conversation si agy quitte (code 0) sans résultat', async () => {
      const events = await run(fakeAgy('exit0'));
      expect(events.some((e) => e.type === 'message.completed' && e.text === 'Terminé.')).toBe(
        true,
      );
      expect(events.at(-1)).toMatchObject({ type: 'turn.completed', reason: 'completed' });
    }, 20_000);

    it('relance si le tour finit sur un outil sans texte final', async () => {
      const events = await run(fakeAgy('tool-then-result'));
      expect(events.some((e) => e.type === 'message.completed' && e.text === 'Terminé.')).toBe(
        true,
      );
      expect(events.filter((e) => e.type === 'turn.completed')).toHaveLength(1);
    }, 20_000);
  },
);
