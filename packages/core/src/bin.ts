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
import { ClaudeAdapter } from './adapters/claude';
import { FakeAdapter } from './adapters/fake';
import { CORE_SHUTDOWN } from '@lumio/protocol';
import { MemorySecretStore, RemoteSecretStore, type ParentPortLike } from './secrets';
import { startCore } from './server';

// Diagnostic de l'application empaquetée : `--self-test` (voir apps/desktop/src/main/self-test.ts).
if (process.argv.includes('--self-test')) {
  const { runSelfTest } = await import('./self-test');
  process.exit(await runSelfTest());
}

const { values } = parseArgs({
  options: {
    'data-dir': { type: 'string' },
    port: { type: 'string' },
    host: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  console.log(
    'lumio-core [--data-dir <dossier>] [--port <n>] [--host 127.0.0.1]\nJeton : variable LUMIO_CORE_TOKEN, sinon <dataDir>/token',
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
const fake =
  process.env['LUMIO_ENGINE'] === 'fake'
    ? new FakeAdapter({
        fixture:
          process.env['LUMIO_FAKE_FIXTURE'] ??
          fileURLToPath(new URL('../test/fixtures/fake-chat.jsonl', import.meta.url)),
        delayMs: Number(process.env['LUMIO_FAKE_DELAY'] ?? 25),
        routes: fakeRoutes(),
      })
    : undefined;

// Dans Electron (utilityProcess), les secrets sont demandés au processus principal (safeStorage) par le canal
// privé du parent ; ailleurs (CLI, tests) ils restent en mémoire et ne sont jamais écrits.
const parentPort = (process as unknown as { parentPort?: ParentPortLike }).parentPort;

// Tests e2e uniquement : état de connexion simulé (fichier contenant `ok` ou `not_logged_in`).
const claudeStateFile = process.env['LUMIO_E2E_CLAUDE_STATE_FILE'];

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
  secretStore: parentPort ? new RemoteSecretStore(parentPort) : new MemorySecretStore(),
  ...(process.env['LUMIO_CLAUDE_HOME'] ? { homeDir: process.env['LUMIO_CLAUDE_HOME'] } : {}),
  token,
  dataDir,
  adapters: { claude: new ClaudeAdapter(), ...(fake ? { fake } : {}) },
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

const stop = () => void core.close().then(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// Arrêt demandé par le processus principal (Windows : `kill()` ne laisse aucune chance de nettoyer).
(
  parentPort as { on(e: 'message', l: (m: { data?: { type?: string } }) => void): void } | undefined
)?.on('message', (m) => m.data?.type === CORE_SHUTDOWN && stop());
