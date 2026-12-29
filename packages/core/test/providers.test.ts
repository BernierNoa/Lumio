import { ProtocolError } from '@lumio/protocol';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { AGY_CAPABILITIES, CLAUDE_CAPABILITIES, CODEX_CAPABILITIES } from '../src/adapter';
import { AgyAdapter } from '../src/adapters/agy';
import { AgyEventMapper, agyConversationIdOf } from '../src/adapters/agy-mapper';
import { SdkEventMapper } from '../src/adapters/claude-mapper';
import { ClaudeAdapter } from '../src/adapters/claude';
import { CodexAdapter } from '../src/adapters/codex';
import { CodexEventMapper, codexThreadIdOf } from '../src/adapters/codex-mapper';
import { FakeAdapter, loadFixture } from '../src/adapters/fake';
import { prepareAgyMcp, prepareCodexMcp } from '../src/mcp/provider-config';
import { checkAgy, checkAllProviders, checkCodex, parseAgyModels } from '../src/providers-check';
import { SessionManager } from '../src/session-manager';
import { openStorage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';

const fixturePath = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('mappers multi-fournisseurs (fixtures)', () => {
  it('mappe la fixture Codex JSONL vers @lumio/protocol', () => {
    const lines = loadFixture(fixturePath('codex-stream.jsonl'));
    const mapper = new CodexEventMapper(['SUPER_SECRET_123']);
    let threadId: string | null = null;
    const events = lines.flatMap((l) => {
      threadId ??= codexThreadIdOf(l);
      return mapper.map(l);
    });
    expect(threadId).toBe('01a20808-8a47-75d3-b9d2-810f88cf0be5');
    expect(events.some((e) => e.type === 'message.delta')).toBe(true);
    expect(events.some((e) => e.type === 'message.completed')).toBe(true);
    expect(events.filter((e) => e.type === 'tool.call').map((e) => e.name)).toEqual([
      'FileChange',
      'Bash',
    ]);
    expect(events.filter((e) => e.type === 'tool.result')).toHaveLength(2);
    const done = events.find((e) => e.type === 'turn.completed');
    expect(done).toMatchObject({
      type: 'turn.completed',
      reason: 'completed',
      usage: { inputTokens: 13270, outputTokens: 42, cacheReadTokens: 10752 },
    });

    // Redaction des secrets
    const redacted = mapper.map({
      type: 'item.completed',
      item: { id: 'x', type: 'agent_message', text: 'token=SUPER_SECRET_123' },
    });
    expect(JSON.stringify(redacted)).not.toContain('SUPER_SECRET_123');
  });

  it('mappe la fixture Antigravity (agy) JSONL vers @lumio/protocol', () => {
    const lines = loadFixture(fixturePath('agy-stream.jsonl'));
    const mapper = new AgyEventMapper(['SECRET_AGY_XYZ']);
    let convId: string | null = null;
    const events = lines.flatMap((l) => {
      convId ??= agyConversationIdOf(l);
      return mapper.map(l);
    });
    expect(convId).toBe('3653779a-41f9-4c14-ad74-924cfef25116');
    expect(events.filter((e) => e.type === 'message.delta')).toHaveLength(2);
    const completed = events.find((e) => e.type === 'message.completed');
    expect(completed?.type === 'message.completed' && completed.text).toContain('Fichier créé');
    expect(events.filter((e) => e.type === 'tool.call')[0]).toMatchObject({
      type: 'tool.call',
      name: 'write_file',
    });
    expect(events.filter((e) => e.type === 'tool.result')[0]).toMatchObject({
      type: 'tool.result',
      output: 'ok',
      isError: false,
    });
    const done = events.find((e) => e.type === 'turn.completed');
    expect(done).toMatchObject({
      type: 'turn.completed',
      reason: 'completed',
      durationMs: 2400,
      model: 'gemini-3.8-flash-low',
      usage: { inputTokens: 13291, outputTokens: 123, cacheReadTokens: 13726 },
    });

    const errEvents = mapper.map({
      event: 'result',
      result: { status: 'ERROR', error: 'leak SECRET_AGY_XYZ', duration_seconds: 0.1 },
    });
    expect(JSON.stringify(errEvents)).not.toContain('SECRET_AGY_XYZ');
    expect(errEvents.some((e) => e.type === 'turn.completed' && e.reason === 'error')).toBe(true);
  });

  it('mappe les événements rate.limit et le modèle dans Claude, Codex et Antigravity', () => {
    const claude = new SdkEventMapper();
    claude.map({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ok' }] },
    });
    const claudeDone = claude
      .map({ type: 'result', subtype: 'success', is_error: false, duration_ms: 10 })
      .find((e) => e.type === 'turn.completed');
    expect(claudeDone).toMatchObject({ type: 'turn.completed', model: 'claude-opus-5-5' });

    const codex = new CodexEventMapper();
    const codexLimits = codex.map({
      type: 'event_msg',
      payload: {
        type: 'token_count',
        rate_limits: {
          primary: { used_percent: 33, window_minutes: 300, resets_at: 1_800_000_000 },
          secondary: { used_percent: 12, window_minutes: 10080, resets_at: 1_800_500_000 },
        },
      },
    });
    expect(codexLimits).toEqual([
      {
        type: 'rate.limit',
        status: 'allowed',
        windows: [
          {
            window: 'five_hour',
            utilization: 0.33,
            resetsAt: 1_800_000_000_000,
            status: 'allowed',
          },
          {
            window: 'seven_day',
            utilization: 0.12,
            resetsAt: 1_800_500_000_000,
            status: 'allowed',
          },
        ],
      },
    ]);

    const agy = new AgyEventMapper();
    const agyLimits = agy.map({
      event: 'quota',
      quota: {
        five_hour: { remainingFraction: 0.2, resetsAt: 1_800_000_000_000 },
        seven_day: { used_percent: 45, resetsAt: 1_800_500_000_000 },
      },
    });
    expect(agyLimits).toHaveLength(1);
    expect(agyLimits[0]).toMatchObject({
      type: 'rate.limit',
      status: 'allowed_warning',
      windows: [
        expect.objectContaining({ window: 'five_hour', status: 'allowed_warning' }),
        expect.objectContaining({ window: 'seven_day', utilization: 0.45, status: 'allowed' }),
      ],
    });
  });
});

describe('capacités, persistance SQLite et FakeAdapter multi-fournisseurs', () => {
  it('persiste provider dans SQLite, rejoue Codex/Agy et applique switchModelMidSession', async () => {
    const storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const fakeClaude = new FakeAdapter({
      engine: 'claude',
      capabilities: CLAUDE_CAPABILITIES,
      fixture: fixturePath('fake-chat.jsonl'),
    });
    const fakeCodex = new FakeAdapter({
      engine: 'codex',
      capabilities: CODEX_CAPABILITIES,
      format: 'codex',
      fixture: fixturePath('codex-stream.jsonl'),
    });
    const fakeAgy = new FakeAdapter({
      engine: 'agy',
      capabilities: AGY_CAPABILITIES,
      format: 'agy',
      fixture: fixturePath('agy-stream.jsonl'),
    });

    const mgr = new SessionManager(repo, {
      claude: fakeClaude,
      codex: fakeCodex,
      agy: fakeAgy,
    });

    const sCodex = mgr.create({
      kind: 'chat',
      provider: 'codex',
      engine: 'codex',
      model: 'gpt-5.4',
      permissionMode: 'default',
    });
    expect(sCodex.provider).toBe('codex');
    expect(repo.getSession(sCodex.id)?.provider).toBe('codex');

    const sAgy = mgr.create({
      kind: 'chat',
      provider: 'agy',
      engine: 'agy',
      model: 'gemini-3.8-flash-low',
      permissionMode: 'default',
    });
    expect(sAgy.provider).toBe('agy');

    // Envoie un tour sur Codex et Agy via FakeAdapter
    let codexModel: string | undefined;
    const codexDone = new Promise<void>((resolve) => {
      const off = mgr.subscribe((e) => {
        if (e.sessionId === sCodex.id && e.type === 'turn.completed') {
          codexModel = e.model;
          off();
          resolve();
        }
      });
    });
    mgr.send(sCodex.id, 'test codex');
    await codexDone;
    // SessionManager complète `turn.completed.model` depuis `session.model` si l'adaptateur ne l'annonce pas.
    expect(codexModel).toBe('gpt-5.4');

    // Codex autorise le changement de modèle entre deux tours
    await expect(mgr.setModel(sCodex.id, 'gpt-5.4-mini')).resolves.toBeUndefined();

    // Agy démarre et refuse le changement de modèle en cours de session (capacité déclarée false)
    const agyDone = new Promise<void>((resolve) => {
      const off = mgr.subscribe((e) => {
        if (e.sessionId === sAgy.id && e.type === 'turn.completed') {
          off();
          resolve();
        }
      });
    });
    mgr.send(sAgy.id, 'test agy');
    await agyDone;

    await expect(mgr.setModel(sAgy.id, 'gemini-4-neon-high')).rejects.toBeInstanceOf(ProtocolError);

    await mgr.close(sCodex.id);
    await mgr.close(sAgy.id);
    storage.close();
  });
});

describe('injection MCP par adaptateur et nettoyage des secrets temporaires', () => {
  it('Codex : aucun secret dans argv, secrets uniquement dans extraEnv, dossier supprimé au cleanup', () => {
    const secret = 'TOP_SECRET_CODEX_VALUE_999';
    const prep = prepareCodexMcp({
      demo: {
        type: 'stdio',
        command: '/usr/bin/node',
        args: ['srv.js'],
        env: { API_TOKEN: secret },
      },
      remote: {
        type: 'http',
        url: 'https://example.test/mcp',
        headers: { Authorization: `Bearer ${secret}` },
      },
    });
    expect(existsSync(prep.dir)).toBe(true);
    expect(prep.configArgs.join(' ')).not.toContain(secret);
    expect(Object.values(prep.extraEnv).join(' ')).toContain(secret);
    prep.cleanup();
    expect(existsSync(prep.dir)).toBe(false);
  });

  it('Antigravity : génère mcp_config.json + permissions.allow en 0700/0600 et nettoie tout au cleanup', () => {
    const secret = 'TOP_SECRET_AGY_VALUE_888';
    const prep = prepareAgyMcp({
      lumio_test: {
        type: 'stdio',
        command: '/usr/bin/node',
        args: ['srv.js'],
        env: { MY_KEY: secret },
      },
    });
    expect(existsSync(prep.mcpConfigPath)).toBe(true);
    expect(existsSync(prep.settingsPath)).toBe(true);
    if (process.platform !== 'win32') {
      expect(statSync(prep.dir).mode & 0o777).toBe(0o700);
      expect(statSync(prep.mcpConfigPath).mode & 0o777).toBe(0o600);
    }
    const settingsJson = JSON.parse(readFileSync(prep.settingsPath, 'utf8')) as {
      permissions: { allow: string[] };
    };
    expect(settingsJson.permissions.allow).toContain('mcp(lumio_lumio_test/*)');
    const denied = prepareAgyMcp({}, ['command(*)']);
    const deniedJson = JSON.parse(readFileSync(denied.settingsPath, 'utf8')) as {
      permissions: { deny?: string[] };
    };
    expect(deniedJson.permissions.deny).toEqual(['command(*)']);
    denied.cleanup();
    expect(prep.mcpConfigPath).toBe(
      join(prep.dir, '.agents', 'plugins', 'lumio', 'mcp_config.json'),
    );
    expect(existsSync(join(prep.dir, '.agents', 'plugins', 'lumio', 'plugin.json'))).toBe(true);
    prep.cleanup();
    expect(existsSync(prep.dir)).toBe(false);
    expect(existsSync(prep.mcpConfigPath)).toBe(false);
  });
});

describe('vérification d’état des CLI (sans lire de jeton)', () => {
  it('parse la sortie de agy models', () => {
    const out =
      'Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\ngemini-3.8-flash-low\tGemini 3.8 Flash (Low)\n';
    expect(parseAgyModels(out)).toEqual([
      { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
      { id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' },
    ]);
  });

  it('détecte connecté / non connecté / introuvable pour Codex et Agy', async () => {
    const okCodex = await checkCodex({
      runner: async (_bin, args) =>
        args[0] === '--version'
          ? { stdout: 'codex-cli 0.171.0\n', code: 0 }
          : { stdout: 'Logged in using ChatGPT\n', code: 0 },
    });
    expect(okCodex.state).toBe('ok');
    expect(okCodex.version).toBe('0.171.0');

    const missingAgy = await checkAgy({
      runner: async () => ({ stdout: '', code: null, error: 'ENOENT' }),
    });
    expect(missingAgy.state).toBe('not_found');

    const all = await checkAllProviders({
      claudeCheck: async () => ({ state: 'ok', version: '2.1.329' }),
      runner: async (bin, args) => {
        if (bin.includes('codex')) {
          return args[0] === '--version'
            ? { stdout: 'codex-cli 0.171.0\n', code: 0 }
            : { stdout: 'Not logged in\n', code: 1 };
        }
        return args[0] === '--version'
          ? { stdout: '1.5.15\n', code: 0 }
          : { stdout: 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)\n', code: 0 };
      },
    });
    expect(all.map((p) => [p.provider, p.state])).toEqual([
      ['claude', 'ok'],
      ['codex', 'not_logged_in'],
      ['agy', 'ok'],
      ['opencode', 'error'],
      ['deepseek', 'not_logged_in'],
    ]);

    const allWithOllama = await checkAllProviders({
      includeOllama: true,
      ollamaUrl: 'http://127.0.0.1:11434',
      claudeCheck: async () => ({ state: 'ok', version: '2.1.329' }),
      runner: async (bin, args) => {
        if (bin.includes('codex')) {
          return args[0] === '--version'
            ? { stdout: 'codex-cli 0.171.0\n', code: 0 }
            : { stdout: 'Logged in using ChatGPT\n', code: 0 };
        }
        return args[0] === '--version'
          ? { stdout: '1.5.15\n', code: 0 }
          : { stdout: 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)\n', code: 0 };
      },
      fetchFn: async (input) => {
        const url = String(input);
        if (url.endsWith('/api/version')) {
          return new Response(JSON.stringify({ version: '0.6.5' }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            models: [{ name: 'llama3.2:latest', details: { parameter_size: '3.2B' } }],
          }),
          { status: 200 },
        );
      },
    });
    expect(allWithOllama.map((p) => [p.provider, p.state])).toEqual([
      ['claude', 'ok'],
      ['codex', 'ok'],
      ['agy', 'ok'],
      ['ollama', 'ok'],
      ['opencode', 'error'],
      ['deepseek', 'not_logged_in'],
    ]);
  });
});

// Tests réels (désactivés par défaut ; activés par LUMIO_E2E_CODEX=1 / LUMIO_E2E_AGY=1)
describe.skipIf(process.env['LUMIO_E2E_CODEX'] !== '1')('Codex réel (LUMIO_E2E_CODEX=1)', () => {
  it('effectue un tour réel via CodexAdapter', async () => {
    const dir = join(tmpdir(), `lumio-real-codex-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    tempDirs.push(dir);
    const adapter = new CodexAdapter();
    const events: unknown[] = [];
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));
    const sess = adapter.start(
      { cwd: dir, permissionMode: 'plan', restrictTools: true },
      {
        emit: (e) => {
          events.push(e);
          if (e.type === 'turn.completed') resolveDone();
        },
        setEngineSessionId: () => undefined,
        crash: () => resolveDone(),
      },
    );
    sess.send('Reply with exactly one word: pong');
    await done;
    await sess.close();
    expect(JSON.stringify(events).toLowerCase()).toContain('pong');
  }, 60_000);
});

describe.skipIf(process.platform === 'win32')('Antigravity : outil refusé en headless', () => {
  it('relance le modèle avec l’erreur au lieu d’arrêter le tour', async () => {
    const adapter = new AgyAdapter({ binary: fixturePath('fake-agy-deny.mjs') });
    const events: Array<{ type: string } & Record<string, unknown>> = [];
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));
    const sess = adapter.start(
      { cwd: tmpdir(), permissionMode: 'default' },
      {
        emit: (e) => {
          events.push(e as never);
          if (e.type === 'turn.completed') resolveDone();
        },
        setEngineSessionId: () => undefined,
        crash: () => resolveDone(),
      },
    );
    sess.send('Fais ta mission');
    await done;
    await sess.close();
    expect(events.filter((e) => e.type === 'turn.completed')).toHaveLength(1);
    expect(events.some((e) => e.type === 'tool.result' && e['isError'] === true)).toBe(true);
    expect(JSON.stringify(events)).toContain('RELANCE-OK');
  }, 20_000);
});

describe.skipIf(process.env['LUMIO_E2E_AGY'] !== '1')('Antigravity réel (LUMIO_E2E_AGY=1)', () => {
  it('effectue un tour réel via AgyAdapter', async () => {
    const dir = join(tmpdir(), `lumio-real-agy-${Date.now()}`);
    mkdirSync(dir, { recursive: true });
    tempDirs.push(dir);
    const adapter = new AgyAdapter();
    const events: unknown[] = [];
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));
    const sess = adapter.start(
      { cwd: dir, permissionMode: 'plan', model: 'gemini-3.8-flash-low', restrictTools: true },
      {
        emit: (e) => {
          events.push(e);
          if (e.type === 'turn.completed') resolveDone();
        },
        setEngineSessionId: () => undefined,
        crash: () => resolveDone(),
      },
    );
    sess.send('Reply with exactly one word: pong');
    await done;
    await sess.close();
    expect(JSON.stringify(events).toLowerCase()).toContain('pong');
  }, 60_000);
});

describe('ClaudeAdapter et CodexAdapter (optimisations de latence)', () => {
  it('ClaudeAdapter passe thinking disabled + effort low quand fast: true, et setFast(false) appelle setMaxThinkingTokens(null)', async () => {
    const seenOpts: Array<Record<string, unknown>> = [];
    const maxThinkingCalls: Array<number | null> = [];
    const adapter = new ClaudeAdapter({
      queryFn: ((args: { options?: Record<string, unknown> }) => {
        seenOpts.push(args.options ?? {});
        const gen = (async function* () {
          yield {
            type: 'result',
            subtype: 'success',
            is_error: false,
            duration_ms: 10,
            total_cost_usd: 0,
            usage: { input_tokens: 1, output_tokens: 1 },
          };
        })();
        return Object.assign(gen, {
          interrupt: async () => undefined,
          setPermissionMode: async () => undefined,
          setModel: async () => undefined,
          setMaxThinkingTokens: async (n: number | null) => {
            maxThinkingCalls.push(n);
          },
          applyFlagSettings: async () => undefined,
        });
      }) as never,
    });

    const sess = adapter.start(
      {
        cwd: '/tmp',
        permissionMode: 'default',
        fast: true,
      },
      {
        emit: () => undefined,
        setEngineSessionId: () => undefined,
        crash: () => undefined,
      },
    );

    sess.send('Salut');
    await new Promise((r) => setTimeout(r, 20));
    expect(seenOpts[0]?.['thinking']).toEqual({ type: 'disabled' });
    expect(seenOpts[0]?.['effort']).toBe('low');

    await sess.setFast?.(false);
    expect(maxThinkingCalls).toContain(null);
    await sess.close();
  });

  it.skipIf(process.platform === 'win32')(
    'CodexAdapter passe model_reasoning_effort="low" quand fast: true et omet mcp_servers.* quand mcpScope: none',
    async () => {
      const dir = join(tmpdir(), `lumio-codex-fast-${Date.now()}`);
      mkdirSync(dir, { recursive: true });
      tempDirs.push(dir);
      const outPath = join(dir, 'args.json');
      const binPath = join(dir, 'fake-codex.sh');
      const { writeFileSync, chmodSync } = await import('node:fs');
      writeFileSync(
        binPath,
        `#!/bin/sh
${JSON.stringify(process.execPath)} -e '
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(outPath)}, JSON.stringify(process.argv.slice(1)));
console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }));
' "$@"
`,
      );
      chmodSync(binPath, 0o755);

      const adapter = new CodexAdapter({ binary: binPath });
      let done!: () => void;
      const p = new Promise<void>((r) => (done = r));
      const sess = adapter.start(
        {
          cwd: dir,
          permissionMode: 'default',
          fast: true,
          mcpServers: {
            lumio_lumy: { type: 'http', url: 'http://127.0.0.1:1/mcp', headers: {} },
          },
        },
        {
          emit: (e) => {
            if (e.type === 'turn.completed') done();
          },
          setEngineSessionId: () => undefined,
          crash: () => done(),
        },
      );
      sess.send('Salut', undefined, { mcpScope: 'none' });
      await p;
      await sess.close();

      const argv = JSON.parse(readFileSync(outPath, 'utf8')) as string[];
      expect(argv).toContain('model_reasoning_effort="low"');
      expect(argv.some((a) => a.includes('mcp_servers.'))).toBe(false);
    },
  );
});
