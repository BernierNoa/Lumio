#!/usr/bin/env node
/**
 * Point d'entrée CLI du cœur (`lumio-core`) : démarre le serveur seul, sans Electron.
 * Le jeton vient de LUMIO_CORE_TOKEN ; sinon il est généré et écrit dans `<dataDir>/token` (chmod 600).
 * Il n'est JAMAIS affiché ni logué.
 */
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  AGY_CAPABILITIES,
  CLAUDE_CAPABILITIES,
  CODEX_CAPABILITIES,
  OLLAMA_CAPABILITIES,
} from './adapter';
import { preloadClaudeSdk } from './adapters/claude';
import { configureClaudeCli, startCliAutoUpdate } from './claude-cli';
import { FakeAdapter } from './adapters/fake';
import { CORE_SHUTDOWN, DEFAULT_MODELS_BY_PROVIDER } from '@lumio/protocol';
import {
  FileSecretStore,
  MemorySecretStore,
  RemoteSecretStore,
  type ParentPortLike,
} from './secrets';
import { RemoteManager } from './remote/manager';
import { defaultPackageSource, defaultRemotePackageSource } from './remote/server-package';
import { CORE_VERSION } from './version';
import { RemoteBrowser } from './browser/remote-browser';
import { startCore } from './server';

// Diagnostic de l'application empaquetée : `--self-test` (voir apps/desktop/src/main/self-test.ts).
if (process.argv.includes('--self-test')) {
  const { runSelfTest } = await import('./self-test');
  process.exit(await runSelfTest());
}

// `lumio-core web-password [--data-dir <dossier>]` : définit le mot de passe de l'interface web (lu sur stdin).
if (process.argv[2] === 'web-password') {
  const { writeWebPassword } = await import('./web');
  const { values: v } = parseArgs({
    args: process.argv.slice(3),
    options: { 'data-dir': { type: 'string' } },
  });
  const dir = v['data-dir'] ?? join(homedir(), '.lumio');
  mkdirSync(dir, { recursive: true });
  const chunks: Buffer[] = [];
  for await (const c of process.stdin as AsyncIterable<Buffer>) chunks.push(c);
  const password = Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
  try {
    writeWebPassword(dir, password);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
  console.log('Mot de passe de l’interface web enregistré (sessions ouvertes déconnectées).');
  process.exit(0);
}

// `lumio-core vapid-generate [--data-dir <dossier>] [--subject mailto:…] [--force]` : clés Web Push (fichier 0600).
if (process.argv[2] === 'vapid-generate') {
  const { generateVapidKeys } = await import('./push-crypto');
  const { VAPID_FILE, loadVapidKeys, writeVapidKeys } = await import('./push');
  const { values: v } = parseArgs({
    args: process.argv.slice(3),
    options: {
      'data-dir': { type: 'string' },
      subject: { type: 'string' },
      force: { type: 'boolean' },
    },
  });
  const dir = v['data-dir'] ?? join(homedir(), '.lumio');
  mkdirSync(dir, { recursive: true });
  const existing = loadVapidKeys(dir, {});
  if (existing && !v.force) {
    console.log(`Clés déjà présentes dans ${join(dir, VAPID_FILE)} (--force pour les remplacer).`);
    console.log(`Clé publique : ${existing.publicKey}`);
    process.exit(0);
  }
  const keys = generateVapidKeys(v.subject?.trim() || 'mailto:lumio@localhost');
  writeVapidKeys(dir, keys);
  console.log(`Clés Web Push écrites dans ${join(dir, VAPID_FILE)} (0600).`);
  console.log(`Clé publique : ${keys.publicKey}`);
  process.exit(0);
}

// `lumio-core db-down [--data-dir <dossier>]` : annule la dernière migration appliquée (fichier `.down.sql`).
if (process.argv[2] === 'db-down') {
  const { values: v } = parseArgs({
    args: process.argv.slice(3),
    options: { 'data-dir': { type: 'string' } },
  });
  const dir = v['data-dir'] ?? join(homedir(), '.lumio');
  const file = join(dir, 'lumio.db');
  if (!existsSync(file)) {
    console.error(`Base introuvable : ${file}`);
    process.exit(1);
  }
  const { default: Database } = await import('better-sqlite3');
  const { findMigrationsFolder } = await import('./storage/db');
  const folder = findMigrationsFolder();
  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
    entries: Array<{ when: number; tag: string }>;
  };
  const raw = new Database(file);
  try {
    const last = raw
      .prepare('SELECT created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1')
      .get() as { created_at: number } | undefined;
    const entry = last
      ? journal.entries.find((e) => Number(e.when) === Number(last.created_at))
      : undefined;
    if (!entry) {
      console.error('Aucune migration réversible à annuler.');
      process.exit(1);
    }
    const down = join(folder, `${entry.tag}.down.sql`);
    if (!existsSync(down)) {
      console.error(`Pas de fichier d’annulation pour ${entry.tag} (${down}).`);
      process.exit(1);
    }
    const statements = readFileSync(down, 'utf8')
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    raw.transaction(() => {
      for (const s of statements) raw.exec(s);
      raw.prepare('DELETE FROM __drizzle_migrations WHERE created_at = ?').run(entry.when);
    })();
    console.log(`Migration ${entry.tag} annulée (${statements.length} instruction(s)).`);
  } finally {
    raw.close();
  }
  process.exit(0);
}

const { values } = parseArgs({
  options: {
    'data-dir': { type: 'string' },
    port: { type: 'string' },
    host: { type: 'string' },
    /** Mode serveur distant (lancé par `server/start.sh`) : secrets en fichier 0600, pas de gestion de serveurs. */
    server: { type: 'boolean' },
    /** Fichier écrit une fois le port ouvert : `{"pid":…,"port":…}`. */
    'state-file': { type: 'string' },
    /** Interface web : sert l'interface et accepte les navigateurs authentifiés (voir docs/web.md). */
    web: { type: 'boolean' },
    'web-root': { type: 'string' },
    /** Origine publique exacte (reverse proxy HTTPS), ex. https://lumio.exemple.fr */
    'public-origin': { type: 'string' },
    /** Fichier (0600) du secret que le reverse proxy envoie après sa propre authentification (Authelia…). */
    'web-proxy-secret-file': { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  console.log(
    'lumio-core [--data-dir <dossier>] [--port <n>] [--host 127.0.0.1] [--server] [--state-file <fichier>]\n' +
      '           [--web --public-origin https://… [--web-root <dossier>] [--web-proxy-secret-file <fichier>]]\n' +
      'lumio-core web-password [--data-dir <dossier>]   (mot de passe lu sur stdin)\n' +
      'Jeton : variable LUMIO_CORE_TOKEN, sinon <dataDir>/token',
  );
  process.exit(0);
}

const dataDir = values['data-dir'] ?? join(homedir(), '.lumio');
mkdirSync(dataDir, { recursive: true });
let token = process.env['LUMIO_CORE_TOKEN'];
let tokenFile: string | undefined;
if (!token) {
  tokenFile = join(dataDir, 'token');
  if (existsSync(tokenFile)) token = readFileSync(tokenFile, 'utf8').trim();
  else {
    token = randomBytes(32).toString('hex');
    writeFileSync(tokenFile, token, { mode: 0o600 });
    try {
      chmodSync(tokenFile, 0o600);
    } catch {
      /* Windows : les ACL du profil utilisateur font foi */
    }
  }
}

/** Scénarios « code » du faux moteur : fake-code-<balise>.jsonl, choisis par [balise] dans le message. */
function fakeRoutes(): Record<string, string> {
  const dir =
    process.env['LUMIO_FAKE_FIXTURES_DIR'] ??
    fileURLToPath(new URL('../test/fixtures', import.meta.url));
  const routes: Record<string, string> = {};
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      const m = /^fake-code-(\w+)\.jsonl$/.exec(f);
      if (m?.[1]) routes[m[1]] = join(dir, f);
    }
  }
  return routes;
}

// Moteur `fake` (développement et tests UI, sans consommer de quota) : LUMIO_ENGINE=fake.
const isFake = process.env['LUMIO_ENGINE'] === 'fake';
const fakeDelay = Number(process.env['LUMIO_FAKE_DELAY'] ?? 25);
const fixturesBase =
  process.env['LUMIO_FAKE_FIXTURES_DIR'] ??
  fileURLToPath(new URL('../test/fixtures', import.meta.url));
const fake = isFake
  ? new FakeAdapter({
      fixture: process.env['LUMIO_FAKE_FIXTURE'] ?? join(fixturesBase, 'fake-chat.jsonl'),
      delayMs: fakeDelay,
      routes: fakeRoutes(),
    })
  : undefined;
const fakeCodex = isFake
  ? new FakeAdapter({
      engine: 'codex',
      capabilities: CODEX_CAPABILITIES,
      format: 'codex',
      fixture: join(fixturesBase, 'codex-stream.jsonl'),
      delayMs: fakeDelay,
    })
  : undefined;
const fakeAgy = isFake
  ? new FakeAdapter({
      engine: 'agy',
      capabilities: AGY_CAPABILITIES,
      format: 'agy',
      fixture: join(fixturesBase, 'agy-stream.jsonl'),
      delayMs: fakeDelay,
    })
  : undefined;
const fakeOllama =
  isFake && !values.server
    ? new FakeAdapter({
        engine: 'ollama',
        capabilities: OLLAMA_CAPABILITIES,
        fixture: process.env['LUMIO_FAKE_FIXTURE'] ?? join(fixturesBase, 'fake-chat.jsonl'),
        delayMs: fakeDelay,
      })
    : undefined;

// Dans Electron (utilityProcess), les secrets sont demandés au processus principal (safeStorage) par le canal
// privé du parent ; ailleurs (CLI, tests) ils restent en mémoire et ne sont jamais écrits.
const parentPort = (process as unknown as { parentPort?: ParentPortLike }).parentPort;

// Tests e2e uniquement : état de connexion simulé (fichier contenant `ok` ou `not_logged_in`).
const claudeStateFile = process.env['LUMIO_E2E_CLAUDE_STATE_FILE'];
// e2e : état simulé de Codex et Gemini (connectés par défaut).
const othersState: 'ok' | 'not_logged_in' =
  process.env['LUMIO_E2E_OTHERS_STATE'] === 'not_logged_in' ? 'not_logged_in' : 'ok';

const secretStore = values.server
  ? new FileSecretStore(join(dataDir, 'secrets.json'))
  : parentPort
    ? new RemoteSecretStore(parentPort)
    : new MemorySecretStore();
// Serveurs distants : gérés par le cœur local de l'app (jamais par un cœur lui-même distant).
const remote = values.server
  ? undefined
  : new RemoteManager({
      dataDir,
      secrets: secretStore,
      version: process.env['LUMIO_APP_VERSION'] ?? CORE_VERSION,
      remotePackage: defaultRemotePackageSource({
        ...(process.env['LUMIO_SERVER_FEED'] ? { feedUrl: process.env['LUMIO_SERVER_FEED'] } : {}),
        ...(process.env['LUMIO_SERVER_PACKAGE']
          ? { localPackage: process.env['LUMIO_SERVER_PACKAGE'] }
          : {}),
      }),
      packageSource: defaultPackageSource({
        cacheDir: join(dataDir, 'server-packages'),
        ...(process.env['LUMIO_SERVER_FEED'] ? { feedUrl: process.env['LUMIO_SERVER_FEED'] } : {}),
        ...(process.env['LUMIO_SERVER_PACKAGE']
          ? { localPackage: process.env['LUMIO_SERVER_PACKAGE'] }
          : {}),
      }),
    });

// Interface web : à côté du cœur empaqueté (`<cœur>/web`), sinon le build du dépôt (développement).
const webRoot =
  values['web-root'] ??
  [
    fileURLToPath(new URL('../web', import.meta.url)),
    fileURLToPath(new URL('../../../apps/desktop/out/web', import.meta.url)),
  ].find((d) => existsSync(join(d, 'index.html')));
if (values.web && !values['public-origin']) {
  console.error('--web exige --public-origin (ex. https://lumio.exemple.fr)');
  process.exit(2);
}
if (values.web && !webRoot) {
  console.error('Interface web introuvable : construis-la (pnpm build:web) ou passe --web-root');
  process.exit(2);
}
const web =
  values.web && webRoot && values['public-origin']
    ? {
        root: webRoot,
        publicOrigin: values['public-origin'],
        engine: isFake ? ('fake' as const) : ('claude' as const),
        version: process.env['LUMIO_APP_VERSION'] ?? CORE_VERSION,
        ...(values['web-proxy-secret-file']
          ? { proxySecret: readFileSync(values['web-proxy-secret-file'], 'utf8') }
          : {}),
      }
    : undefined;

const core = await startCore({
  ...(claudeStateFile
    ? {
        claudeCheck: () =>
          Promise.resolve({
            state: (readFileSync(claudeStateFile, 'utf8').trim() === 'ok'
              ? 'ok'
              : 'not_logged_in') as 'ok' | 'not_logged_in',
          }),
      }
    : {}),
  secretStore,
  ...(remote ? { remote } : {}),
  // Navigateur intégré : seulement sous Electron (vue native du processus principal).
  ...(parentPort ? { browser: new RemoteBrowser(parentPort) } : {}),
  ...(process.env['LUMIO_CLAUDE_HOME'] ? { homeDir: process.env['LUMIO_CLAUDE_HOME'] } : {}),
  token,
  dataDir,
  serverMode: Boolean(values.server),
  ...(web ? { web } : {}),
  ...(isFake
    ? {
        providersCheck: () => {
          const claudeOk =
            !claudeStateFile || readFileSync(claudeStateFile, 'utf8').trim() === 'ok';
          return Promise.resolve([
            {
              provider: 'claude' as const,
              state: claudeOk ? ('ok' as const) : ('not_logged_in' as const),
              version: '2.1.0-fake',
              loginCommand: 'claude login',
              capabilities: CLAUDE_CAPABILITIES,
              models: [...DEFAULT_MODELS_BY_PROVIDER.claude],
            },
            {
              provider: 'codex' as const,
              state: othersState,
              version: '0.171.0-fake',
              loginCommand: 'codex login',
              capabilities: CODEX_CAPABILITIES,
              models: [...DEFAULT_MODELS_BY_PROVIDER.codex],
            },
            {
              provider: 'agy' as const,
              state: othersState,
              version: '1.5.15-fake',
              loginCommand: 'agy',
              capabilities: AGY_CAPABILITIES,
              models: [...DEFAULT_MODELS_BY_PROVIDER.agy],
            },
            ...(values.server
              ? []
              : [
                  {
                    provider: 'ollama' as const,
                    state: othersState,
                    version: '0.6.0-fake',
                    loginCommand: 'ollama serve',
                    capabilities: OLLAMA_CAPABILITIES,
                    models: [...DEFAULT_MODELS_BY_PROVIDER.ollama],
                  },
                ]),
          ]);
        },
        adapters: {
          claude: fake!,
          codex: fakeCodex!,
          agy: fakeAgy!,
          ...(fakeOllama ? { ollama: fakeOllama } : {}),
          fake: fake!,
        },
      }
    : {}),
  ...(values.host ? { host: values.host } : {}),
  ...(values.port ? { port: Number(values.port) } : {}),
});
// Ligne lisible par machine pour le processus parent (sans le jeton).
console.log(
  JSON.stringify({
    event: 'lumio-core.ready',
    url: core.url,
    port: core.port,
    ...(tokenFile ? { tokenFile } : {}),
  }),
);

// Réchauffe le SDK Claude (lourd) en arrière-plan : le premier message ne l'attend plus.
if (!isFake) preloadClaudeSdk();
// CLI des fournisseurs tenus à jour (désactivable avec LUMIO_CLI_AUTOUPDATE=0).
if (!isFake) {
  configureClaudeCli(dataDir);
  if (process.env['LUMIO_CLI_AUTOUPDATE'] !== '0')
    startCliAutoUpdate((message) => console.error(message));
}

if (values['state-file'])
  writeFileSync(values['state-file'], JSON.stringify({ pid: process.pid, port: core.port }), {
    mode: 0o600,
  });

const stop = () => void core.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// Arrêt demandé par le processus principal (Windows : `kill()` ne laisse aucune chance de nettoyer).
(
  parentPort as { on(e: 'message', l: (m: { data?: { type?: string } }) => void): void } | undefined
)?.on('message', (m) => m.data?.type === CORE_SHUTDOWN && stop());
