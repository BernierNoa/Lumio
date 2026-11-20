import type { CoreStatus } from '@lumio/protocol';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { CoreSupervisor, findFreePort, type ChildLike } from '../src/main/core-supervisor';

const TOKEN = 'secret-token-0123456789abcdef';

class FakeChild extends EventEmitter implements ChildLike {
  stdout = new EventEmitter() as unknown as ChildLike['stdout'];
  stderr = new EventEmitter() as unknown as ChildLike['stderr'];
  killed = false;
  kill() {
    this.killed = true;
    queueMicrotask(() => this.emit('exit', 0));
    return true;
  }
  out(line: string) {
    (this.stdout as unknown as EventEmitter).emit('data', Buffer.from(line + '\n'));
  }
  err(line: string) {
    (this.stderr as unknown as EventEmitter).emit('data', Buffer.from(line));
  }
}

const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));

function setup(over: Partial<ConstructorParameters<typeof CoreSupervisor>[0]> = {}) {
  const children: FakeChild[] = [];
  const spawned: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = [];
  const statuses: CoreStatus[] = [];
  const logs: string[] = [];
  const sup = new CoreSupervisor({
    spawn: (_entry, args, env) => {
      const c = new FakeChild();
      children.push(c);
      spawned.push({ args, env });
      return c;
    },
    entry: '/core/bin.js',
    dataDir: '/data',
    engine: 'fake',
    port: 41234,
    token: TOKEN,
    backoffMs: () => 5,
    onStatus: (s) => statuses.push(s),
    log: (l) => logs.push(l),
    ...over,
  });
  return { sup, children, spawned, statuses, logs };
}

describe('CoreSupervisor', () => {
  it('lance le core avec port, dossier de données et jeton par l’environnement (pas par argv)', async () => {
    const { sup, children, spawned } = setup();
    const ready = sup.start();
    children[0]!.out('{"event":"lumio-core.ready","url":"ws://127.0.0.1:41234"}');
    expect(await ready).toBe(true);
    expect(spawned[0]!.args).toEqual(['--data-dir', '/data', '--port', '41234']);
    expect(spawned[0]!.args.join(' ')).not.toContain(TOKEN);
    expect(spawned[0]!.env['LUMIO_CORE_TOKEN']).toBe(TOKEN);
    expect(spawned[0]!.env['LUMIO_ENGINE']).toBe('fake');
    expect(spawned[0]!.env['ANTHROPIC_API_KEY']).toBeUndefined();
    expect(sup.connection).toEqual({ url: 'ws://127.0.0.1:41234', token: TOKEN, engine: 'fake' });
    expect(sup.currentStatus.state).toBe('ready');
  });

  it('ne journalise jamais le jeton', async () => {
    const { sup, children, logs } = setup();
    void sup.start();
    children[0]!.out(`connexion avec ${TOKEN}`);
    children[0]!.err(`erreur ${TOKEN}`);
    await tick();
    expect(logs.join('\n')).not.toContain(TOKEN);
    expect(logs.join('\n')).toContain('[REDACTED]');
  });

  it('redémarre le core s’il plante, avec le même port et le même jeton, et signale l’état', async () => {
    const { sup, children, spawned, statuses } = setup();
    const ready = sup.start();
    children[0]!.out('lumio-core.ready');
    await ready;
    children[0]!.emit('exit', 1); // crash
    await tick(40);

    expect(children).toHaveLength(2);
    expect(spawned[1]!.args).toEqual(spawned[0]!.args);
    expect(spawned[1]!.env['LUMIO_CORE_TOKEN']).toBe(TOKEN);
    const restarting = statuses.find((s) => s.state === 'restarting');
    expect(restarting?.message).toMatch(/s'est arrêté \(code 1\)/);
    children[1]!.out('lumio-core.ready');
    expect(sup.currentStatus).toMatchObject({ state: 'ready', restarts: 1 });
  });

  it('abandonne après trop de plantages avec un message visible', async () => {
    const { sup, children, statuses } = setup({ maxRestarts: 2 });
    const ready = sup.start();
    for (let i = 0; i < 3; i++) {
      await tick(30);
      children[i]!.emit('exit', 7);
    }
    expect(await ready).toBe(false);
    expect(statuses.at(-1)).toMatchObject({ state: 'failed' });
    expect(statuses.at(-1)?.message).toMatch(/ne redémarre pas/);
    expect(children).toHaveLength(3);
  });

  it('stop() arrête le core proprement et ne le relance pas', async () => {
    const { sup, children } = setup();
    const ready = sup.start();
    children[0]!.out('lumio-core.ready');
    await ready;
    await sup.stop();
    expect(children[0]!.killed).toBe(true);
    await tick(40);
    expect(children).toHaveLength(1);
  });

  it('un core qui ne dit jamais « prêt » est tué après le délai', async () => {
    const { sup, children } = setup({ readyTimeoutMs: 20, maxRestarts: 0 });
    const ready = sup.start();
    await tick(60);
    expect(children[0]!.killed).toBe(true);
    expect(await ready).toBe(false);
  });

  it('findFreePort renvoie un port utilisable', async () => {
    const port = await findFreePort();
    expect(port).toBeGreaterThan(1023);
  });
});
