import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import WebSocket from 'ws';
import { FakeAdapter } from './adapters/fake';
import { findClaudeBinary } from './claude-check';
import { silentLogger } from './logger';
import { startCore } from './server';
import { loadNodePty } from './terminal';

/**
 * Auto-diagnostic du cœur empaqueté. Vérifie, dans le runtime où il s'exécute (Electron en production) :
 * SQLite natif, node-pty (ConPTY sous Windows), binaire du SDK Claude, démarrage du serveur et réponse WebSocket.
 * Imprime UNE ligne JSON `{"event":"lumio-core.selftest", ok, checks}` et renvoie le code de sortie.
 * Rien n'est lu des données de l'utilisateur : base en mémoire, aucun appel à Claude.
 */
export async function runSelfTest(): Promise<number> {
  const checks: Record<string, { ok: boolean; detail?: string }> = {};
  const step = async (name: string, fn: () => Promise<string | undefined>) => {
    try {
      checks[name] = { ok: true, ...(await fn().then((d) => (d ? { detail: d } : {}))) };
    } catch (e) {
      checks[name] = { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
  };

  await step('sqlite', async () => {
    const Database = createRequire(import.meta.url)('better-sqlite3') as new (f: string) => {
      prepare(sql: string): { get(): unknown };
      close(): void;
    };
    const db = new Database(':memory:');
    const row = db.prepare('select sqlite_version() as v').get() as { v: string };
    db.close();
    return `SQLite ${row.v}`;
  });

  await step('node-pty', async () => {
    const spawn = await loadNodePty();
    const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';
    const args = process.platform === 'win32' ? ['/c', 'echo lumio-pty'] : ['-c', 'echo lumio-pty'];
    const out = await new Promise<string>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('node-pty : délai dépassé')), 15_000);
      let data = '';
      const p = spawn({
        file: shell,
        args,
        cwd: process.cwd(),
        cols: 80,
        rows: 24,
        env: process.env as Record<string, string>,
      });
      p.onData((d) => (data += d));
      p.onExit(() => {
        clearTimeout(t);
        resolve(data);
      });
    });
    if (!out.includes('lumio-pty')) throw new Error('sortie inattendue');
    return 'ConPTY/pty OK';
  });

  await step('claude-binary', async () => {
    const bin = findClaudeBinary();
    if (bin === 'claude' || !existsSync(bin))
      throw new Error('binaire du SDK Claude introuvable dans le paquet');
    return bin.replace(/.*node_modules[\\/]/, '…/');
  });

  await step('core', async () => {
    const token = 'selftest-token-0123456789abcdef';
    const core = await startCore({
      token,
      dataDir: ':memory:',
      logger: silentLogger,
      adapters: { fake: new FakeAdapter({ fixture: [] }) },
    });
    try {
      const reply = await new Promise<{ info?: { version?: string } }>((resolve, reject) => {
        const ws = new WebSocket(`${core.url}/?token=${token}`);
        const t = setTimeout(() => reject(new Error('WebSocket : délai dépassé')), 10_000);
        ws.on('open', () => ws.send(JSON.stringify({ id: '1', type: 'core.info' })));
        ws.on('message', (d) => {
          const m = JSON.parse(d.toString()) as {
            type: string;
            data?: { info?: { version?: string } };
          };
          if (m.type === 'reply') {
            clearTimeout(t);
            ws.close();
            resolve(m.data ?? {});
          }
        });
        ws.on('error', reject);
      });
      return `cœur ${reply.info?.version ?? '?'} répond`;
    } finally {
      await core.close();
    }
  });

  const ok = Object.values(checks).every((c) => c.ok);
  process.stdout.write(
    `${JSON.stringify({ event: 'lumio-core.selftest', ok, node: process.version, electron: process.versions['electron'], checks })}\n`,
  );
  return ok ? 0 : 1;
}
