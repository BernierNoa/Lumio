import { CLAUDE_CAPABILITIES } from '../src/adapter';
import { DEFAULT_SETTINGS } from '@lumio/protocol';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AdapterStartOptions } from '../src/adapter';
import { ClaudeAdapter } from '../src/adapters/claude';
import { FakeAdapter } from '../src/adapters/fake';
import { checkClaude, findClaudeBinary, type Runner } from '../src/claude-check';
import { classifyError } from '../src/errors';
import { ProjectService } from '../src/project-service';
import { SessionManager } from '../src/session-manager';
import { SettingsService } from '../src/settings';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { CORE_VERSION } from '../src/version';
import { fixture, waitFor } from './helpers';

let storage: Storage;
let repo: Repo;
let root: string;
let settings: SettingsService;
let manager: SessionManager;
let projects: ProjectService;
const starts: AdapterStartOptions[] = [];

beforeEach(() => {
  storage = openStorage(':memory:');
  repo = new Repo(storage.db);
  root = mkdtempSync(path.join(tmpdir(), 'lumio-set-'));
  settings = new SettingsService(repo);
  const fake = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
  starts.length = 0;
  manager = new SessionManager(
    repo,
    {
      fake: {
        engine: 'fake',
        capabilities: CLAUDE_CAPABILITIES,
        start: (o, sink) => {
          starts.push(o);
          return fake.start(o, sink);
        },
      },
    },
    undefined,
    { claude: (id) => settings.effective(id ? repo.getProject(id) : undefined) },
  );
  projects = new ProjectService(repo, manager, settings);
});
afterEach(async () => {
  await manager.shutdown();
  storage.close();
  rmSync(root, { recursive: true, force: true });
});

const mk = (name: string) => {
  const p = path.join(root, name);
  mkdirSync(p, { recursive: true });
  return projects.add(p);
};
async function startSession(projectId: string, cwd: string) {
  const s = manager.create({
    kind: 'code',
    engine: 'fake',
    cwd,
    projectId,
    permissionMode: 'default',
  });
  manager.send(s.id, 'salut');
  await waitFor(() => repo.getSession(s.id)?.status === 'idle', 5000, 'tour');
  return starts.at(-1)!;
}

describe('réglages globaux et surcharges par projet', () => {
  it('défauts, validation, persistance', () => {
    expect(settings.get()).toEqual(DEFAULT_SETTINGS);
    expect(
      settings.update({ defaultPermissionMode: 'plan', includeAccountConnectors: true }),
    ).toMatchObject({
      defaultPermissionMode: 'plan',
      includeAccountConnectors: true,
      useClaudeSettings: false,
    });
    expect(new SettingsService(repo).get().defaultPermissionMode).toBe('plan');
    repo.setSetting('defaultModel', 12345); // valeur invalide en base : le défaut s'applique
    expect(settings.get().defaultModel).toBe(DEFAULT_SETTINGS.defaultModel);
    expect(settings.update({ theme: 'aurora' }).theme).toBe('aurora');
    expect(new SettingsService(repo).get().theme).toBe('aurora');
    expect(settings.update({ theme: 'system' }).theme).toBe('system');
    repo.setSetting('theme', 'inexistant'); // valeur invalide : repli sur le défaut
    expect(settings.get().theme).toBe(DEFAULT_SETTINGS.theme);
    repo.setSetting('theme', 'obsidian'); // ancien thème supprimé : repli propre sur le défaut
    expect(settings.get().theme).toBe(DEFAULT_SETTINGS.theme);
    expect(settings.update({ ollamaUrl: 'http://127.0.0.1:11435' }).ollamaUrl).toBe(
      'http://127.0.0.1:11435',
    );
    repo.setSetting('ollamaUrl', 'not-a-url');
    expect(settings.get().ollamaUrl).toBe(DEFAULT_SETTINGS.ollamaUrl);
    // Rétrocompatibilité : une base antérieure sans clé `ollama` reçoit les défauts Zod
    repo.setSetting('enabledProviders', { claude: true, codex: false, agy: true });
    expect(settings.get().enabledProviders).toEqual({
      claude: true,
      codex: false,
      agy: true,
      ollama: true,
      opencode: true,
      deepseek: true,
    });
    repo.setSetting('customModels', { claude: ['claude-sonnet-5-5'], codex: ['gpt-5.4'], agy: [] });
    expect(settings.get().customModels.ollama).toEqual([]);
    // Filtres OpenCode : Go et gratuits par défaut, API masquée, persistance vérifiée
    expect(settings.get().opencodeModels).toEqual({
      go: true,
      free: true,
      api: false,
      other: false,
    });
    expect(
      settings.update({ opencodeModels: { go: true, free: false, api: true, other: false } })
        .opencodeModels,
    ).toEqual({ go: true, free: false, api: true, other: false });
    expect(new SettingsService(repo).get().opencodeModels).toEqual({
      go: true,
      free: false,
      api: true,
      other: false,
    });
  });

  it('effectif = surcharge du projet, sinon global (dans les deux sens)', () => {
    const p = mk('p');
    expect(p).toMatchObject({
      claudeSettings: 'inherit',
      connectors: 'inherit',
      includeConnectors: false,
      useClaudeSettings: false,
    });
    settings.update({ includeAccountConnectors: true, useClaudeSettings: true });
    expect(projects.list()[0]).toMatchObject({ includeConnectors: true, useClaudeSettings: true });
    expect(projects.update(p.id, { connectors: 'off', claudeSettings: 'off' })).toMatchObject({
      connectors: 'off',
      includeConnectors: false,
      claudeSettings: 'off',
      useClaudeSettings: false,
    });
    settings.update({ includeAccountConnectors: false, useClaudeSettings: false });
    expect(projects.update(p.id, { connectors: 'on', claudeSettings: 'on' })).toMatchObject({
      includeConnectors: true,
      useClaudeSettings: true,
    });
    expect(
      projects.update(p.id, { connectors: 'inherit', claudeSettings: 'inherit' }),
    ).toMatchObject({
      includeConnectors: false,
      useClaudeSettings: false,
    });
    // ancien booléen de la Phase 4
    expect(projects.update(p.id, { useClaudeSettings: true }).claudeSettings).toBe('on');
    expect(projects.update(p.id, { useClaudeSettings: false }).claudeSettings).toBe('inherit');
  });

  it('les sessions reçoivent les valeurs effectives (hermétique par défaut)', async () => {
    const p = mk('p');
    let o = await startSession(p.id, p.path);
    expect(o).toMatchObject({ includeConnectors: false, useClaudeSettings: false });
    settings.update({ includeAccountConnectors: true });
    o = await startSession(p.id, p.path);
    expect(o.includeConnectors).toBe(true);
    projects.update(p.id, { connectors: 'off' });
    o = await startSession(p.id, p.path);
    expect(o.includeConnectors).toBe(false);
  });
});

describe('sessions MCP hermétiques (strictMcpConfig)', () => {
  const run = async (start: Partial<AdapterStartOptions>) => {
    const seen: Array<Record<string, unknown>> = [];
    const queryFn = ((args: { options: Record<string, unknown> }) => {
      seen.push(args.options);
      async function* gen() {
        yield {
          type: 'system',
          subtype: 'init',
          session_id: 's',
          mcp_servers: [
            { name: 'mien', status: 'connected' },
            { name: 'claude.ai Github', status: 'connected' },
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
        ...start,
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
    await session.close();
    return {
      options: seen[0]!,
      status: events.find((e) => e.type === 'mcp.status') as unknown as {
        servers: Array<{ name: string }>;
      },
    };
  };

  it('par défaut : strictMcpConfig actif, seuls les serveurs du registre sont rapportés', async () => {
    const { options, status } = await run({});
    expect(options['strictMcpConfig']).toBe(true);
    expect(status.servers.map((s) => s.name)).toEqual(['mien']);
  });

  it('connecteurs du compte inclus : strictMcpConfig désactivé, tout est rapporté', async () => {
    const { options, status } = await run({ includeConnectors: true });
    expect(options['strictMcpConfig']).toBe(false);
    expect(status.servers.map((s) => s.name)).toEqual(['mien', 'claude.ai Github']);
  });

  it('les réglages Claude Code hérités ne changent PAS le caractère hermétique', async () => {
    const { options } = await run({ useClaudeSettings: true });
    expect(options['strictMcpConfig']).toBe(true);
    expect(options['settingSources']).toEqual(['user', 'project', 'local']);
  });
});

describe('claude.check : constat sans lire d’identifiants', () => {
  const runner =
    (out: Record<string, { stdout: string; code?: number | null; error?: string }>): Runner =>
    (_file, args) =>
      Promise.resolve({ code: 0, ...(out[args[0]!] ?? { stdout: '' }) });

  it('connecté / non connecté / introuvable / illisible', async () => {
    const identity = JSON.stringify({
      loggedIn: true,
      email: 'moi@example.com',
      authMethod: 'claude.ai',
      token: 'CANARI-TOKEN',
    });
    const ok = await checkClaude({
      binary: 'x',
      runner: runner({
        '--version': { stdout: '2.1.9 (Claude Code)' },
        auth: { stdout: identity },
      }),
    });
    expect(ok).toEqual({ state: 'ok', version: '2.1.9' });
    expect(JSON.stringify(ok)).not.toMatch(/moi@example|CANARI/); // rien du compte ne sort
    const out = await checkClaude({
      binary: 'x',
      runner: runner({ '--version': { stdout: '2.1.9' }, auth: { stdout: '{"loggedIn": false}' } }),
    });
    expect(out.state).toBe('not_logged_in');
    expect(
      (
        await checkClaude({
          binary: 'x',
          runner: runner({ '--version': { stdout: '', error: 'ENOENT' } }),
        })
      ).state,
    ).toBe('not_found');
    expect(
      (
        await checkClaude({
          binary: 'x',
          runner: runner({ '--version': { stdout: '2.1.9' }, auth: { stdout: 'pas du json' } }),
        })
      ).state,
    ).toBe('error');
  });

  it('localise le binaire du SDK (paquet natif de la plateforme)', () => {
    const bin = findClaudeBinary();
    expect(bin.endsWith('claude') || bin.endsWith('claude.exe')).toBe(true);
  });
});

describe('classification des erreurs', () => {
  it.each([
    ['Claude AI usage limit reached|1700000000', 'rate_limit'],
    ['429 Too Many Requests', 'rate_limit'],
    ['getaddrinfo ENOTFOUND api.anthropic.com', 'network'],
    ['fetch failed', 'network'],
    ['Invalid API key · Please run /login', 'auth_required'],
    ['spawn claude ENOENT', 'claude_not_found'],
    ['spawn agy ENOENT', 'agy_not_found'],
    ['spawn C:\\Tools\\codex.cmd ENOENT', 'codex_not_found'],
    ['autre chose', undefined],
  ] as const)('%s → %s', (msg, code) => {
    expect(classifyError(msg)).toBe(code);
  });
  it('binaire absent sans nom : le moteur de la session', () => {
    expect(classifyError('ENOENT', 'agy')).toBe('agy_not_found');
    expect(classifyError('ENOENT', 'claude')).toBe('claude_not_found');
    expect(classifyError('ECONNREFUSED 127.0.0.1:11434', 'ollama')).toBe('ollama_unavailable');
  });
});

describe('version du cœur', () => {
  it('alignée sur package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version: string;
    };
    expect(CORE_VERSION).toBe(pkg.version);
  });
});
