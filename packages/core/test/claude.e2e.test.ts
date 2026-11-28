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

/** Enveloppe le `query` du SDK pour lire le `system/init` BRUT (serveurs MCP réellement chargés par Claude Code). */
async function rawInitServers(includeConnectors: boolean): Promise<string[]> {
  const { query } = await import('@anthropic-ai/claude-agent-sdk');
  let servers: string[] = [];
  const adapter = new ClaudeAdapter({
    queryFn: ((args: Parameters<typeof query>[0]) => {
      const q = query(args);
      return new Proxy(q, {
        get(target, prop, receiver) {
          if (prop === Symbol.asyncIterator)
            return async function* () {
              for await (const m of target) {
                const msg = m as {
                  type?: string;
                  subtype?: string;
                  mcp_servers?: Array<{ name: string }>;
                };
                if (msg.type === 'system' && msg.subtype === 'init')
                  servers = (msg.mcp_servers ?? []).map((s) => s.name);
                yield m;
              }
            };
          const v = Reflect.get(target, prop, receiver) as unknown;
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
    }) as never,
  });
  const events: AgentEvent[] = [];
  const session = adapter.start(
    { cwd, model, permissionMode: 'default', includeConnectors },
    {
      emit: (d) => events.push(d as AgentEvent),
      setEngineSessionId: () => undefined,
      crash: (e) => {
        throw e;
      },
    },
  );
  session.send('Réponds uniquement : ok');
  await waitFor(() => events.some((e) => e.type === 'turn.completed'), 120_000, 'fin du tour');
  await session.close();
  return servers;
}

describe.skipIf(!enabled)('sessions MCP hermétiques (réel)', () => {
  it('par défaut, aucun connecteur du compte n’est chargé ; avec le réglage, ils reviennent', async () => {
    const strict = await rawInitServers(false);
    expect(strict.filter((n) => n.startsWith('claude.ai'))).toEqual([]);
    expect(strict).toEqual([]); // aucun serveur injecté ici : rien du tout

    const open = await rawInitServers(true);
    // Le compte de test a des connecteurs claude.ai (spike §2) ; sans compte lié, la liste peut être vide.
    expect(open.length).toBeGreaterThanOrEqual(strict.length);
    console.log(
      '[hermétique] connecteurs avec le réglage :',
      open.filter((n) => n.startsWith('claude.ai')).length,
    );
  }, 300_000);
});

describe.skipIf(!enabled)('chat : outils MCP et effort (réel)', () => {
  it('un chat reçoit un serveur MCP, l’effort est accepté, l’outil est appelé après autorisation', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-chat-mcp-'));
    const events: AgentEvent[] = [];
    const adapter = new ClaudeAdapter();
    let engineSessionId = '';
    const session = adapter.start(
      {
        cwd: dir,
        model,
        effort: 'low',
        permissionMode: 'default',
        restrictTools: true,
        mcpServers: {
          'lumio-test': {
            type: 'stdio',
            command: process.execPath,
            args: [join(__dirname, 'fixtures', 'mcp-server.mjs')],
            env: {},
          },
        },
      },
      {
        emit: (d) => events.push(d as AgentEvent),
        setEngineSessionId: (id) => (engineSessionId = id),
        crash: (e) => {
          throw e;
        },
      },
    );
    session.send(
      "Appelle l'outil echo du serveur lumio-test avec le texte 'ping-chat', puis donne son résultat.",
    );
    const req = await waitFor(
      () => find(events, 'permission.request'),
      120_000,
      'permission.request',
    );
    expect(req.tool).toContain('lumio-test');
    session.respondPermission(req.requestId, 'allow');
    await waitFor(() => events.some((e) => e.type === 'turn.completed'), 120_000, 'fin du tour');
    const result = events.find((e) => e.type === 'tool.result') as
      Extract<AgentEvent, { type: 'tool.result' }> | undefined;
    expect(result?.output).toContain('echo: ping-chat');
    await session.setEffort?.('high'); // changement d'effort à chaud accepté
    expect(engineSessionId).toBeTruthy();
    await session.close();
    rmSync(dir, { recursive: true, force: true });
  }, 300_000);
});
