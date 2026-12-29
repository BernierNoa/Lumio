import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { killProcessTree, lowerPriority } from '../process-utils';

type Obj = Record<string, unknown>;

/** Événement du flux SSE `/event` d'OpenCode. */
export interface OpenCodeServerEvent {
  type: string;
  properties: Obj;
}

export interface OpenCodeServerPoolOptions {
  /** Durée de vie d'un serveur inutilisé (il occupe environ 400 Mo). */
  idleMs?: number;
  /** Nombre maximal de serveurs gardés chauds sans tour en cours. */
  maxIdle?: number;
  startTimeoutMs?: number;
  /** Après un démarrage raté, durée pendant laquelle on n'essaie plus (repli sur `opencode run`). */
  retryAfterMs?: number;
  /** Un serveur est remplacé après ce nombre de tours, pour borner sa mémoire. */
  maxTurns?: number;
}

/** OpenCode envoie un battement toutes les 10 s : au-delà de ce silence, il est figé. */
const SILENCE_MS = 45_000;

const HOST = '127.0.0.1';
const USER = 'lumio';

/** Dates des fichiers de configuration et de comptes : un changement (ex. `opencode auth login`) impose un nouveau serveur. */
function configStamp(env: NodeJS.ProcessEnv, cwd: string): string {
  const data = env['XDG_DATA_HOME'] || join(homedir(), '.local', 'share');
  const config = env['XDG_CONFIG_HOME'] || join(homedir(), '.config');
  return [
    join(data, 'opencode', 'auth.json'),
    ...[join(config, 'opencode'), cwd].flatMap((d) => [
      join(d, 'opencode.json'),
      join(d, 'opencode.jsonc'),
    ]),
  ]
    .map((f) => {
      try {
        return String(statSync(f).mtimeMs);
      } catch {
        return '-';
      }
    })
    .join(':');
}

/** Un `opencode serve` local (127.0.0.1, mot de passe aléatoire), réservé à un seul tour à la fois. */
export class OpenCodeServer {
  turns = 0;
  idleTimer: NodeJS.Timeout | undefined;
  private exited = false;
  private readonly exitListeners = new Set<() => void>();
  private listener: ((e: OpenCodeServerEvent) => void) | null = null;
  private lastSeen = Date.now();
  private silence: NodeJS.Timeout | undefined;

  constructor(
    readonly key: string,
    private readonly child: ChildProcess,
    private readonly url: string,
    private readonly auth: string,
  ) {
    child.once('exit', () => {
      this.exited = true;
      clearInterval(this.silence);
      for (const cb of [...this.exitListeners]) cb();
      this.exitListeners.clear();
    });
    if (child.exitCode !== null || child.signalCode !== null) this.exited = true;
  }

  get alive(): boolean {
    return !this.exited;
  }

  onExit(cb: () => void): () => void {
    this.exitListeners.add(cb);
    return () => this.exitListeners.delete(cb);
  }

  /** Destinataire des événements du tour en cours (un seul tour à la fois). */
  listen(cb: ((e: OpenCodeServerEvent) => void) | null): void {
    this.listener = cb;
  }

  /** Répond-il encore ? (contrôle rapide avant de réutiliser un serveur resté inactif) */
  async healthy(): Promise<boolean> {
    try {
      const res = await fetch(`${this.url}/global/health`, {
        headers: { Authorization: this.auth },
        signal: AbortSignal.timeout(3_000),
      });
      await res.arrayBuffer();
      return res.ok && !this.exited;
    } catch {
      return false;
    }
  }

  private fetch(path: string, cwd: string, init: RequestInit): Promise<Response> {
    return fetch(`${this.url}${path}?directory=${encodeURIComponent(cwd)}`, {
      ...init,
      headers: { Authorization: this.auth, 'Content-Type': 'application/json' },
    });
  }

  /** Requête JSON ; lève une erreur avec le message d'OpenCode si la réponse n'est pas un succès. */
  async post(path: string, cwd: string, body: unknown = {}, timeoutMs = 60_000): Promise<unknown> {
    const res = await this.fetch(path, cwd, {
      method: 'POST',
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`OpenCode a répondu ${res.status} : ${text.slice(0, 500)}`);
    return text ? (JSON.parse(text) as unknown) : null;
  }

  /**
   * Ouvre l'UNIQUE flux d'événements du serveur, gardé jusqu'à son arrêt : le fermer puis le rouvrir à chaque tour fait
   * partir OpenCode 1.19.6 dans une boucle infinie (100 % CPU, SIGTERM ignoré). Flux perdu ou muet : serveur arrêté.
   */
  async connect(timeoutMs = 15_000): Promise<void> {
    const opening = new AbortController();
    const timer = setTimeout(() => opening.abort(), timeoutMs);
    const res = await fetch(`${this.url}/global/event`, {
      headers: { Authorization: this.auth },
      signal: opening.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok || !res.body) throw new Error(`Flux OpenCode indisponible (${res.status})`);
    this.lastSeen = Date.now();
    this.silence = setInterval(() => {
      if (Date.now() - this.lastSeen > SILENCE_MS) this.dispose();
    }, 10_000);
    this.silence.unref();
    void this.read(res.body.getReader());
  }

  private async read(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
    const decoder = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        this.lastSeen = Date.now();
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith('data:')) continue;
          let e: { type?: unknown; properties?: unknown } | undefined;
          try {
            e = (JSON.parse(line.slice(5)) as { payload?: typeof e }).payload;
          } catch {
            continue;
          }
          if (typeof e?.type === 'string')
            this.listener?.({ type: e.type, properties: (e.properties ?? {}) as Obj });
        }
      }
    } catch {
      /* flux coupé : le serveur est arrêté ci-dessous */
    }
    this.dispose();
  }

  /** Arrêt ; `now` : sans délai de grâce (le processus de Lumio se termine). */
  dispose(now = false): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.exited) return;
    killProcessTree(this.child, now ? 'SIGKILL' : 'SIGTERM', now ? 0 : 1_500);
  }
}

/**
 * Garde chauds quelques `opencode serve` pour éviter de redémarrer OpenCode à chaque message (plusieurs secondes de
 * chargement). Un serveur n'est réutilisé que pour un environnement strictement identique (clés, MCP, permissions).
 */
export class OpenCodeServerPool {
  private readonly servers = new Set<OpenCodeServer>();
  private readonly idle: OpenCodeServer[] = [];
  private readonly failedUntil = new Map<string, number>();
  private closed = false;
  private readonly onProcessExit = () => {
    for (const s of this.servers) s.dispose(true);
  };

  constructor(private readonly o: OpenCodeServerPoolOptions = {}) {}

  /** Serveur prêt pour un tour (réutilisé ou démarré). Lève si `opencode serve` est indisponible. */
  async acquire(binary: string, env: NodeJS.ProcessEnv, cwd: string): Promise<OpenCodeServer> {
    if (this.closed) throw new Error('Serveurs OpenCode arrêtés');
    if ((this.failedUntil.get(binary) ?? 0) > Date.now())
      throw new Error('Serveur OpenCode indisponible');
    const key = createHash('sha256')
      .update(JSON.stringify([binary, configStamp(env, cwd), Object.entries(env).sort()]))
      .digest('hex');
    for (;;) {
      const i = this.idle.findIndex((s) => s.key === key && s.alive);
      const reused = i >= 0 ? this.idle.splice(i, 1)[0] : undefined;
      if (!reused) break;
      if (reused.idleTimer) clearTimeout(reused.idleTimer);
      if (await reused.healthy()) {
        reused.turns++;
        return reused;
      }
      reused.dispose();
    }
    try {
      const server = await this.start(key, binary, env);
      server.turns++;
      return server;
    } catch (e) {
      this.failedUntil.set(binary, Date.now() + (this.o.retryAfterMs ?? 600_000));
      throw e;
    }
  }

  /** Fin de tour : le serveur reste chaud un moment, ou s'arrête s'il y en a déjà assez. */
  release(server: OpenCodeServer): void {
    server.listen(null);
    if (!server.alive) return;
    if (this.closed || server.turns >= (this.o.maxTurns ?? 40)) return server.dispose();
    this.idle.push(server);
    server.idleTimer = setTimeout(() => this.drop(server), this.o.idleMs ?? 300_000);
    server.idleTimer.unref();
    while (this.idle.length > (this.o.maxIdle ?? 2)) this.drop(this.idle[0]!);
  }

  dispose(): void {
    this.closed = true;
    for (const s of this.servers) s.dispose();
    this.idle.length = 0;
  }

  private drop(server: OpenCodeServer): void {
    const i = this.idle.indexOf(server);
    if (i >= 0) this.idle.splice(i, 1);
    server.dispose();
  }

  private start(key: string, binary: string, env: NodeJS.ProcessEnv): Promise<OpenCodeServer> {
    const password = randomBytes(24).toString('hex');
    const child = spawn(binary, ['serve', '--pure', '--hostname', HOST, '--port', '0'], {
      cwd: tmpdir(),
      env: { ...env, OPENCODE_SERVER_USERNAME: USER, OPENCODE_SERVER_PASSWORD: password },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    lowerPriority(child.pid, 10);
    return new Promise((resolve, reject) => {
      let out = '';
      const fail = (message: string) => {
        clearTimeout(timer);
        killProcessTree(child, 'SIGTERM', 2_000);
        reject(new Error(message));
      };
      const timer = setTimeout(
        () => fail('OpenCode ne démarre pas à temps'),
        this.o.startTimeoutMs ?? 45_000,
      );
      const onExit = () => fail('OpenCode s’est arrêté au démarrage');
      child.once('error', (e) => fail(e.message));
      child.once('exit', onExit);
      child.stderr.resume();
      const onData = (chunk: Buffer) => {
        out += chunk.toString('utf8');
        const url = /listening on (http:\/\/[\w.:-]+)/.exec(out)?.[1];
        if (!url) return;
        clearTimeout(timer);
        child.off('exit', onExit);
        child.stdout.off('data', onData);
        child.stdout.resume();
        const auth = `Basic ${Buffer.from(`${USER}:${password}`).toString('base64')}`;
        const server = new OpenCodeServer(key, child, url, auth);
        if (this.closed) {
          server.dispose();
          return reject(new Error('Serveurs OpenCode arrêtés'));
        }
        if (this.servers.size === 0) process.once('exit', this.onProcessExit);
        this.servers.add(server);
        server.onExit(() => {
          this.servers.delete(server);
          const i = this.idle.indexOf(server);
          if (i >= 0) this.idle.splice(i, 1);
          if (server.idleTimer) clearTimeout(server.idleTimer);
          if (this.servers.size === 0) process.off('exit', this.onProcessExit);
        });
        server.connect().then(
          () => resolve(server),
          (e: unknown) => {
            server.dispose();
            reject(e instanceof Error ? e : new Error(String(e)));
          },
        );
      };
      child.stdout.on('data', onData);
    });
  }
}
