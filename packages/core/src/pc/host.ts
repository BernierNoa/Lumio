import { spawn, type ChildProcess } from 'node:child_process';
import { win32 } from 'node:path';
import type { Logger } from '../logger';
import { HOST_SCRIPT, REPLY_PREFIX } from './script';

/** Actions sur la machine où tourne le cœur. Injectable : les tests ne touchent jamais au vrai PC. */
export interface PcBackend {
  call(op: string, args?: Record<string, unknown>): Promise<unknown>;
  close(): void;
}

export interface PowerShellPcOptions {
  logger?: Logger;
  /** Programme parlant le même protocole (tests). */
  command?: { file: string; args: string[] };
  /** Compilation comprise (défaut : 30 s). */
  startTimeoutMs?: number;
  callTimeoutMs?: number;
  /** Arrêt de PowerShell après ce temps sans demande (défaut : 5 min). */
  idleMs?: number;
}

interface Reply {
  id: number;
  ok: boolean;
  value?: unknown;
  error?: string;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const encode = (s: string) => Buffer.from(s, 'utf8').toString('base64');

/**
 * Environnement hérité par les applications ouvertes : sans les variables internes de Lumio (jeton du cœur) ni
 * celles d'Electron, qui empêcheraient VS Code ou Discord de démarrer. `PSModulePath` est recalculé par PowerShell.
 */
export function pcEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([k]) => !/^(LUMIO_|ELECTRON_|NODE_OPTIONS$|PSModulePath$)/i.test(k),
    ),
  );
}

/** Garde un Windows PowerShell ouvert : le démarrer et compiler à chaque ordre prendrait plus d'une seconde. */
export class PowerShellPc implements PcBackend {
  private child: ChildProcess | null = null;
  private ready: Promise<void> | null = null;
  private readonly pending = new Map<number, Pending>();
  private seq = 0;
  private idle: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(private readonly o: PowerShellPcOptions = {}) {}

  async call(op: string, args: Record<string, unknown> = {}): Promise<unknown> {
    if (this.closed) throw new Error('Lumio s’arrête.');
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    try {
      this.ready ??= this.start();
      await this.ready;
      const id = ++this.seq;
      const reply = this.wait(id, this.o.callTimeoutMs ?? 20_000);
      this.child?.stdin?.write(`Invoke-Lumio '${encode(JSON.stringify({ id, op, args }))}'\n`);
      return await reply;
    } finally {
      if (!this.pending.size && this.child) {
        if (this.idle) clearTimeout(this.idle);
        this.idle = setTimeout(() => this.stop(new Error('Inactif.')), this.o.idleMs ?? 5 * 60_000);
        this.idle.unref?.();
      }
    }
  }

  close(): void {
    this.closed = true;
    this.stop(new Error('Lumio s’arrête.'));
  }

  private wait(id: number, ms: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      // Un hôte muet est peut-être bloqué au milieu d'une action : on repart d'un processus neuf.
      const timer = setTimeout(() => this.stop(new Error('Windows ne répond pas à temps.')), ms);
      this.pending.set(id, { resolve, reject, timer });
    });
  }

  private start(): Promise<void> {
    const command = this.o.command ?? {
      file: win32.join(
        process.env['SystemRoot'] ?? 'C:\\Windows',
        'System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      ),
      args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '-'],
    };
    const child = spawn(command.file, command.args, {
      env: pcEnv(process.env),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    const lost = (why: string) => {
      if (this.child === child) this.stop(new Error(why));
    };
    child.on('error', (e) => lost(`PowerShell est introuvable ou bloqué : ${e.message}`));
    child.on('exit', () => lost('PowerShell s’est arrêté.'));
    child.stdin.on('error', () => lost('PowerShell s’est arrêté.'));
    child.stderr.on('data', (d: Buffer) =>
      this.o.logger?.warn('contrôle du PC', { stderr: d.toString().slice(0, 500) }),
    );
    let buffer = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      buffer += chunk;
      let end: number;
      while ((end = buffer.indexOf('\n')) >= 0) {
        this.onLine(buffer.slice(0, end).trim());
        buffer = buffer.slice(end + 1);
      }
    });
    const ready = this.wait(0, this.o.startTimeoutMs ?? 30_000).then(
      () => undefined,
      (e: unknown) => {
        if (this.child === child) this.stop(new Error('Démarrage impossible.'));
        throw e;
      },
    );
    child.stdin.write(
      `. ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encode(HOST_SCRIPT)}'))))\n`,
    );
    return ready;
  }

  private onLine(line: string): void {
    if (!line.startsWith(REPLY_PREFIX)) return;
    let reply: Reply;
    try {
      reply = JSON.parse(
        Buffer.from(line.slice(REPLY_PREFIX.length), 'base64').toString('utf8'),
      ) as Reply;
    } catch {
      return;
    }
    const waiting = this.pending.get(reply.id);
    if (!waiting) return;
    this.pending.delete(reply.id);
    clearTimeout(waiting.timer);
    if (reply.ok) waiting.resolve(reply.value);
    else waiting.reject(new Error(reply.error || 'Action refusée par Windows.'));
  }

  private stop(why: Error): void {
    const child = this.child;
    this.child = null;
    this.ready = null;
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(why);
    }
    this.pending.clear();
    child?.kill();
  }
}
