/**
 * Intégration RÉELLE de ClaudeAdapter (Claude Agent SDK + connexion `claude login`, sans clé API).
 * Désactivée par défaut : consomme du quota. Pour la lancer :
 *   bash        : LUMIO_E2E_CLAUDE=1 pnpm vitest run packages/core/test/claude.e2e.test.ts
 *   PowerShell  : $env:LUMIO_E2E_CLAUDE=1; pnpm vitest run packages/core/test/claude.e2e.test.ts
 * Variables optionnelles : LUMIO_E2E_MODEL (défaut claude-haiku-5-5).
 */
import type { AgentEvent } from '@lumio/protocol';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ClaudeAdapter } from '../src/adapters/claude';
import { silentLogger } from '../src/logger';
import { startCore, type CoreHandle } from '../src/server';
import { record, waitFor } from './helpers';

const enabled = Boolean(process.env['LUMIO_E2E_CLAUDE']);
const model = process.env['LUMIO_E2E_MODEL'] ?? 'claude-haiku-5-5';
const cwd = enabled ? mkdtempSync(join(tmpdir(), 'lumio-e2e-')) : '';
let core: CoreHandle | undefined;

afterAll(async () => {
  await core?.close();
  if (cwd) rmSync(cwd, { recursive: true, force: true });
});

const find = <T extends AgentEvent['type']>(events: AgentEvent[], type: T, from = 0) =>
  events.slice(from).find((e): e is Extract<AgentEvent, { type: T }> => e.type === type);

describe.skipIf(!enabled)('ClaudeAdapter réel (LUMIO_E2E_CLAUDE=1)', () => {
  it('permission, interruption, reprise, changement de mode — de bout en bout', async () => {
    core = await startCore({
      token: 'e2e-token-0123456789abcdef',
      dataDir: ':memory:',
      logger: silentLogger,
      adapters: { claude: new ClaudeAdapter() },
    });
    const { manager } = core;
    const rec = record(manager);
    const s = manager.create({
      kind: 'code',
      engine: 'claude',
      cwd,
      model,
      permissionMode: 'default',
    });
    const all = () => rec.of(s.id);
    const mark = () => all().length;

    // 1. Permission relayée puis autorisée
    manager.send(
      s.id,
      "Crée le fichier hello.txt contenant 'salut' avec l'outil Write, puis réponds 'fini'.",
    );
    const req = await waitFor(
      () => find(all(), 'permission.request'),
      120_000,
      'permission.request',
    );
    expect(req.tool).toBe('Write');
    expect(manager.get(s.id).session.status).toBe('waiting');
    manager.respondPermission(s.id, req.requestId, 'allow');
    await waitFor(() => find(all(), 'turn.completed'), 120_000, 'turn.completed #1');
    expect(find(all(), 'turn.completed')?.reason).toBe('completed');
    expect(existsSync(join(cwd, 'hello.txt'))).toBe(true);
    expect(readFileSync(join(cwd, 'hello.txt'), 'utf8')).toContain('salut');
    expect(find(all(), 'tool.result')).toBeDefined();
    expect(find(all(), 'message.delta')).toBeDefined();
    const engineId = manager.get(s.id).session.engineSessionId;
    expect(engineId).toBeTruthy();

    // 2. Changement de mode en cours de session : plus de demande pour une édition
    await manager.setMode(s.id, 'acceptEdits');
    let m = mark();
    manager.send(s.id, "Crée le fichier second.txt contenant '2' avec l'outil Write.");
    await waitFor(() => find(all(), 'turn.completed', m), 120_000, 'turn.completed #2');
    expect(find(all(), 'permission.request', m)).toBeUndefined();
    expect(existsSync(join(cwd, 'second.txt'))).toBe(true);

    // 3. Interruption : error_during_execution devient `interrupted`
    m = mark();
    manager.send(s.id, 'Écris les nombres de 1 à 400, un par ligne, sans rien d’autre.');
    await waitFor(() => find(all(), 'message.delta', m), 120_000, 'premier delta');
    await manager.interrupt(s.id);
    const t3 = await waitFor(() => find(all(), 'turn.completed', m), 60_000, 'turn.completed #3');
    expect(t3.reason).toBe('interrupted');
    expect(find(all(), 'error', m)).toBeUndefined();

    // 4. Reprise après fermeture complète de l'adaptateur
    await manager.close(s.id);
    expect(manager.isRunning(s.id)).toBe(false);
    manager.resume(s.id);
    m = mark();
    manager.send(
      s.id,
      'Quel est le nom du premier fichier que je t’ai demandé de créer ? Réponds par le nom seul.',
    );
    await waitFor(() => find(all(), 'turn.completed', m), 120_000, 'turn.completed #4');
    expect(
      all()
        .slice(m)
        .filter((e) => e.type === 'message.completed')
        .map((e) => (e as { text: string }).text)
        .join(' '),
    ).toContain('hello');
    expect(manager.get(s.id).session.engineSessionId).toBe(engineId);
  }, 600_000);
});
