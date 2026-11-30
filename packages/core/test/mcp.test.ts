import { CLAUDE_CAPABILITIES } from '../src/adapter';
import type { McpServerInput, SessionInfo } from '@lumio/protocol';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeAdapter } from '../src/adapters/fake';
import { silentLogger } from '../src/logger';
import {
  buildLaunch,
  displayCommand,
  needsCmdWrapper,
  resolveCommand,
  toSdkConfig,
} from '../src/mcp/launch';
import { McpRegistry } from '../src/mcp/registry';
import { redactSecrets } from '../src/mcp/redact';
import { testConnection } from '../src/mcp/test-connection';
import { ProjectService } from '../src/project-service';
import { MemorySecretStore } from '../src/secrets';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture, waitFor } from './helpers';

const SERVER = fixture('mcp-server.mjs');
const stdio = (
  over: Partial<Extract<McpServerInput, { transport: 'stdio' }>> = {},
): McpServerInput => ({
  name: 'test',
  description: '',
  enabled: true,
  enabledGlobal: false,
  transport: 'stdio',
  command: process.execPath,
  args: [SERVER],
  env: {},
  ...over,
});

let storage: Storage;
let repo: Repo;
let root: string;
let secrets: MemorySecretStore;
let projects: ProjectService;
let registry: McpRegistry;
let manager: SessionManager;

beforeEach(() => {
  storage = openStorage(':memory:');
  repo = new Repo(storage.db);
  root = mkdtempSync(path.join(tmpdir(), 'lumio-mcp-'));
  secrets = new MemorySecretStore();
  manager = new SessionManager(repo, {});
  projects = new ProjectService(repo, manager);
  registry = new McpRegistry(repo, secrets, projects, silentLogger, { testTimeoutMs: 8000 });
});
afterEach(async () => {
  await manager.shutdown();
  storage.close();
  rmSync(root, { recursive: true, force: true });
});

const mkProject = (name: string) => {
  const p = path.join(root, name);
  mkdirSync(p, { recursive: true });
  return projects.add(p);
};
const session = (over: Partial<SessionInfo> = {}): SessionInfo =>
  ({ id: 's1', kind: 'code', projectId: null, ...over }) as SessionInfo;

describe('lancement des serveurs stdio', () => {
  it('Windows : npx, uvx et .cmd passent par cmd /c ; un .exe non', () => {
    for (const c of [
      'npx',
      'uvx',
      'npm',
      'pnpm',
      'yarn',
      'bunx',
      'tool.cmd',
      'C:\\x\\run.BAT',
      'npx.cmd',
    ])
      expect(needsCmdWrapper(c, 'win32'), c).toBe(true);
    for (const c of ['node', 'node.exe', 'C:\\Python\\python.exe', 'docker'])
      expect(needsCmdWrapper(c, 'win32'), c).toBe(false);
    expect(needsCmdWrapper('npx', 'linux')).toBe(false);
    expect(buildLaunch('npx', ['-y', '@x/y'], 'win32')).toEqual({
      command: 'cmd',
      args: ['/c', 'npx', '-y', '@x/y'],
    });
    expect(buildLaunch('npx', ['-y'], 'linux')).toEqual({ command: 'npx', args: ['-y'] });
    expect(displayCommand(buildLaunch('npx', ['-y', 'a b'], 'win32'))).toBe('cmd /c npx -y "a b"');
  });

  it('résout une commande en chemin absolu via PATH (PATHEXT sous Windows)', () => {
    const bin = path.join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(path.join(bin, 'montool'), '#!/bin/sh\n');
    writeFileSync(path.join(bin, 'wintool.CMD'), '');
    // Plateforme émulée = plateforme réelle : le disque et le séparateur de PATH doivent correspondre.
    const host = process.platform === 'win32' ? 'win32' : 'linux';
    expect(resolveCommand('montool', { PATH: bin }, host)).toBe(path.join(bin, 'montool'));
    expect(resolveCommand('inconnu', { PATH: bin }, host)).toBe('inconnu');
    expect(resolveCommand('./rel', { PATH: bin }, host)).toBe('./rel');
    expect(
      toSdkConfig(
        {
          transport: 'stdio',
          command: 'npx',
          args: ['x'],
          url: null,
          env: { A: '1' },
          headers: {},
        },
        'win32',
      ),
    ).toEqual({ type: 'stdio', command: 'cmd', args: ['/c', 'npx', 'x'], env: { A: '1' } });
  });
});

describe('registre', () => {
  it('ajoute, liste, garde les valeurs hors de la base et refuse un nom en double', async () => {
    const info = await registry.add(stdio({ env: { API_KEY: 'valeur-secrete-1234' } }));
    expect(info.envKeys).toEqual(['API_KEY']);
    expect(JSON.stringify(registry.list())).not.toContain('valeur-secrete-1234');
    expect(await secrets.get(`mcp:${info.id}:env:API_KEY`)).toBe('valeur-secrete-1234');
    await expect(registry.add(stdio({ name: 'TEST' }))).rejects.toMatchObject({
      code: 'duplicate_name',
    });
    expect(registry.list()).toHaveLength(1);
  });

  it('modifie : remplace/retire une variable, renomme, refuse les champs incompatibles', async () => {
    const a = await registry.add(stdio({ env: { A: 'aaaa1111', B: 'bbbb2222' } }));
    await registry.add(stdio({ name: 'autre' }));
    const u = await registry.update(a.id, {
      env: { A: 'nouvelle-valeur' },
      unsetEnv: ['B'],
      description: 'd',
    });
    expect(u.envKeys).toEqual(['A']);
    expect(u.description).toBe('d');
    expect(await secrets.get(`mcp:${a.id}:env:A`)).toBe('nouvelle-valeur');
    expect(await secrets.get(`mcp:${a.id}:env:B`)).toBeUndefined();
    await expect(registry.update(a.id, { name: 'AUTRE' })).rejects.toMatchObject({
      code: 'duplicate_name',
    });
    await expect(registry.update(a.id, { url: 'https://x.test' })).rejects.toMatchObject({
      code: 'invalid_message',
    });
    await expect(registry.update('inconnu', {})).rejects.toMatchObject({ code: 'unknown_mcp' });
  });

  it('supprime : valeurs secrètes et liaisons disparaissent', async () => {
    const p = mkProject('p1');
    const a = await registry.add(stdio({ env: { K: 'kkkk-1234' } }));
    registry.bind(a.id, { projectId: p.id }, true);
    expect(repo.listMcpBindings()).toHaveLength(1);
    await registry.remove(a.id);
    expect(registry.list()).toEqual([]);
    expect(repo.listMcpBindings()).toEqual([]);
    expect(await secrets.keys()).toEqual([]);
  });

  it('résolution global + projet + session (l’interrupteur maître prime)', async () => {
    const p1 = mkProject('p1');
    const p2 = mkProject('p2');
    const glob = await registry.add(stdio({ name: 'glob', enabledGlobal: true }));
    const local = await registry.add(stdio({ name: 'local' }));
    const off = await registry.add(stdio({ name: 'off', enabledGlobal: true, enabled: false }));
    const names = async (projectId: string | null, id = 's1') =>
      Object.keys((await registry.resolveSession(session({ id, projectId }))).servers).sort();

    expect(await names(p1.id)).toEqual(['glob']);
    registry.bind(local.id, { projectId: p1.id }, true);
    expect(await names(p1.id)).toEqual(['glob', 'local']);
    expect(await names(p2.id)).toEqual(['glob']); // la liaison ne concerne que p1
    registry.bind(glob.id, { projectId: p2.id }, false);
    expect(await names(p2.id)).toEqual([]); // désactivé pour ce projet
    registry.bind(off.id, { projectId: p1.id }, true);
    expect(await names(p1.id)).toEqual(['glob', 'local']); // `enabled: false` ne s'active pas par liaison
    expect(() => registry.bind(glob.id, { sessionId: 'sX' }, false)).toThrowError(
      /Session inconnue/,
    );
    repo.insertSession({
      id: 'sX',
      kind: 'code',
      projectId: p1.id,
      chatProjectId: null,
      title: 't',
      provider: 'claude',
      engine: 'fake',
      model: null,
      effort: null,
      permissionMode: 'default',
      cwd: p1.path,
      branch: null,
      engineSessionId: null,
      preview: null,
      archivedAt: null,
      status: 'idle',
      createdAt: 1,
      updatedAt: 1,
    });
    registry.bind(glob.id, { sessionId: 'sX' }, false);
    expect(await names(p1.id, 'sX')).toEqual(['local']); // la session prime sur le projet
    registry.bind(glob.id, { projectId: p2.id }, null);
    expect(await names(p2.id)).toEqual(['glob']); // liaison retirée → portée globale
    expect(
      registry
        .active(p1.id)
        .map((s) => s.name)
        .sort(),
    ).toEqual(['glob', 'local']);
    expect(await names(null)).toEqual(['glob']);
    // le chat reçoit les serveurs de portée globale (pas ceux liés à un projet)
    expect(
      Object.keys(
        (await registry.resolveSession(session({ kind: 'chat', projectId: null }))).servers,
      ),
    ).toEqual(['glob']);
    expect(() => registry.bind(glob.id, {}, true)).toThrowError(/projet OU une session/);
    expect(() => registry.bind(glob.id, { projectId: 'nope' }, true)).toThrowError(/inconnu/i);
  });

  it('lancement : secrets résolus dans la configuration ; secret manquant ⇒ serveur ignoré avec avertissement', async () => {
    const a = await registry.add(
      stdio({ name: 'ok', enabledGlobal: true, env: { TOKEN: 'tok-abcdef-123' } }),
    );
    const b = await registry.add(
      stdio({ name: 'casse', enabledGlobal: true, env: { TOKEN: 'tok-zzzzzz-999' } }),
    );
    await secrets.delete(`mcp:${b.id}:env:TOKEN`);
    const launch = await registry.resolveSession(session());
    expect(launch.servers['ok']).toMatchObject({ type: 'stdio', env: { TOKEN: 'tok-abcdef-123' } });
    expect(launch.servers['casse']).toBeUndefined();
    expect(launch.statuses).toEqual([
      { name: 'ok', status: 'pending' },
      { name: 'casse', status: 'skipped', error: expect.stringContaining('TOKEN') },
    ]);
    expect(launch.secretValues).toEqual(['tok-abcdef-123']);
    expect(a.id).not.toBe(b.id);
  });

  it('secret store en panne : la session peut démarrer sans le serveur', async () => {
    await registry.add(stdio({ enabledGlobal: true, env: { K: 'kkkk-1234' } }));
    secrets.get = () => Promise.reject(new Error('safeStorage indisponible'));
    const launch = await registry.resolveSession(session());
    expect(launch.servers).toEqual({});
    expect(launch.statuses[0]).toMatchObject({
      status: 'skipped',
      error: expect.stringContaining('indisponibles'),
    });
  });
});

describe('test de connexion', () => {
  it('stdio : liste les outils, mesure la durée, arrête le processus', async () => {
    const pidfile = path.join(root, 'pid');
    const res = await testConnection({
      transport: 'stdio',
      command: process.execPath,
      args: [SERVER, '--pidfile', pidfile],
      url: null,
      env: {},
      headers: {},
    });
    expect(res.ok).toBe(true);
    expect(res.tools.map((t) => t.name).sort()).toEqual(['echo', 'env_present', 'leak_stderr']);
    expect(res.tools.find((t) => t.name === 'echo')?.description).toContain('Renvoie');
    expect(res.ms).toBeGreaterThan(0);
    const pid = Number(readFileSync(pidfile, 'utf8'));
    await waitFor(
      () => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      },
      5000,
      'processus du serveur arrêté',
    );
  });

  it('commande introuvable : message actionnable', async () => {
    const res = await testConnection({
      transport: 'stdio',
      command: 'commande-qui-nexiste-pas',
      args: [],
      url: null,
      env: {},
      headers: {},
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Commande introuvable.*PATH/);
  });

  it('démarrage en échec : la sortie d’erreur est montrée, le secret est masqué', async () => {
    const res = await testConnection(
      {
        transport: 'stdio',
        command: process.execPath,
        args: [SERVER, '--leak-on-start', '--leak-var', 'API_KEY', '--crash'],
        url: null,
        env: { API_KEY: 'canari-secret-777' },
        headers: {},
      },
      { secrets: ['canari-secret-777'] },
    );
    expect(res.ok).toBe(false);
    expect(res.error).toContain('configuration manquante');
    expect(res.error).toContain('API_KEY=••••');
    expect(res.error).not.toContain('canari-secret-777');
  });

  it('délai maximal : un serveur muet est abandonné proprement', async () => {
    const t0 = Date.now();
    const res = await testConnection(
      {
        transport: 'stdio',
        command: process.execPath,
        args: ['-e', 'setTimeout(() => {}, 60000)'],
        url: null,
        env: {},
        headers: {},
      },
      { timeoutMs: 600 },
    );
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/à temps/);
    expect(Date.now() - t0).toBeLessThan(10_000);
  });

  describe('HTTP streamable', () => {
    let http: Server;
    const seen: Array<string | undefined> = [];
    beforeEach(async () => {
      seen.length = 0;
      http = createServer((req, res) => {
        seen.push(req.headers['authorization']);
        if (req.headers['authorization'] !== 'Bearer jeton-http-secret') {
          res.writeHead(401).end('unauthorized');
          return;
        }
        const server = new McpServer({ name: 'http-test', version: '1.0.0' });
        server.tool('ping', 'Répond pong', {}, async () => ({
          content: [{ type: 'text', text: 'pong' }],
        }));
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        void server.connect(transport).then(() => transport.handleRequest(req, res));
      });
      await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
    });
    afterEach(() => new Promise<void>((r) => http.close(() => r())));
    const url = () => `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;

    it('envoie l’en-tête secret ; sans lui, erreur 401 claire', async () => {
      const ok = await testConnection({
        transport: 'http',
        command: null,
        args: [],
        url: url(),
        env: {},
        headers: { Authorization: 'Bearer jeton-http-secret' },
      });
      expect(ok.ok, ok.error).toBe(true);
      expect(ok.tools.map((t) => t.name)).toEqual(['ping']);
      expect(seen).toContain('Bearer jeton-http-secret');

      const ko = await testConnection(
        { transport: 'http', command: null, args: [], url: url(), env: {}, headers: {} },
        { secrets: ['jeton-http-secret'] },
      );
      expect(ko.ok).toBe(false);
      expect(ko.error).toMatch(/Accès refusé.*401|401/);
    });

    it('serveur éteint : connexion refusée', async () => {
      const res = await testConnection({
        transport: 'http',
        command: null,
        args: [],
        url: 'http://127.0.0.1:1/mcp',
        env: {},
        headers: {},
      });
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/refusée|n'écoute pas|fetch failed/i);
    });
  });

  it('via le registre : résultat conservé (statut, outils) et invalidé par une modification', async () => {
    const a = await registry.add(stdio());
    const { server, result } = await registry.test(a.id);
    expect(result.ok).toBe(true);
    expect(server.lastTest?.tools).toHaveLength(3);
    expect(registry.list()[0]?.lastTest?.ok).toBe(true);
    const u = await registry.update(a.id, { args: [SERVER, '--name', 'x'] });
    expect(u.lastTest).toBeNull();
  });

  it('valeur secrète manquante : erreur claire sans lancer le serveur', async () => {
    const a = await registry.add(stdio({ env: { K: 'kkkk-1234' } }));
    await secrets.delete(`mcp:${a.id}:env:K`);
    const { result } = await registry.test(a.id);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('K');
  });
});

describe('injection dans les sessions', () => {
  it('SessionManager : mcpServers résolus transmis à l’adaptateur au démarrage ET à la reprise ; avertissements visibles', async () => {
    const p = mkProject('proj');
    const ok = await registry.add(
      stdio({ name: 'ok', enabledGlobal: true, env: { TOKEN: 'tok-abcdef-123' } }),
    );
    const bad = await registry.add(
      stdio({ name: 'casse', enabledGlobal: true, env: { TOKEN: 'tok-zzzzzz-999' } }),
    );
    await secrets.delete(`mcp:${bad.id}:env:TOKEN`);
    const starts: Array<Record<string, unknown> | undefined> = [];
    const fake = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const spy = {
      engine: 'fake' as const,
      capabilities: CLAUDE_CAPABILITIES,
      start: (
        o: Parameters<FakeAdapter['start']>[0],
        sink: Parameters<FakeAdapter['start']>[1],
      ) => {
        starts.push(o.mcpServers);
        return fake.start(o, sink);
      },
    };
    const mgr = new SessionManager(repo, { fake: spy }, silentLogger, { mcp: registry });
    const events: string[] = [];
    mgr.subscribe((e) => e.type === 'mcp.status' && events.push(JSON.stringify(e)));
    const s = mgr.create({
      kind: 'code',
      engine: 'fake',
      cwd: p.path,
      projectId: p.id,
      permissionMode: 'default',
    });
    await mgr.prepareMcp(s.id);
    mgr.send(s.id, 'bonjour');
    await waitFor(() => repo.getSession(s.id)?.status === 'idle', 5000, 'tour terminé');
    expect(Object.keys(starts[0] ?? {})).toEqual(['ok']);
    expect(starts[0]?.['ok']).toMatchObject({ env: { TOKEN: 'tok-abcdef-123' } });
    const joined = events.join('\n');
    expect(joined).toContain('"skipped"');
    expect(joined).toContain('"connected"');
    expect(joined).not.toContain('tok-abcdef-123');

    // Reprise : nouvelle instance d'adaptateur, mêmes serveurs
    await mgr.close(s.id);
    await mgr.prepareMcp(s.id);
    mgr.resume(s.id);
    expect(Object.keys(starts[1] ?? {})).toEqual(['ok']);
    await mgr.shutdown();
    expect(ok.name).toBe('ok');
  });

  it('un résolveur défaillant ne bloque pas la session', async () => {
    const p = mkProject('proj');
    let started = false;
    const fake = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const mgr = new SessionManager(
      repo,
      {
        fake: {
          engine: 'fake',
          capabilities: CLAUDE_CAPABILITIES,
          start: (o, sink) => {
            started = true;
            expect(o.mcpServers).toBeUndefined();
            return fake.start(o, sink);
          },
        },
      },
      silentLogger,
      { mcp: { resolveSession: () => Promise.reject(new Error('boum')) } },
    );
    const s = mgr.create({
      kind: 'code',
      engine: 'fake',
      cwd: p.path,
      projectId: p.id,
      permissionMode: 'default',
    });
    await mgr.prepareMcp(s.id);
    mgr.send(s.id, 'salut');
    expect(started).toBe(true);
    await mgr.shutdown();
  });
});

describe('masquage', () => {
  it('redactSecrets ignore les valeurs trop courtes et masque toutes les occurrences', () => {
    expect(redactSecrets('a=SECRET b=SECRET c=xy', ['SECRET', 'xy', ''])).toBe(
      'a=•••• b=•••• c=xy',
    );
  });

  it('le dossier du projet de test existe pour les cas ci-dessus', () => {
    expect(existsSync(root)).toBe(true);
  });
});
