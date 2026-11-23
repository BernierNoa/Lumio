import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HISTORY_LIMIT,
  TerminalManager,
  defaultShell,
  loadNodePty,
  bundledClaudeDir,
  terminalEnv,
  type PtyFactory,
  type PtyProcess,
  type PtySpawnOptions,
} from '../src/terminal';
import { waitFor } from './helpers';

class FakePty implements PtyProcess {
  static next = 1000;
  readonly pid = FakePty.next++;
  written: string[] = [];
  size: [number, number];
  killed = false;
  private data: Array<(d: string) => void> = [];
  private exit: Array<(e: { exitCode: number }) => void> = [];
  constructor(readonly options: PtySpawnOptions) {
    this.size = [options.cols, options.rows];
  }
  onData(l: (d: string) => void) {
    this.data.push(l);
  }
  onExit(l: (e: { exitCode: number }) => void) {
    this.exit.push(l);
  }
  write(d: string) {
    this.written.push(d);
    this.emit(`echo:${d}`);
  }
  resize(c: number, r: number) {
    this.size = [c, r];
  }
  kill() {
    this.killed = true;
    queueMicrotask(() => this.exit.forEach((l) => l({ exitCode: 143 })));
  }
  emit(d: string) {
    this.data.forEach((l) => l(d));
  }
}

let root: string;
let spawned: FakePty[];
let events: string[];
let manager: TerminalManager;
const factory: PtyFactory = (o) => {
  const p = new FakePty(o);
  spawned.push(p);
  return p;
};

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'lumio-term-'));
  spawned = [];
  events = [];
  manager = new TerminalManager(
    {
      data: (id, d) => events.push(`data:${id}:${d}`),
      exit: (id, c) => events.push(`exit:${id}:${c}`),
    },
    factory,
  );
});
afterEach(async () => {
  await manager.dispose();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // Windows : le shell ferme son cwd avec retard
});

describe('TerminalManager (fabrique factice)', () => {
  it('crée dans le dossier du projet, ouvre plusieurs onglets, numérote', async () => {
    const a = await manager.open('p1', root, 80, 24);
    const b = await manager.open('p1', root, 100, 30);
    await manager.open('p2', root, 80, 24);
    expect([a.title, b.title]).toEqual(['Terminal 1', 'Terminal 2']);
    expect(spawned[0]?.options.cwd).toBe(root);
    expect(spawned[1]?.size).toEqual([100, 30]);
    expect(manager.list('p1')).toHaveLength(2);
    expect(manager.list('p2')).toHaveLength(1);
  });

  it('écrit, redimensionne, diffuse la sortie et garde l’historique', async () => {
    const t = await manager.open('p', root, 80, 24);
    manager.write(t.id, 'ls\r');
    manager.resize(t.id, 120, 40);
    expect(spawned[0]?.written).toEqual(['ls\r']);
    expect(spawned[0]?.size).toEqual([120, 40]);
    expect(events).toContain(`data:${t.id}:echo:ls\r`);
    expect(manager.list('p')[0]?.history).toBe('echo:ls\r');
  });

  it('borne l’historique', async () => {
    const t = await manager.open('p', root, 80, 24);
    spawned[0]?.emit('x'.repeat(HISTORY_LIMIT + 5000));
    spawned[0]?.emit('FIN');
    const h = manager.list('p').find((x) => x.id === t.id)?.history ?? '';
    expect(h.length).toBe(HISTORY_LIMIT);
    expect(h.endsWith('FIN')).toBe(true);
  });

  it('fermeture : processus tué, terminal oublié ; id inconnu refusé', async () => {
    const t = await manager.open('p', root, 80, 24);
    await manager.close(t.id);
    expect(spawned[0]?.killed).toBe(true);
    expect(manager.list('p')).toHaveLength(0);
    expect(events.some((e) => e.startsWith(`exit:${t.id}`))).toBe(true);
    expect(() => manager.write(t.id, 'x')).toThrowError(/inconnu/);
    await expect(manager.close(t.id)).rejects.toMatchObject({ code: 'unknown_terminal' });
  });

  it('sortie du shell : marqué terminé, plus d’écriture', async () => {
    const t = await manager.open('p', root, 80, 24);
    spawned[0]?.kill();
    await waitFor(() => manager.list('p')[0]?.exited, 1000, 'exit');
    expect(manager.list('p')[0]).toMatchObject({ exited: true, exitCode: 143 });
    manager.write(t.id, 'ignoré');
    expect(spawned[0]?.written).toEqual([]);
  });

  it('nettoyage : closeProject et dispose tuent tout', async () => {
    await manager.open('p1', root, 80, 24);
    await manager.open('p1', root, 80, 24);
    await manager.open('p2', root, 80, 24);
    await manager.closeProject('p1');
    expect(spawned.map((p) => p.killed)).toEqual([true, true, false]);
    expect(manager.pids()).toHaveLength(1);
    await manager.dispose();
    expect(spawned.every((p) => p.killed)).toBe(true);
    expect(manager.pids()).toHaveLength(0);
  });

  it('refuse un dossier inexistant', async () => {
    await expect(manager.open('p', path.join(root, 'nope'), 80, 24)).rejects.toMatchObject({
      code: 'invalid_path',
    });
  });

  it('shell par défaut : PowerShell sous Windows, shell utilisateur ailleurs', () => {
    expect(defaultShell('win32')).toEqual({ file: 'powershell.exe', args: ['-NoLogo'] });
    // Fichier réellement présent sur tout hôte (`/bin/sh` n'existe pas sur le disque d'un runner Windows).
    expect(defaultShell('linux', { SHELL: process.execPath }).file).toBe(process.execPath);
    expect(defaultShell('linux', { SHELL: '/inexistant' }).file).toBe('/bin/bash');
  });

  it('l’environnement du terminal ne contient pas les secrets du cœur', () => {
    const env = terminalEnv({ PATH: '/bin', LUMIO_CORE_TOKEN: 'secret', HOME: '/h' });
    expect(env['LUMIO_CORE_TOKEN']).toBeUndefined();
    expect(env['PATH']).toBe('/bin');
    expect(env['TERM']).toBe('xterm-256color');
  });

  it('place le dossier de Claude Code en tête du PATH (clé `Path` de Windows respectée)', () => {
    const d = path.delimiter;
    expect(terminalEnv({ PATH: '/bin' }, '/opt/claude')['PATH']).toBe(`/opt/claude${d}/bin`);
    const win = terminalEnv({ Path: 'C:\\Windows' }, 'C:\\Lumio');
    expect(win['Path']).toBe(`C:\\Lumio${d}C:\\Windows`);
    expect(win['PATH']).toBeUndefined();
    expect(terminalEnv({}, '/opt/claude')['PATH']).toBe('/opt/claude');
    expect(terminalEnv({ PATH: '/bin' })['PATH']).toBe('/bin');
  });

  it('bundledClaudeDir : dossier du binaire embarqué, rien pour un simple `claude`', () => {
    expect(bundledClaudeDir('claude')).toBeUndefined();
    expect(bundledClaudeDir(process.execPath)).toBe(path.dirname(process.execPath));
  });
});

const ptyAvailable = await loadNodePty().then(
  () => true,
  () => false,
);

const win = process.platform === 'win32';

describe.skipIf(!ptyAvailable)('node-pty réel', () => {
  it('exécute une commande dans le cwd du projet, puis ne laisse aucun processus', async () => {
    let out = '';
    const real = new TerminalManager(
      { data: (_id, d) => (out += d), exit: () => undefined },
      undefined,
      () => (win ? defaultShell('win32') : { file: '/bin/sh', args: [] }), // PowerShell (ConPTY) sous Windows
    );
    const t = await real.open('p', realpathSync.native(root), 80, 24);
    const pid = real.pids()[0] as number;
    real.write(
      t.id,
      win ? '(Get-Location).Path; echo lumio-$(20+22)\r' : 'pwd; echo lumio-$((20+22))\r',
    );
    await waitFor(() => out.includes('lumio-42') && out, 15_000, 'sortie du shell');
    expect(out).toContain(realpathSync.native(root));
    await real.close(t.id);
    await waitFor(
      () => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      },
      3000,
      'processus terminé',
    );
  });
});
