import type { ServerMessage } from '@lumio/protocol';
import { decodeServerMessage } from '@lumio/protocol';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { FakeAdapter } from '../src/adapters/fake';
import { silentLogger } from '../src/logger';
import { startCore, type CoreHandle } from '../src/server';
import type { PtyFactory, PtyProcess } from '../src/terminal';
import { fixture, waitFor } from './helpers';

const TOKEN = 'test-token-0123456789abcdef';
let core: CoreHandle | undefined;
let root: string;
let ws: WebSocket | undefined;
const spawns: Array<{ cwd: string; env: Record<string, string>; killed: boolean }> = [];

const factory: PtyFactory = (o) => {
  const rec = { cwd: o.cwd, env: o.env, killed: false };
  spawns.push(rec);
  let onData: (d: string) => void = () => undefined;
  let onExit: (e: { exitCode: number }) => void = () => undefined;
  const p: PtyProcess = {
    pid: 4242,
    onData: (l) => (onData = l),
    onExit: (l) => (onExit = l),
    write: (d) => onData(`out:${d}`),
    resize: () => undefined,
    kill: () => {
      rec.killed = true;
      onExit({ exitCode: 0 });
    },
  };
  return p;
};

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'lumio-gtws-')));
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'T'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 't@e.x'], { cwd: root });
  process.env['LUMIO_CORE_TOKEN'] = 'secret-must-not-leak';
  spawns.length = 0;
});
afterEach(async () => {
  ws?.terminate();
  await core?.close();
  core = undefined;
  delete process.env['LUMIO_CORE_TOKEN'];
  rmSync(root, { recursive: true, force: true });
});

async function connect() {
  core = await startCore({
    token: TOKEN,
    dataDir: ':memory:',
    logger: silentLogger,
    ptyFactory: factory,
    adapters: {
      fake: new FakeAdapter({
        fixture: fixture('fake-chat.jsonl'),
        routes: { commitmsg: fixture('fake-code-commitmsg.jsonl') },
      }),
    },
  });
  const sock = new WebSocket(`${core.url}/?token=${TOKEN}`);
  ws = sock;
  const messages: ServerMessage[] = [];
  sock.on('message', (d) => messages.push(decodeServerMessage(d.toString())));
  await new Promise((r) => sock.once('open', r));
  let n = 0;
  const call = async (type: string, params: Record<string, unknown> = {}) => {
    const id = `c${++n}`;
    sock.send(JSON.stringify({ id, type, ...params }));
    return waitFor(
      () => messages.find((m) => (m.type === 'reply' || m.type === 'error') && m.id === id),
      5000,
      type,
    );
  };
  return { call, messages, sock };
}

describe('git.* et terminal.* par le protocole', () => {
  it('flux complet : status → stage → suggestMessage → commit → log', async () => {
    const { call } = await connect();
    const added = await call('project.add', { path: root });
    const projectId = (added as { data: { project: { id: string } } }).data.project.id;
    writeFileSync(path.join(root, 'a.txt'), 'bonjour\n');

    const st = await call('git.status', { projectId });
    expect(st).toMatchObject({ type: 'reply', data: { status: { state: 'repo' } } });
    await call('git.stage', { projectId, paths: ['a.txt'] });
    const diff = await call('git.diff', { projectId, path: 'a.txt' });
    expect(diff).toMatchObject({ data: { diff: { text: expect.stringContaining('+bonjour') } } });

    // Sans session existante, le moteur par défaut est `claude` : pas d'adaptateur ici → erreur typée.
    // On crée donc une session fake pour que la proposition passe par le moteur factice.
    await call('session.create', { kind: 'code', engine: 'fake', projectId });
    const sug = await call('git.suggestMessage', { projectId });
    expect(sug).toMatchObject({
      type: 'reply',
      data: { message: expect.stringContaining('feat:') },
    });

    const done = await call('git.commit', { projectId, message: 'feat: a' });
    expect(done).toMatchObject({ type: 'reply', data: { status: { files: [] } } });
    expect(
      execFileSync('git', ['log', '--format=%s'], { cwd: root, encoding: 'utf8' }).trim(),
    ).toBe('feat: a');
  });

  it('erreurs typées : chemin hors projet, projet inconnu, commit sans index', async () => {
    const { call } = await connect();
    const projectId = (
      (await call('project.add', { path: root })) as { data: { project: { id: string } } }
    ).data.project.id;
    expect(await call('git.stage', { projectId, paths: ['../x'] })).toMatchObject({
      type: 'error',
      error: { code: 'invalid_path' },
    });
    expect(await call('git.status', { projectId: 'nope' })).toMatchObject({
      error: { code: 'unknown_project' },
    });
    expect(await call('git.commit', { projectId, message: 'x' })).toMatchObject({
      error: { code: 'git_error' },
    });
    expect(await call('git.suggestMessage', { projectId })).toMatchObject({
      error: { code: 'git_error' },
    });
  });

  it('le terminal refuse cwd/shell du client, tourne dans le projet, sans secret du cœur', async () => {
    const { call, messages, sock } = await connect();
    const projectId = (
      (await call('project.add', { path: root })) as { data: { project: { id: string } } }
    ).data.project.id;
    // Schéma strict : un message invalide n'a pas d'id corrélable, l'erreur est diffusée sans id.
    sock.send(
      JSON.stringify({
        id: 'x',
        type: 'terminal.open',
        projectId,
        cols: 80,
        rows: 24,
        cwd: '/etc',
        shell: 'sh',
      }),
    );
    await waitFor(
      () => messages.some((m) => m.type === 'error' && m.error.code === 'invalid_message'),
      2000,
      'invalid_message',
    );
    expect(spawns).toHaveLength(0);

    const opened = await call('terminal.open', { projectId, cols: 80, rows: 24 });
    const id = (opened as { data: { terminal: { id: string } } }).data.terminal.id;
    expect(spawns[0]?.cwd).toBe(root);
    expect(spawns[0]?.env['LUMIO_CORE_TOKEN']).toBeUndefined();

    await call('terminal.write', { terminalId: id, data: 'ls\r' });
    await waitFor(
      () => messages.some((m) => m.type === 'terminal.data' && m.data === 'out:ls\r'),
      2000,
      'terminal.data',
    );
    await call('terminal.resize', { terminalId: id, cols: 100, rows: 30 });
    const list = await call('terminal.list', { projectId });
    expect(list).toMatchObject({ data: { terminals: [{ id, history: 'out:ls\r' }] } });

    await call('terminal.close', { terminalId: id });
    expect(spawns[0]?.killed).toBe(true);
    expect(messages.some((m) => m.type === 'terminal.exit')).toBe(true);
    expect(await call('terminal.write', { terminalId: id, data: 'x' })).toMatchObject({
      error: { code: 'unknown_terminal' },
    });
  });

  it('arrêt du cœur et suppression du projet : plus aucun terminal vivant', async () => {
    const { call } = await connect();
    const projectId = (
      (await call('project.add', { path: root })) as { data: { project: { id: string } } }
    ).data.project.id;
    await call('terminal.open', { projectId, cols: 80, rows: 24 });
    await call('terminal.open', { projectId, cols: 80, rows: 24 });
    await call('project.remove', { projectId });
    expect(spawns.every((s) => s.killed)).toBe(true);

    const id2 = (
      (await call('project.add', { path: root })) as { data: { project: { id: string } } }
    ).data.project.id;
    await call('terminal.open', { projectId: id2, cols: 80, rows: 24 });
    await core?.close();
    core = undefined;
    expect(spawns.every((s) => s.killed)).toBe(true);
  });
});
