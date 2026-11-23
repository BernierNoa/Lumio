import { CLAUDE_CAPABILITIES } from '../src/adapter';
/* eslint-disable @typescript-eslint/no-explicit-any -- réponses du protocole lues telles quelles dans ce test */
import type { ServerMessage } from '@lumio/protocol';
import { SECRET_REPLY, decodeServerMessage, type SecretRequest } from '@lumio/protocol';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { AdapterStartOptions } from '../src/adapter';
import { ClaudeAdapter } from '../src/adapters/claude';
import { FakeAdapter } from '../src/adapters/fake';
import { createLogger } from '../src/logger';
import { MemorySecretStore, RemoteSecretStore, type ParentPortLike } from '../src/secrets';
import { startCore, type CoreHandle } from '../src/server';
import { fixture, waitFor } from './helpers';

/** Valeurs factices : si l'une d'elles apparaît HORS du SecretStore, la phase est en échec. */
const ENV_SECRET = 'sk-CANARI-env-9f3a1c7e';
const HEADER_SECRET = 'Bearer CANARI-header-5b2d8e41';
const SECRETS = [ENV_SECRET, HEADER_SECRET, 'CANARI-header-5b2d8e41'];
const TOKEN = 'test-token-0123456789abcdef';

let core: CoreHandle | undefined;
let dataDir: string;
let root: string;
let ws: WebSocket | undefined;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'lumio-leak-'));
  dataDir = path.join(root, 'data');
});
afterEach(async () => {
  ws?.terminate();
  await core?.close();
  core = undefined;
  rmSync(root, { recursive: true, force: true });
});

function allFilesUnder(dir: string): Buffer[] {
  const out: Buffer[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...allFilesUnder(p));
    else out.push(readFileSync(p));
  }
  return out;
}

describe('aucune fuite de secret (échec de la phase si ce test échoue)', () => {
  it('base SQLite (+WAL), journaux, messages WebSocket, événements et erreurs : valeurs jamais présentes', async () => {
    const logs: string[] = [];
    const secretStore = new MemorySecretStore();
    const starts: AdapterStartOptions[] = [];
    const fake = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    core = await startCore({
      token: TOKEN,
      dataDir,
      secretStore,
      mcpTestTimeoutMs: 8000,
      logger: createLogger({ sink: (l) => logs.push(l), level: 'debug', secrets: [TOKEN] }),
      adapters: {
        fake: {
          engine: 'fake',
          capabilities: CLAUDE_CAPABILITIES,
          start: (o, sink) => {
            starts.push(o);
            return fake.start(o, sink);
          },
        },
      },
    });
    const sock = new WebSocket(`${core.url}/?token=${TOKEN}`);
    ws = sock;
    const raw: string[] = [];
    const messages: ServerMessage[] = [];
    sock.on('message', (d) => {
      raw.push(d.toString());
      messages.push(decodeServerMessage(d.toString()));
    });
    await new Promise((r) => sock.once('open', r));
    let n = 0;
    const call = async (type: string, params: Record<string, unknown> = {}) => {
      const id = `c${++n}`;
      sock.send(JSON.stringify({ id, type, ...params }));
      return (await waitFor(
        () => messages.find((m) => (m.type === 'reply' || m.type === 'error') && m.id === id),
        10_000,
        type,
      )) as { data: Record<string, any> } & Record<string, any>;
    };

    const proj = path.join(root, 'proj');
    mkdirSync(proj);
    const projectId = (await call('project.add', { path: proj }))['data'].project.id as string;

    // stdio : la variable secrète est imprimée sur stderr au démarrage, puis le serveur plante
    const added = await call('mcp.add', {
      server: {
        name: 'fuyard',
        transport: 'stdio',
        command: process.execPath,
        args: [fixture('mcp-server.mjs'), '--leak-on-start', '--leak-var', 'API_KEY', '--crash'],
        env: { API_KEY: ENV_SECRET },
      },
    });
    const stdioId = added['data'].server.id as string;
    // http : en-tête d'authentification secret
    const http = await call('mcp.add', {
      server: {
        name: 'web',
        transport: 'http',
        url: 'http://127.0.0.1:1/mcp',
        headers: { Authorization: HEADER_SECRET },
      },
    });
    const httpId = http['data'].server.id as string;

    await call('mcp.list');
    const tested = await call('mcp.test', { serverId: stdioId });
    expect(tested['data'].result.ok).toBe(false);
    expect(tested['data'].result.error).toContain('API_KEY=••••'); // le masque est bien appliqué
    await call('mcp.test', { serverId: httpId });
    await call('mcp.update', {
      serverId: stdioId,
      patch: { description: 'modifié', env: { API_KEY: ENV_SECRET } },
    });
    await call('mcp.bind', { serverId: httpId, projectId, enabled: true });
    await call('mcp.update', { serverId: stdioId, patch: { enabledGlobal: true } });
    await call('mcp.active', { projectId });

    // session de code : les secrets sont résolus pour l'adaptateur…
    const sessionId = (await call('session.create', { kind: 'code', engine: 'fake', projectId }))[
      'data'
    ].session.id as string;
    await call('session.send', { sessionId, text: 'bonjour' });
    await waitFor(() => starts.length > 0, 5000, 'session démarrée');
    const injected = JSON.stringify(starts[0]?.mcpServers);
    expect(injected).toContain(ENV_SECRET); // contrôle positif : la résolution fonctionne
    expect(injected).toContain(HEADER_SECRET);
    await waitFor(
      () => messages.some((m) => m.type === 'event' && m.event.type === 'turn.completed'),
      8000,
      'tour terminé',
    );
    const history = await call('session.get', { sessionId });

    // …mais ne sortent nulle part ailleurs.
    const haystacks: Array<[string, string]> = [
      ['messages WebSocket', raw.join('\n')],
      ['historique de session', JSON.stringify(history)],
      ['journaux', logs.join('\n')],
      ...allFilesUnder(dataDir).map((b, i): [string, string] => [
        `fichier de données #${i}`,
        b.toString('latin1'),
      ]),
    ];
    for (const [where, text] of haystacks)
      for (const s of SECRETS) expect(text.includes(s), `${s} trouvé dans ${where}`).toBe(false);

    // contrôle positif : les valeurs sont bien dans le SecretStore, rien d'autre
    expect(await secretStore.get(`mcp:${stdioId}:env:API_KEY`)).toBe(ENV_SECRET);
    expect(await secretStore.get(`mcp:${httpId}:header:Authorization`)).toBe(HEADER_SECRET);
    expect(raw.join('\n')).toContain('"envKeys":["API_KEY"]');
    expect(raw.join('\n')).toContain('"headerKeys":["Authorization"]');
  }, 60_000);

  it('l’adaptateur Claude : mcpServers transmis au SDK, statuts expurgés, sorties d’outils expurgées', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const queryFn = ((args: { options: Record<string, unknown> }) => {
      seen.push(args.options);
      async function* gen() {
        yield {
          type: 'system',
          subtype: 'init',
          session_id: 'sess-1',
          mcp_servers: [
            { name: 'a', status: 'connected' },
            { name: 'b', status: 'failed', error: `échec avec ${ENV_SECRET} dans l'environnement` },
          ],
        };
        yield {
          type: 'user',
          message: {
            content: [{ type: 'tool_result', tool_use_id: 't1', content: `valeur=${ENV_SECRET}` }],
          },
        };
        yield { type: 'result', subtype: 'success', is_error: false, duration_ms: 1 };
      }
      return Object.assign(gen(), {
        interrupt: async () => {},
        close: () => {},
        setPermissionMode: async () => {},
        setModel: async () => {},
      });
    }) as never;
    const events: Array<{ type: string } & Record<string, unknown>> = [];
    const adapter = new ClaudeAdapter({ queryFn });
    const session = adapter.start(
      {
        cwd: root,
        permissionMode: 'default',
        mcpServers: { a: { type: 'stdio', command: 'x', args: [], env: { API_KEY: ENV_SECRET } } },
        secretValues: [ENV_SECRET],
        includeConnectors: true, // garde tous les serveurs rapportés (le filtrage est testé dans settings.test.ts)
      },
      {
        emit: (d) => events.push(d as never),
        setEngineSessionId: () => {},
        crash: (e) => {
          throw e;
        },
      },
    );
    await waitFor(() => events.some((e) => e.type === 'turn.completed'), 3000, 'fin');
    expect(seen[0]?.['mcpServers']).toEqual({
      a: { type: 'stdio', command: 'x', args: [], env: { API_KEY: ENV_SECRET } },
    });
    const wire = JSON.stringify(events);
    expect(wire).not.toContain(ENV_SECRET);
    expect(events.find((e) => e.type === 'mcp.status')).toMatchObject({
      servers: [
        { name: 'a', status: 'connected' },
        { name: 'b', status: 'failed' },
      ],
    });
    await session.close();
  });
});

describe('statuts MCP de session', () => {
  it('seuls les serveurs injectés par Lumio sont rapportés (pas les connecteurs du compte)', async () => {
    const queryFn = (() => {
      async function* gen() {
        yield {
          type: 'system',
          subtype: 'init',
          session_id: 's',
          mcp_servers: [
            { name: 'mien', status: 'connected' },
            { name: 'claude.ai Github', status: 'connected' },
            { name: 'claude.ai Canva', status: 'needs-auth' },
          ],
        };
        yield { type: 'result', subtype: 'success', is_error: false, duration_ms: 1 };
      }
      return Object.assign(gen(), {
        interrupt: async () => {},
        close: () => {},
        setPermissionMode: async () => {},
        setModel: async () => {},
      });
    }) as never;
    const events: Array<{ type: string } & Record<string, unknown>> = [];
    const session = new ClaudeAdapter({ queryFn }).start(
      {
        cwd: root,
        permissionMode: 'default',
        mcpServers: { mien: { type: 'stdio', command: 'x', args: [], env: {} } },
      },
      {
        emit: (d) => events.push(d as never),
        setEngineSessionId: () => {},
        crash: (e) => {
          throw e;
        },
      },
    );
    await waitFor(() => events.some((e) => e.type === 'turn.completed'), 3000, 'fin');
    expect(events.find((e) => e.type === 'mcp.status')).toMatchObject({
      servers: [{ name: 'mien', status: 'connected' }],
    });
    await session.close();
  });
});

describe('RemoteSecretStore (pont avec le processus principal)', () => {
  function bridge(
    handler: (
      req: SecretRequest,
    ) => Partial<{ ok: boolean; value: string; keys: string[]; error: string }> | undefined,
  ) {
    const emitter = new EventEmitter();
    const sent: SecretRequest[] = [];
    const port: ParentPortLike = {
      postMessage: (m) => {
        const req = m as SecretRequest;
        sent.push(req);
        const r = handler(req);
        if (r)
          queueMicrotask(() =>
            emitter.emit('message', { data: { type: SECRET_REPLY, id: req.id, ok: true, ...r } }),
          );
      },
      on: (_e, l) => emitter.on('message', l),
    };
    return { port, sent };
  }

  it('get / set / delete / keys : requêtes corrélées, aucune valeur gardée côté core', async () => {
    const map = new Map<string, string>();
    const { port, sent } = bridge((r) => {
      if (r.op === 'set') map.set(r.key!, r.value!);
      if (r.op === 'delete') map.delete(r.key!);
      if (r.op === 'get') return { value: map.get(r.key!) as string };
      if (r.op === 'keys') return { keys: [...map.keys()] };
      return {};
    });
    const store = new RemoteSecretStore(port);
    await store.set('k1', 'v1');
    expect(await store.get('k1')).toBe('v1');
    expect(await store.get('absent')).toBeUndefined();
    expect(await store.keys()).toEqual(['k1']);
    await store.delete('k1');
    expect(await store.keys()).toEqual([]);
    expect(sent.map((s) => s.op)).toEqual(['set', 'get', 'get', 'keys', 'delete', 'keys']);
  });

  it('erreur du processus principal et absence de réponse : échecs explicites', async () => {
    const failing = new RemoteSecretStore(
      bridge(() => ({ ok: false, error: 'Chiffrement indisponible' })).port,
    );
    // le faux pont écrase ok:true par la valeur fournie
    await expect(failing.get('k')).rejects.toThrow('Chiffrement indisponible');
    const silent = new RemoteSecretStore(bridge(() => undefined).port, 50);
    await expect(silent.get('k')).rejects.toThrow(/ne répond pas/);
  });
});
