import { CORE_SHUTDOWN, type CoreConnection, type CoreStatus } from '@lumio/protocol';
import { createServer } from 'node:net';

/** Processus enfant minimal (utilityProcess en production, faux en test). */
export interface ChildLike {
  stdout: { on(event: 'data', cb: (chunk: Buffer | string) => void): unknown } | null;
  stderr: { on(event: 'data', cb: (chunk: Buffer | string) => void): unknown } | null;
  on(event: 'exit', cb: (code: number | null) => void): unknown;
  on(event: 'message', cb: (message: unknown) => void): unknown;
  /** Canal privé vers le core (utilityProcess) : sert au pont de secrets. */
  postMessage?(message: unknown): void;
  kill(): boolean;
}

export type Spawner = (entry: string, args: string[], env: NodeJS.ProcessEnv) => ChildLike;

export interface SupervisorOptions {
  spawn: Spawner;
  /** Fichier d'entrée du core (packages/core/dist/bin.js). */
  entry: string;
  dataDir: string;
  engine: CoreConnection['engine'];
  port: number;
  token: string;
  /** Variables d'environnement supplémentaires (moteur fake, binaire SQLite…). */
  extraEnv?: NodeJS.ProcessEnv;
  maxRestarts?: number;
  backoffMs?: (attempt: number) => number;
  readyTimeoutMs?: number;
  /** Délai laissé au cœur pour s'arrêter proprement avant `kill()`. */
  stopGraceMs?: number;
  onStatus?: (status: CoreStatus) => void;
  /** Appelé pour chaque processus lancé (aussi après un redémarrage) : branche le pont de secrets. */
  onChild?: (child: ChildLike) => void;
  log?: (line: string) => void;
}

/** Port libre sur 127.0.0.1 (le core est ensuite lancé avec ce port). */
export function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

/**
 * Supervise le core (processus séparé) : attend `lumio-core.ready`, le redémarre avec backoff s'il plante
 * (même port et même jeton, le renderer se reconnecte tout seul), l'arrête proprement à la fermeture.
 * Le jeton n'est jamais journalisé : il est passé par l'environnement et masqué dans les logs.
 */
export class CoreSupervisor {
  private child: ChildLike | undefined;
  private stopping = false;
  private restarts = 0;
  private status: CoreStatus = { state: 'starting', restarts: 0 };
  private startedAt = 0;
  private readyResolvers: Array<(ok: boolean) => void> = [];

  constructor(private readonly o: SupervisorOptions) {}

  get connection(): CoreConnection {
    return { url: `ws://127.0.0.1:${this.o.port}`, token: this.o.token, engine: this.o.engine };
  }

  /** Tests : simule un plantage du cœur (le superviseur doit le redémarrer). */
  crashForTest(): void {
    this.child?.kill();
  }

  get currentStatus(): CoreStatus {
    return this.status;
  }

  /** Démarre le core ; résout `true` quand il est prêt, `false` s'il échoue définitivement. */
  start(): Promise<boolean> {
    const ready = new Promise<boolean>((resolve) => this.readyResolvers.push(resolve));
    this.spawnChild();
    return ready;
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const child = this.child;
    if (!child) return;
    await new Promise<void>((resolve) => {
      // Arrêt propre d'abord (le cœur ferme sessions, terminaux et serveurs MCP) ; kill() en dernier recours.
      const force = setTimeout(() => child.kill(), this.o.stopGraceMs ?? 5000);
      const giveUp = setTimeout(resolve, (this.o.stopGraceMs ?? 5000) + 3000);
      child.on('exit', () => {
        clearTimeout(force);
        clearTimeout(giveUp);
        resolve();
      });
      if (child.postMessage) child.postMessage({ type: CORE_SHUTDOWN });
      else child.kill();
    });
    this.child = undefined;
  }

  private set(status: Omit<CoreStatus, 'restarts'>): void {
    this.status = { ...status, restarts: this.restarts };
    this.o.onStatus?.(this.status);
  }

  private redact(text: string): string {
    return text.split(this.o.token).join('[REDACTED]');
  }

  private spawnChild(): void {
    this.startedAt = Date.now();
    let settled = false;
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...this.o.extraEnv,
      LUMIO_CORE_TOKEN: this.o.token,
      LUMIO_ENGINE: this.o.engine,
    };
    delete env['ANTHROPIC_API_KEY']; // jamais de clé API : seule la connexion `claude login` sert
    const child = this.o.spawn(
      this.o.entry,
      ['--data-dir', this.o.dataDir, '--port', String(this.o.port)],
      env,
    );
    this.child = child;
    this.o.onChild?.(child);

    const settle = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const r of this.readyResolvers.splice(0)) r(ok);
    };
    const timer = setTimeout(() => {
      this.o.log?.('délai de démarrage du core dépassé');
      child.kill();
    }, this.o.readyTimeoutMs ?? 90_000);

    let buffer = '';
    child.stdout?.on('data', (chunk) => {
      buffer += chunk.toString();
      let i: number;
      while ((i = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, i).trim();
        buffer = buffer.slice(i + 1);
        if (!line) continue;
        if (line.includes('lumio-core.ready')) {
          this.set({ state: 'ready' });
          settle(true);
        } else this.o.log?.(this.redact(line));
      }
    });
    child.stderr?.on('data', (chunk) => this.o.log?.(this.redact(chunk.toString().trimEnd())));

    child.on('exit', (code) => {
      clearTimeout(timer);
      if (this.stopping || this.child !== child) return;
      this.child = undefined;
      const stable = Date.now() - this.startedAt > 30_000;
      if (stable) this.restarts = 0;
      this.restarts += 1;
      const max = this.o.maxRestarts ?? 5;
      if (this.restarts > max) {
        this.set({
          state: 'failed',
          message: `Le cœur s'est arrêté (code ${code ?? '?'}) et ne redémarre pas.`,
        });
        settle(false);
        return;
      }
      const delay = (this.o.backoffMs ?? ((n) => Math.min(500 * 2 ** (n - 1), 8000)))(
        this.restarts,
      );
      this.set({
        state: 'restarting',
        message: `Le cœur s'est arrêté (code ${code ?? '?'}). Redémarrage…`,
      });
      setTimeout(() => {
        if (!this.stopping) this.spawnChild();
      }, delay);
    });
  }
}
