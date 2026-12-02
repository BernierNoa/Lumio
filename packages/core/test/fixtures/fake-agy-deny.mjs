#!/usr/bin/env node
// Faux `agy` : le 1er message déclenche un outil refusé (fin de tour sans texte), comme agy headless.
import { createInterface } from 'node:readline';
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
let turn = 0;
createInterface({ input: process.stdin }).on('line', (line) => {
  const content = JSON.parse(line).message.content;
  turn += 1;
  const conversation_id = 'conv-fake';
  if (turn === 1) {
    out({ event: 'init', conversation_id, init: {} });
    out({ event: 'step_update', step_update: { conversation_id, step_index: 1, step_type: 'tool', state: 'ACTIVE', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: {} } } });
    out({ event: 'step_update', step_update: { conversation_id, step_index: 1, step_type: 'tool', state: 'ERROR', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: {} } } });
    process.stdout.write('jetski: no output produced — a tool required the "command" permission\n');
    out({ event: 'result', result: { status: 'SUCCESS' } });
  } else {
    const relance = content.startsWith('[Lumio]') ? 'RELANCE-OK' : 'AUTRE';
    out({ event: 'step_update', step_update: { conversation_id, step_index: 2, step_type: 'agent_response', state: 'ACTIVE', text_delta: relance } });
    out({ event: 'step_update', step_update: { conversation_id, step_index: 2, step_type: 'agent_response', state: 'DONE' } });
    out({ event: 'result', result: { status: 'SUCCESS' } });
  }
});
