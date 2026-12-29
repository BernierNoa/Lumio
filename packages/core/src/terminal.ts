import { ProtocolError, type TerminalInfo } from '@lumio/protocol';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { findClaudeBinary } from './claude-check';

/** Taille max de l'historique conservé par terminal (rejoué après un rechargement de l'UI). */
export const HISTORY_LIMIT = 256 * 1024;

/** Sous-ensemble de node-pty utilisé ici : permet une fabrique factice dans les tests. */
export interface PtyProcess {
  readonly pid: number;
  onData(listener: (data: string) => void): void;
  onExit(listener: (e: { exitCode: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  /** Tue le shell et ses descendants, et n'aboutit qu'une fois fait (Windows). */
  killTree?(): Promise<void>;
}

export interface PtySpawnOptions {
  file: string;
  args: string[];
  cwd: string;
  cols: number;
  rows: number;
  env: Record<string, string>;
}

export type PtyFactory = (options: PtySpawnOptions) => PtyProcess;

/** Shell par défaut : PowerShell sous Windows (ConPTY), sinon le shell de l'utilisateur. */
export function defaultShell(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): { file: string; args: string[] } {
  if (platform === 'win32') return { file: 'powershell.exe', args: ['-NoLogo'] };
  const shell = env['SHELL'];
  return { file: shell && existsSync(shell) ? shell : '/bin/bash', args: [] };
}

/** Dossier du binaire officiel de Claude Code livré avec Lumio (`undefined` si on retombe sur le `claude` du PATH). */
export function bundledClaudeDir(binary: string = findClaudeBinary()): string | undefined {
  return path.isAbsolute(binary) && existsSync(binary) ? path.dirname(binary) : undefined;
}

/**
 * Environnement du terminal : celui de l'utilisateur, sans les secrets du cœur (`LUMIO_*`).
 * `prependToPath` : dossier ajouté en tête du PATH, pour que `claude` fonctionne dans le terminal de Lumio même si
 * Claude Code n'est pas installé séparément (Lumio embarque le binaire officiel ; l'accueil dit de lancer `claude login`).
 */
export function terminalEnv(
  source: NodeJS.ProcessEnv = process.env,
  prependToPath?: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(source)) {
    if (v === undefined || k.startsWith('LUMIO_')) continue;
    env[k] = v;
  }
  if (prependToPath) {
    // Windows : la variable s'appelle `Path` ; on ne crée jamais un second `PATH` à côté.
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    env[key] = env[key] ? `${prependToPath}${path.delimiter}${env[key]}` : prependToPath;
  }
  env['TERM'] = 'xterm-256color';
  env['COLORTERM'] = 'truecolor';
  return env;
}

/**
 * Windows : `kill()` de node-pty annonce la sortie avant que le shell soit mort (il le tue ensuite depuis un
 * processus auxiliaire). Si le cœur s'arrête entre-temps, le shell reste orphelin : on le tue nous-mêmes, d'abord.
 */
function killWindowsTree(pid: number): Promise<void> {
  const taskkill = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  return new Promise((resolve) => {
    execFile(
      taskkill,
      ['/PID', String(pid), '/T', '/F'],
      { windowsHide: true, timeout: 2000 },
      (error) => {
        if (error) {
          try {
            process.kill(pid);
          } catch {
            /* déjà terminé */
          }
        }
        resolve();
      },
    );
  });
}

/** Charge node-pty à la demande : s'il manque (binaire non compilé), seul le terminal est indisponible. */
export async function loadNodePty(): Promise<PtyFactory> {
  try {
    const mod = await import('node-pty');
    const spawn = mod.spawn ?? (mod as unknown as { default: typeof mod }).default.spawn;
    return (o) => {
      const pty: PtyProcess = spawn(o.file, o.args, {
        name: 'xterm-256color',
        cols: o.cols,
        rows: o.rows,
        cwd: o.cwd,
        env: o.env,
        ...(process.platform === 'win32' ? { useConpty: true } : {}),
      });
      if (process.platform === 'win32') pty.killTree = () => killWindowsTree(pty.pid);
      return pty;
    };
  } catch (e) {
    throw new ProtocolError(
      'pty_unavailable',
      `Terminal indisponible : node-pty n'a pas pu être chargé (${e instanceof Error ? e.message : String(e)})`,
    );
  }
}

interface Entry {
  id: string;
  projectId: string;
  title: string;
  pty: PtyProcess;
  history: string;
  exited: boolean;
  exitCode: number | null;
  exitWaiters: Array<() => void>;
}

export interface TerminalListener {
  data(terminalId: string, data: string): void;
  exit(terminalId: string, code: number | null): void;
}

/**
 * Terminaux intégrés (fonctionnalité volontaire de l'utilisateur, jamais pilotée par l'agent).
 * Le dossier de travail est TOUJOURS celui du projet, résolu par l'appelant : le client ne le choisit pas.
 */
export class TerminalManager {
  private readonly terminals = new Map<string, Entry>();
  private counters = new Map<string, number>();
  private factory: PtyFactory | undefined;

  constructor(
    private readonly listener: TerminalListener,
    factory?: PtyFactory,
    private readonly shell: () => { file: string; args: string[] } = () => defaultShell(),
  ) {
    this.factory = factory;
  }

  async open(projectId: string, cwd: string, cols: number, rows: number): Promise<TerminalInfo> {
    if (!existsSync(cwd))
      throw new ProtocolError('invalid_path', `Dossier du projet introuvable : ${cwd}`);
    this.factory ??= await loadNodePty();
    const { file, args } = this.shell();
    let pty: PtyProcess;
    try {
      pty = this.factory({
        file,
        args,
        cwd,
        cols,
        rows,
        env: terminalEnv(undefined, bundledClaudeDir()),
      });
    } catch (e) {
      if (e instanceof ProtocolError) throw e;
      throw new ProtocolError(
        'pty_unavailable',
        `Impossible de lancer ${file} : ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const n = (this.counters.get(projectId) ?? 0) + 1;
    this.counters.set(projectId, n);
    const entry: Entry = {
      id: randomUUID(),
      projectId,
      title: `Terminal ${n}`,
      pty,
      history: '',
      exited: false,
      exitCode: null,
      exitWaiters: [],
    };
    this.terminals.set(entry.id, entry);
    pty.onData((data) => {
      entry.history += data;
      if (entry.history.length > HISTORY_LIMIT) entry.history = entry.history.slice(-HISTORY_LIMIT);
      this.listener.data(entry.id, data);
    });
    pty.onExit(({ exitCode }) => {
      entry.exited = true;
      entry.exitCode = exitCode;
      for (const w of entry.exitWaiters.splice(0)) w();
      this.listener.exit(entry.id, exitCode);
    });
    return this.info(entry);
  }

  private require(id: string): Entry {
    const e = this.terminals.get(id);
    if (!e) throw new ProtocolError('unknown_terminal', `Terminal inconnu : ${id}`);
    return e;
  }

  private info(e: Entry): TerminalInfo {
    return {
      id: e.id,
      projectId: e.projectId,
      title: e.title,
      history: e.history,
      exited: e.exited,
      exitCode: e.exitCode,
    };
  }

  list(projectId: string): TerminalInfo[] {
    return [...this.terminals.values()]
      .filter((t) => t.projectId === projectId)
      .map((t) => this.info(t));
  }

  write(id: string, data: string): void {
    const e = this.require(id);
    if (!e.exited) e.pty.write(data);
  }

  resize(id: string, cols: number, rows: number): void {
    const e = this.require(id);
    if (!e.exited) e.pty.resize(cols, rows);
  }

  /** Tue le processus (s'il vit encore), attend sa sortie, puis oublie le terminal. */
  async close(id: string): Promise<void> {
    const e = this.require(id);
    this.terminals.delete(id);
    await this.kill(e);
  }

  async closeProject(projectId: string): Promise<void> {
    await Promise.all(this.list(projectId).map((t) => this.close(t.id)));
  }

  /** Arrêt du cœur : aucun processus ne doit survivre. */
  async dispose(): Promise<void> {
    const all = [...this.terminals.values()];
    this.terminals.clear();
    await Promise.all(all.map((e) => this.kill(e)));
  }

  private async kill(e: Entry): Promise<void> {
    if (e.exited) return;
    await e.pty.killTree?.();
    if (e.exited) return;
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3000); // ne bloque jamais l'arrêt
      e.exitWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
      try {
        e.pty.kill();
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }

  /** PID des terminaux vivants (tests : vérifier qu'aucun processus ne reste). */
  pids(): number[] {
    return [...this.terminals.values()].filter((t) => !t.exited).map((t) => t.pty.pid);
  }
}
