import { decodeServerMessage, type AgentEventDraft, type ServerMessage } from '@lumio/protocol';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { silentLogger } from '../src/logger';
import { startCore, type CoreHandle } from '../src/server';
import { OpenCodeAdapter, openCodeMcpConfig, qualifyModel } from '../src/adapters/opencode';
import { OpenCodeEventMapper, opencodeSessionIdOf } from '../src/adapters/opencode-mapper';
import { classifyError } from '../src/errors';
import { checkDeepseek, checkOpencode, parseOpencodeModels } from '../src/providers-check';
import {
  DEEPSEEK_SECRET_KEY,
  OPENCODE_SECRET_KEY,
  OPENCODE_VERSION,
  ProviderSetup,
  extractFromTar,
  opencodePlatformPackage,
  verifyIntegrity,
} from '../src/provider-setup';
import { MemorySecretStore } from '../src/secrets';
import { fixture, waitFor } from './helpers';

const lines = (name: string) =>
  readFileSync(fixture(name), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as unknown);

/** Archive tar minimale (un fichier) pour tester l'extraction sans dépendance. */
function tarOf(path: string, content: Buffer): Buffer {
  const header = Buffer.alloc(512);
  header.write(path, 0, 'utf8');
  header.write('0000755\0', 100);
  header.write(content.length.toString(8).padStart(11, '0') + '\0', 124);
  header.write('0', 156);
  const padded = Buffer.alloc(Math.ceil(content.length / 512) * 512);
  content.copy(padded);
  return Buffer.concat([header, padded, Buffer.alloc(1024)]);
}

describe('OpenCodeEventMapper (flux réel de `opencode run --format json`)', () => {
  it('traduit outil + texte + fin de tour avec les jetons cumulés', () => {
    const mapper = new OpenCodeEventMapper([], 'opencode/big-pickle');
    const out: AgentEventDraft[] = lines('opencode-stream.jsonl').flatMap((l) => mapper.map(l));
    const types = out.map((e) => e.type);
    expect(types).toEqual([
      'tool.call',
      'tool.result',
      'message.delta',
      'message.completed',
      'turn.completed',
    ]);
    const call = out[0] as Extract<AgentEventDraft, { type: 'tool.call' }>;
    expect(call.name).toBe('Read');
    expect(call.input).toHaveProperty('file_path');
    const done = out.at(-1) as Extract<AgentEventDraft, { type: 'turn.completed' }>;
    expect(done).toMatchObject({ reason: 'completed', model: 'opencode/big-pickle' });
    expect(done.usage?.inputTokens).toBeGreaterThan(0);
    expect(mapper.finished).toBe(true);
  });

  it('une erreur d’API clôt le tour en erreur et masque les secrets', () => {
    const mapper = new OpenCodeEventMapper(['fake']);
    const out = lines('opencode-error.jsonl').flatMap((l) => mapper.map(l));
    expect(out[0]).toMatchObject({ type: 'error', code: 'opencode_error' });
    expect(JSON.stringify(out[0])).not.toMatch(/\bfake\b/);
    expect(out[1]).toMatchObject({ type: 'turn.completed', reason: 'error' });
  });

  it('extrait l’identifiant de session', () => {
    expect(opencodeSessionIdOf(lines('opencode-stream.jsonl')[0])).toMatch(/^ses_/);
    expect(opencodeSessionIdOf({ type: 'x' })).toBeNull();
  });

  it('repli sur le raisonnement si le modèle ne produit aucun bloc text final', () => {
    const mapper = new OpenCodeEventMapper(['secret-val'], 'opencode/mimo-v2.6-flash-free');
    const out = [
      { type: 'step_start', part: {} },
      { type: 'reasoning', part: { text: 'Voici les améliorations concrètes (secret-val).' } },
      { type: 'step_finish', part: { reason: 'stop', tokens: { input: 100, output: 50 }, cost: 0 } },
    ].flatMap((l) => mapper.map(l));
    expect(out.map((e) => e.type)).toEqual(['message.delta', 'message.completed', 'turn.completed']);
    const msg = out[1] as Extract<AgentEventDraft, { type: 'message.completed' }>;
    expect(msg.text).toContain('Voici les améliorations concrètes');
    expect(msg.text).not.toContain('secret-val');
    expect(out[2]).toMatchObject({ reason: 'completed', model: 'opencode/mimo-v2.6-flash-free' });
  });

  it('n’affiche pas le raisonnement quand une réponse texte normale existe, et signale un tour vide', () => {
    const mapper = new OpenCodeEventMapper([], 'opencode/mimo-v2.6-flash-free');
    const normal = [
      { type: 'step_start', part: {} },
      { type: 'reasoning', part: { text: 'Réflexion interne' } },
      { type: 'text', part: { id: 'p1', text: 'Réponse normale' } },
      { type: 'step_finish', part: { reason: 'stop', tokens: { input: 10, output: 5 }, cost: 0 } },
    ].flatMap((l) => mapper.map(l));
    expect(normal.map((e) => e.type)).toEqual(['message.delta', 'message.completed', 'turn.completed']);
    expect((normal[1] as Extract<AgentEventDraft, { type: 'message.completed' }>).text).toBe(
      'Réponse normale',
    );

    // Changement de modèle + tour qui s'arrête après un outil sans aucun texte final → erreur explicite
    mapper.setModel('opencode-go/step-5');
    mapper.resetTurn();
    mapper.map({ type: 'step_start', part: {} });
    mapper.map({
      type: 'tool_use',
      part: { id: 't1', tool: 'read', state: { status: 'completed', input: {}, output: 'ok' } },
    });
    mapper.map({ type: 'step_finish', part: { reason: 'tool-calls', tokens: { input: 5, output: 2 } } });
    const ended = mapper.finish('completed');
    expect(ended).toEqual([
      expect.objectContaining({ type: 'error', code: 'opencode_empty_turn' }),
      expect.objectContaining({
        type: 'turn.completed',
        reason: 'error',
        model: 'opencode-go/step-5',
      }),
    ]);
  });
});

describe('modèles et configuration', () => {
  it('DeepSeek qualifie les modèles et a un modèle par défaut', () => {
    expect(qualifyModel('deepseek', 'deepseek-flash')).toBe('deepseek/deepseek-flash');
    expect(qualifyModel('deepseek', 'deepseek/deepseek-v4-pro')).toBe('deepseek/deepseek-v4-pro');
    expect(qualifyModel('deepseek', null)).toBe('deepseek/deepseek-v4-pro');
    expect(qualifyModel('opencode', null)).toBeNull();
  });
  it('MCP : serveurs distants et locaux', () => {
    const cfg = JSON.parse(
      openCodeMcpConfig({
        a: { type: 'http', url: 'http://127.0.0.1:1/mcp', headers: { Authorization: 'Bearer t' } },
        b: { type: 'stdio', command: 'node', args: ['x.js'], env: { K: 'v' } },
      }),
    ) as { mcp: Record<string, Record<string, unknown>> };
    expect(cfg.mcp['a']).toMatchObject({ type: 'remote', url: 'http://127.0.0.1:1/mcp' });
    expect(cfg.mcp['b']).toMatchObject({ type: 'local', command: ['node', 'x.js'] });
    expect(cfg).not.toHaveProperty('permission');

    const restricted = JSON.parse(openCodeMcpConfig({}, true)) as {
      permission?: Record<string, string>;
    };
    expect(restricted.permission).toEqual({
      bash: 'deny',
      edit: 'deny',
      write: 'deny',
      external_directory: 'deny',
      doom_loop: 'deny',
      question: 'deny',
    });
  });
  it('analyse `opencode models` (repli texte brut) avec noms lisibles et catégories', () => {
    expect(
      parseOpencodeModels('opencode/big-pickle\nwarning: x\ndeepseek/deepseek-flash\n'),
    ).toEqual([
      {
        id: 'opencode/big-pickle',
        label: 'Big Pickle',
        group: 'Modèles gratuits',
        badge: 'Gratuit',
        tier: 'free',
      },
      {
        id: 'deepseek/deepseek-flash',
        label: 'DeepSeek Flash',
        group: 'DeepSeek',
        badge: 'DeepSeek',
        tier: 'other',
      },
    ]);
  });
  it('analyse `opencode models --verbose` : Go, gratuits, API, autres comptes, efforts et tri', () => {
    const verbose = [
      'opencode/claude-opus-5-5',
      JSON.stringify(
        {
          id: 'claude-opus-5-5',
          providerID: 'opencode',
          name: 'Claude Opus 5.5',
          cost: { input: 4, output: 20 },
          variants: { low: {}, medium: {}, high: {}, xhigh: {}, max: {} },
        },
        null,
        2,
      ),
      'opencode/deepseek-v4.1-flash-free',
      JSON.stringify(
        {
          id: 'deepseek-v4.1-flash-free',
          providerID: 'opencode',
          name: 'DeepSeek V4.1 Flash Free',
          cost: { input: 0, output: 0 },
          variants: { low: {}, high: {}, max: {} },
        },
        null,
        2,
      ),
      'opencode-go/claude-haiku-5-5',
      JSON.stringify(
        {
          id: 'claude-haiku-5-5',
          providerID: 'opencode-go',
          name: 'Claude Haiku 5.5',
          cost: { input: 0.1, output: 0.5 },
          variants: { low: {}, medium: {}, high: {} },
        },
        null,
        2,
      ),
      'anthropic/claude-sonnet-4-6',
      JSON.stringify(
        {
          id: 'claude-sonnet-4-6',
          providerID: 'anthropic',
          name: 'Claude Sonnet 4.6',
          cost: { input: 3, output: 15 },
          variants: {},
        },
        null,
        2,
      ),
    ].join('\n');

    expect(parseOpencodeModels(verbose)).toEqual([
      {
        id: 'opencode-go/claude-haiku-5-5',
        label: 'Claude Haiku 5.5',
        efforts: ['low', 'medium', 'high'],
        group: 'OpenCode Go',
        badge: 'Go',
        tier: 'go',
      },
      {
        id: 'opencode/deepseek-v4.1-flash-free',
        label: 'DeepSeek V4.1 Flash',
        efforts: ['low', 'high', 'max'],
        group: 'Modèles gratuits',
        badge: 'Gratuit',
        tier: 'free',
      },
      {
        id: 'anthropic/claude-sonnet-4-6',
        label: 'Claude Sonnet 4.6',
        group: 'Anthropic',
        badge: 'Anthropic',
        tier: 'other',
      },
      {
        id: 'opencode/claude-opus-5-5',
        label: 'Claude Opus 5.5',
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        group: 'OpenCode API',
        badge: 'API',
        tier: 'api',
      },
    ]);
  });
  it('401 DeepSeek est classé « connexion requise »', () => {
    expect(classifyError('Authentication Fails, Your api key is invalid', 'deepseek')).toBe(
      'auth_required',
    );
    expect(classifyError('spawn opencode ENOENT', 'opencode')).toBe('opencode_not_found');
  });
});

describe('vérifications de connexion', () => {
  const ok = (stdout: string) => () => Promise.resolve({ stdout, code: 0 });
  it('OpenCode introuvable → installable', async () => {
    const s = await checkOpencode({
      runner: () => Promise.resolve({ stdout: '', code: null, error: 'ENOENT' }),
    });
    expect(s).toMatchObject({ state: 'not_found', canInstall: true });
  });
  it('OpenCode prêt : version et modèles dynamiques', async () => {
    const s = await checkOpencode({
      runner: (_f, args) => ok(args[0] === 'models' ? 'opencode/big-pickle\n' : '1.19.6\n')(),
    });
    expect(s).toMatchObject({ state: 'ok', version: '1.19.6' });
    expect(s.models.map((m) => m.id)).toEqual(['opencode/big-pickle']);
  });
  it('DeepSeek : sans clé → non connecté ; avec clé → modèles deepseek/', async () => {
    const runner = (_f: string, args: string[]) =>
      ok(args[0] === 'models' ? 'deepseek/deepseek-flash\nopencode/x\n' : '1.19.6')();
    expect(await checkDeepseek({ runner, hasDeepseekKey: false })).toMatchObject({
      state: 'not_logged_in',
      needsKey: true,
      hasKey: false,
    });
    const s = await checkDeepseek({ runner, hasDeepseekKey: true });
    expect(s).toMatchObject({ state: 'ok', hasKey: true });
    expect(s.models.map((m) => m.id)).toEqual(['deepseek/deepseek-flash']);
  });
});

describe('installation (ProviderSetup)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lumio-setup-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('paquet de plateforme et extraction tar', () => {
    expect(opencodePlatformPackage('win32', 'x64')).toBe('opencode-windows-x64');
    expect(opencodePlatformPackage('linux', 'arm64', false)).toBe('opencode-linux-arm64');
    expect(opencodePlatformPackage('linux', 'x64', true)).toBe('opencode-linux-x64-musl');
    expect(() => opencodePlatformPackage('freebsd', 'x64')).toThrow(/non prise en charge/);
    const bin = Buffer.from('BINAIRE');
    expect(extractFromTar(tarOf('package/bin/opencode', bin), '/bin/opencode')).toEqual(bin);
    expect(extractFromTar(tarOf('package/README', bin), '/bin/opencode')).toBeNull();
  });

  it('vérifie l’empreinte SRI', () => {
    const data = Buffer.from('abc');
    const sri = `sha512-${createHash('sha512').update(data).digest('base64')}`;
    expect(verifyIntegrity(data, sri)).toBe(true);
    expect(verifyIntegrity(Buffer.from('abd'), sri)).toBe(false);
    expect(verifyIntegrity(data, 'md5-xx')).toBe(false);
  });

  function setup(tarball: Buffer, integrity?: string, progress: string[] = []) {
    const sri = integrity ?? `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
    const base = 'https://registry.npmjs.org';
    const pkg = opencodePlatformPackage('linux', 'x64', false);
    return new ProviderSetup({
      dataDir: dir,
      secrets: new MemorySecretStore(),
      platform: 'linux',
      arch: 'x64',
      musl: false,
      onProgress: (p) => progress.push(p.phase),
      fetchFn: (url) => {
        if (url === `${base}/${pkg}/${OPENCODE_VERSION}`)
          return Promise.resolve(
            Response.json({ dist: { tarball: `${base}/${pkg}/-/x.tgz`, integrity: sri } }),
          );
        if (url === `${base}/${pkg}/-/x.tgz`)
          return Promise.resolve(new Response(new Uint8Array(tarball)));
        return Promise.resolve(new Response('', { status: 404 }));
      },
    });
  }

  it('télécharge, vérifie, extrait et rend le binaire exécutable', async () => {
    const progress: string[] = [];
    const tgz = gzipSync(tarOf('package/bin/opencode', Buffer.from('#!/bin/sh\necho 1.19.6\n')));
    const s = setup(tgz, undefined, progress);
    expect(s.managedBinary()).toBeUndefined();
    const r = await s.install('opencode');
    expect(r.version).toBe(OPENCODE_VERSION);
    expect(existsSync(r.binary)).toBe(true);
    expect(s.managedBinary()).toBe(r.binary);
    expect(s.binary()).toBe(r.binary);
    expect(progress).toEqual(
      expect.arrayContaining(['start', 'download', 'verify', 'extract', 'done']),
    );
  });

  it('rejette une empreinte invalide sans rien installer', async () => {
    const progress: string[] = [];
    const tgz = gzipSync(tarOf('package/bin/opencode', Buffer.from('x')));
    const s = setup(tgz, 'sha512-AAAA', progress);
    await expect(s.install('deepseek')).rejects.toThrow(/Empreinte invalide/);
    expect(s.managedBinary()).toBeUndefined();
    expect(progress.at(-1)).toBe('error');
  });

  it('clé DeepSeek : rangée dans le SecretStore, exposée seulement en variable d’environnement', async () => {
    const secrets = new MemorySecretStore();
    const s = new ProviderSetup({ dataDir: dir, secrets });
    expect(await s.setKey('deepseek', '  sk-abc  ')).toBe(true);
    expect(await secrets.get(DEEPSEEK_SECRET_KEY)).toBe('sk-abc');
    expect(s.envFor('deepseek')).toEqual({ DEEPSEEK_API_KEY: 'sk-abc' });
    expect(s.envFor('opencode')).toEqual({});
    await expect(s.setKey('deepseek', 'a b')).rejects.toThrow(/invalide/);
    await expect(s.setKey('claude', 'k')).rejects.toThrow(/clé API/);
    const again = new ProviderSetup({ dataDir: dir, secrets });
    await again.ready();
    expect(again.hasKey('deepseek')).toBe(true);
    expect(await s.setKey('deepseek', '')).toBe(false);
    expect(s.hasKey('deepseek')).toBe(false);

    // Clé OpenCode / OpenCode Go facultative : même isolation dans le SecretStore
    expect(await s.setKey('opencode', '  sk-oc-go  ')).toBe(true);
    expect(await secrets.get(OPENCODE_SECRET_KEY)).toBe('sk-oc-go');
    expect(s.hasKey('opencode')).toBe(true);
    expect(s.envFor('opencode')).toEqual({ OPENCODE_API_KEY: 'sk-oc-go' });
    expect(s.opencodeApiKey()).toBe('sk-oc-go');
    expect(s.secretValues()).toEqual(['sk-oc-go']);
    expect(await s.setKey('opencode', '')).toBe(false);
    expect(s.hasKey('opencode')).toBe(false);
  });
});

describe('OpenCodeAdapter (processus simulé)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'lumio-oc-adapter-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  // Le faux binaire est un script `#!` : non exécutable sous Windows (le vrai flux est couvert par les fixtures).
  it.skipIf(process.platform === 'win32')(
    'lance `run --format json`, passe la clé DeepSeek par l’environnement et reprend la session',
    async () => {
      const out = join(dir, 'out.json');
      const script = join(dir, 'fake-opencode');
      const stream = readFileSync(fixture('opencode-stream.jsonl'), 'utf8');
      writeFileSync(
        script,
        `#!/usr/bin/env node\nconst fs=require('fs');\nfs.writeFileSync(${JSON.stringify(out)}, JSON.stringify({argv:process.argv.slice(2),key:process.env.DEEPSEEK_API_KEY,cfg:process.env.OPENCODE_CONFIG_CONTENT}));\nprocess.stdout.write(${JSON.stringify(stream)});\n`,
      );
      chmodSync(script, 0o755);
      const events: AgentEventDraft[] = [];
      let engineSession: string | null = null;
      const adapter = new OpenCodeAdapter({
        engine: 'deepseek',
        binary: () => script,
        extraEnv: () => ({ DEEPSEEK_API_KEY: 'sk-test' }),
      });
      const session = adapter.start(
        {
          cwd: dir,
          model: 'deepseek-flash',
          permissionMode: 'auto',
          systemPromptAppend: 'Tu es un agent.',
          mcpServers: { m: { type: 'http', url: 'http://127.0.0.1:2/mcp', headers: {} } },
        },
        {
          emit: (d) => events.push(d),
          setEngineSessionId: (id) => (engineSession = id),
          crash: (e) => {
            throw e;
          },
        },
      );
      session.send('Bonjour');
      await waitFor(() => events.some((e) => e.type === 'turn.completed'));
      const seen = JSON.parse(readFileSync(out, 'utf8')) as {
        argv: string[];
        key: string;
        cfg: string;
      };
      expect(seen.key).toBe('sk-test');
      expect(seen.argv).toEqual(
        expect.arrayContaining([
          'run',
          '--format',
          'json',
          '-m',
          'deepseek/deepseek-flash',
          '--auto',
        ]),
      );
      expect(seen.argv.at(-1)).toContain('Tu es un agent.');
      expect(seen.argv.at(-1)).toContain('Bonjour');
      expect(seen.argv.at(-2)).toBe('--');
      expect(JSON.parse(seen.cfg)).toHaveProperty('mcp.m');
      expect(engineSession).toMatch(/^ses_/);
      expect(events.filter((e) => e.type === 'turn.completed')).toHaveLength(1);
      await session.close();
    },
  );

  it.skipIf(process.platform === 'win32')(
    'agent sans projet (restrictTools + auto) passe --auto sans --agent plan et refuse bash/edit/write',
    async () => {
      const out = join(dir, 'agent-out.json');
      const script = join(dir, 'fake-opencode-agent');
      const stream = readFileSync(fixture('opencode-stream.jsonl'), 'utf8');
      writeFileSync(
        script,
        `#!/usr/bin/env node\nconst fs=require('fs');\nfs.writeFileSync(${JSON.stringify(out)}, JSON.stringify({argv:process.argv.slice(2),cfg:process.env.OPENCODE_CONFIG_CONTENT}));\nprocess.stdout.write(${JSON.stringify(stream)});\n`,
      );
      chmodSync(script, 0o755);
      const events: AgentEventDraft[] = [];
      const adapter = new OpenCodeAdapter({ engine: 'opencode', binary: () => script });
      const session = adapter.start(
        {
          cwd: dir,
          model: 'opencode-go/claude-haiku-5-5',
          permissionMode: 'auto',
          restrictTools: true,
          mcpServers: { m: { type: 'http', url: 'http://127.0.0.1:2/mcp', headers: {} } },
        },
        {
          emit: (d) => events.push(d),
          setEngineSessionId: () => undefined,
          crash: (e) => {
            throw e;
          },
        },
      );
      session.send('Exécute ta mission');
      await waitFor(() => events.some((e) => e.type === 'turn.completed'));
      const seen = JSON.parse(readFileSync(out, 'utf8')) as { argv: string[]; cfg: string };
      expect(seen.argv).toContain('--auto');
      expect(seen.argv).toContain('--thinking');
      expect(seen.argv).not.toContain('--agent');
      expect(seen.argv).not.toContain('plan');
      expect(JSON.parse(seen.cfg)).toMatchObject({
        mcp: { m: { type: 'remote' } },
        permission: {
          bash: 'deny',
          edit: 'deny',
          write: 'deny',
          external_directory: 'deny',
          doom_loop: 'deny',
          question: 'deny',
        },
      });
      await session.close();
    },
  );
});

describe('startCore — installation et clé API depuis l’interface (local et --server)', () => {
  const TOKEN = 'opencode-test-token-0123456789abcdef';
  let core: CoreHandle | undefined;
  let ws: WebSocket | undefined;
  afterEach(async () => {
    ws?.terminate();
    await core?.close();
    core = undefined;
  });

  for (const serverMode of [false, true]) {
    it(`providers.install / providers.setKey (${serverMode ? 'serveur distant' : 'local'})`, async () => {
      const exe = process.platform === 'win32' ? 'opencode.exe' : 'opencode';
      const tgz = gzipSync(tarOf(`package/bin/${exe}`, Buffer.from('#!/bin/sh\n')));
      const sri = `sha512-${createHash('sha512').update(tgz).digest('base64')}`;
      const pkg = opencodePlatformPackage();
      const data = mkdtempSync(join(tmpdir(), 'lumio-core-setup-'));
      try {
        core = await startCore({
          token: TOKEN,
          dataDir: data,
          logger: silentLogger,
          serverMode,
          disableAgentScheduler: true,
          claudeCheck: () => Promise.resolve({ state: 'ok', version: '2.1.9' }),
          providerSmokeTest: () => Promise.resolve(true),
          providerFetch: (url) =>
            Promise.resolve(
              url.endsWith(`/${OPENCODE_VERSION}`)
                ? Response.json({
                    dist: { tarball: `https://registry.npmjs.org/${pkg}/-/x.tgz`, integrity: sri },
                  })
                : new Response(new Uint8Array(tgz)),
            ),
        });
        ws = new WebSocket(`${core.url}/?token=${TOKEN}`);
        await new Promise<void>((resolve, reject) => {
          ws!.once('open', () => resolve());
          ws!.once('error', reject);
        });
        const messages: ServerMessage[] = [];
        ws.on('message', (d) => messages.push(decodeServerMessage(d.toString())));
        let n = 0;
        const request = (type: string, params: Record<string, unknown> = {}) => {
          const id = `r${++n}`;
          ws!.send(JSON.stringify({ id, type, ...params }));
          return waitFor(
            () => messages.find((m) => (m.type === 'reply' || m.type === 'error') && m.id === id),
            20_000,
            type,
          );
        };

        const inst = await request('providers.install', { provider: 'deepseek' });
        expect(inst).toMatchObject({ type: 'reply', command: 'providers.install' });
        expect(
          messages.some((m) => m.type === 'providers.setup' && m.progress.phase === 'done'),
        ).toBe(true);
        const key = await request('providers.setKey', { provider: 'deepseek', key: 'sk-xyz' });
        expect(key).toMatchObject({
          type: 'reply',
          command: 'providers.setKey',
          data: { hasKey: true },
        });
        const bad = await request('providers.setKey', { provider: 'claude', key: 'x' });
        expect(bad.type).toBe('error');
        const status = await request('providers.status');
        if (status.type !== 'reply' || status.command !== 'providers.status')
          throw new Error(`status: ${JSON.stringify(status)}`);
        const names = status.data.providers.map((p) => p.provider);
        expect(names).toEqual(expect.arrayContaining(['opencode', 'deepseek']));
        // La valeur de la clé ne transite jamais vers l'interface.
        expect(JSON.stringify(messages)).not.toContain('sk-xyz');
      } finally {
        // Windows : la base SQLite doit être fermée avant de supprimer son dossier.
        ws?.terminate();
        await core?.close();
        core = undefined;
        rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      }
    }, 30_000);
  }
});

describe.skipIf(process.platform === 'win32')('OpenCodeAdapter (optimisations de latence)', () => {
  it('passe --pure, --variant low et filtre OPENCODE_CONFIG_CONTENT selon mcpScope', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-oc-fast-'));
    try {
      const outPath = join(dir, 'captured.json');
      const binPath = join(dir, 'fake-opencode.sh');
      writeFileSync(
        binPath,
        `#!/bin/sh
printf '%s\n' "$@" > ${JSON.stringify(outPath + '.args')}
printf '%s' "$OPENCODE_CONFIG_CONTENT" > ${JSON.stringify(outPath + '.cfg')}
echo '{"type":"step_finish","part":{"reason":"stop"}}'
`,
      );
      chmodSync(binPath, 0o755);

      const runWith = async (opts: {
        mcpScope?: 'all' | 'lumy_only' | 'none';
        fastVariant?: 'low' | null;
        fast?: boolean;
      }) => {
        const adapter = new OpenCodeAdapter({ engine: 'opencode', binary: () => binPath });
        let done!: () => void;
        const p = new Promise<void>((r) => (done = r));
        const sess = adapter.start(
          {
            cwd: dir,
            permissionMode: 'default',
            ...(opts.fast !== undefined ? { fast: opts.fast } : {}),
            mcpServers: {
              lumio_lumy: { type: 'http', url: 'http://127.0.0.1:1/mcp', headers: {} },
              other_mcp: { type: 'http', url: 'http://127.0.0.1:2/mcp', headers: {} },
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
        sess.send('Salut', undefined, {
          ...(opts.mcpScope ? { mcpScope: opts.mcpScope } : {}),
          ...(opts.fastVariant !== undefined ? { fastVariant: opts.fastVariant } : {}),
        });
        await p;
        await sess.close();
        return {
          argv: readFileSync(outPath + '.args', 'utf8').trim().split('\n'),
          config: readFileSync(outPath + '.cfg', 'utf8'),
        };
      };

      const noneRes = await runWith({ mcpScope: 'none', fastVariant: 'low', fast: true });
      expect(noneRes.argv).toContain('--pure');
      expect(noneRes.argv).toContain('--variant');
      expect(noneRes.argv[noneRes.argv.indexOf('--variant') + 1]).toBe('low');
      const noneCfg = JSON.parse(noneRes.config || '{}') as { mcp?: Record<string, unknown> };
      expect(Object.keys(noneCfg.mcp ?? {})).toEqual([]);

      const lumyOnlyRes = await runWith({ mcpScope: 'lumy_only' });
      const lumyCfg = JSON.parse(lumyOnlyRes.config ?? '{}') as { mcp?: Record<string, unknown> };
      expect(Object.keys(lumyCfg.mcp ?? {})).toEqual(['lumio_lumy']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
