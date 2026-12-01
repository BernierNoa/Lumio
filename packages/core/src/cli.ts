/**
 * Client de test du cœur, sans UI : se connecte au WebSocket, lance une session, affiche les événements.
 *   pnpm --filter @lumio/core cli -- --approve allow                (cœur embarqué + FakeAdapter, tour complet avec permission)
 *   pnpm --filter @lumio/core cli -- --engine claude --cwd . --prompt "…"   (Claude réel, connexion `claude login`)
 *   pnpm --filter @lumio/core cli -- --url ws://127.0.0.1:PORT --token T …  (cœur déjà lancé)
 */
import {
  decodeServerMessage,
  encodeClientMessage,
  type AgentEvent,
  type ClientMessage,
  type Engine,
  type PermissionDecision,
  type PermissionMode,
} from '@lumio/protocol';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import WebSocket from 'ws';
import { FakeAdapter } from './adapters/fake';
import { ClaudeAdapter } from './adapters/claude';
import { createLogger } from './logger';
import { startCore, type CoreHandle } from './server';

const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    token: { type: 'string' },
    engine: { type: 'string', default: 'fake' },
    cwd: { type: 'string', default: process.cwd() },
    prompt: { type: 'string', default: 'Crée le fichier hello.txt contenant « salut ».' },
    mode: { type: 'string', default: 'default' },
    model: { type: 'string' },
    fixture: { type: 'string' },
    delay: { type: 'string', default: '40' },
    approve: { type: 'string' },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  },
});

if (values.help) {
  console.log(
    'Options : --engine fake|claude  --prompt <texte>  --cwd <dossier>  --mode default|acceptEdits|plan|auto  --model <id>\n' +
      '          --approve allow|allowAlways|deny (réponse automatique aux permissions ; sinon question interactive)\n' +
      '          --fixture <jsonl> --delay <ms> (FakeAdapter)  --url <ws://…> --token <t> (cœur externe)  --json',
  );
  process.exit(0);
}

const engine = values.engine as Engine;
const here = dirname(fileURLToPath(import.meta.url));
let core: CoreHandle | undefined;
let tmp: string | undefined;
let url = values.url;
let token = values.token;

if (!url) {
  // Cœur embarqué : vrai serveur WebSocket sur 127.0.0.1, jeton aléatoire, base temporaire.
  token = randomBytes(24).toString('hex');
  tmp = mkdtempSync(join(tmpdir(), 'lumio-cli-'));
  const fixture = values.fixture ?? resolve(here, '../test/fixtures/fake-permission.jsonl');
  core = await startCore({
    token,
    dataDir: tmp,
    logger: createLogger({ level: 'silent' }),
    adapters: {
      fake: new FakeAdapter({ fixture, delayMs: Number(values.delay) }),
      claude: new ClaudeAdapter(),
    },
  });
  url = core.url;
}
if (!token) {
  console.error('--token requis avec --url');
  process.exit(2);
}

const ws = new WebSocket(`${url}`, { headers: { authorization: `Bearer ${token}` } });
let counter = 0;
const waiting = new Map<string, (m: ReturnType<typeof decodeServerMessage>) => void>();
let sessionId = '';
let exitCode = 0;
const rl = process.stdin.isTTY
  ? createInterface({ input: process.stdin, output: process.stdout })
  : undefined;

const call = (msg: { type: ClientMessage['type'] } & Record<string, unknown>) =>
  new Promise<ReturnType<typeof decodeServerMessage>>((res) => {
    const id = `cli-${++counter}`;
    waiting.set(id, res);
    ws.send(encodeClientMessage({ ...msg, id } as unknown as ClientMessage));
  });

function show(e: AgentEvent): void {
  if (values.json) return void console.log(JSON.stringify(e));
  const head = `#${String(e.seq).padStart(2, '0')} ${e.type.padEnd(19)}`;
  switch (e.type) {
    case 'message.delta':
      return void process.stdout.write(`${head} ${JSON.stringify(e.text)}\n`);
    case 'message.completed':
      return void console.log(`${head} ${JSON.stringify(e.text)}`);
    case 'message.user':
      return void console.log(`${head} ${JSON.stringify(e.text)}`);
    case 'tool.call':
      return void console.log(`${head} ${e.name} ${JSON.stringify(e.input)}`);
    case 'tool.result':
      return void console.log(
        `${head} ${e.isError ? 'ERREUR ' : ''}${JSON.stringify(e.output.slice(0, 120))}`,
      );
    case 'permission.request':
      return void console.log(
        `${head} ⚠ ${e.tool} ${JSON.stringify(e.input)} (requestId ${e.requestId}, ${e.suggestions.length} suggestion(s))`,
      );
    case 'permission.response':
      return void console.log(`${head} → ${e.decision}${e.message ? ` (${e.message})` : ''}`);
    case 'plan.update':
      return void console.log(
        `${head} ${e.items.map((i) => `[${i.status}] ${i.content}`).join(' | ')}`,
      );
    case 'turn.completed':
      return void console.log(
        `${head} ${e.reason} en ${e.durationMs} ms${e.usage ? ` · ${e.usage.inputTokens} tokens in / ${e.usage.outputTokens} out` : ''}`,
      );
    case 'session.status':
      return void console.log(`${head} ${e.status}`);
    case 'error':
      return void console.log(`${head} ${e.code}: ${e.message}`);
  }
}

async function decide(
  e: Extract<AgentEvent, { type: 'permission.request' }>,
): Promise<PermissionDecision> {
  const preset = values.approve as PermissionDecision | undefined;
  if (preset === 'allow' || preset === 'allowAlways' || preset === 'deny') return preset;
  if (!rl) return 'deny'; // non interactif sans --approve : on refuse par prudence
  const a = (await rl.question(`  Autoriser ${e.tool} ? [o]ui / [t]oujours / [n]on : `))
    .trim()
    .toLowerCase();
  return a.startsWith('t') ? 'allowAlways' : a.startsWith('o') || a === 'y' ? 'allow' : 'deny';
}

async function finish(code: number): Promise<never> {
  rl?.close();
  ws.close();
  await core?.close();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  process.exit(code);
}

ws.on('error', (e) => {
  console.error(`Connexion impossible : ${e.message}`);
  void finish(1);
});
ws.on('unexpected-response', (_req, res) => {
  console.error(`Connexion refusée par le cœur (HTTP ${res.statusCode}) : jeton invalide ?`);
  void finish(1);
});

ws.on('message', (data) => {
  const m = decodeServerMessage(data.toString());
  if (m.type === 'ready') {
    void run();
  } else if (m.type === 'event') {
    show(m.event);
    if (m.event.type === 'permission.request') {
      const req = m.event;
      void decide(req).then((decision) =>
        call({ type: 'permission.respond', sessionId, requestId: req.requestId, decision }),
      );
    }
    if (m.event.type === 'turn.completed') {
      exitCode = m.event.reason === 'error' ? 1 : 0;
      void finish(exitCode);
    }
  } else if ('id' in m && m.id) {
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
    if (m.type === 'error') console.error(`✗ ${m.error.code}: ${m.error.message}`);
  }
});

async function run(): Promise<void> {
  console.log(`Connecté à ${url} (moteur : ${engine})`);
  const created = await call({
    type: 'session.create',
    kind: 'code',
    engine,
    cwd: resolve(values.cwd ?? '.'),
    permissionMode: values.mode as PermissionMode,
    ...(values.model ? { model: values.model } : {}),
  });
  if (created.type !== 'reply' || created.command !== 'session.create') return void finish(1);
  sessionId = created.data.session.id;
  console.log(`Session ${sessionId}\n`);
  await call({ type: 'session.send', sessionId, text: values.prompt ?? '' });
}
