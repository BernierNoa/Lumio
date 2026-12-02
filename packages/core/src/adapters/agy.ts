import type { Engine, PermissionMode } from '@lumio/protocol';
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import {
  AGY_CAPABILITIES,
  type AdapterSession,
  type AdapterSink,
  type AdapterStartOptions,
  type AgentAdapter,
} from '../adapter';
import { prepareAgyMcp, type AgyMcpPrepared } from '../mcp/provider-config';
import { redactSecrets } from '../mcp/redact';
import { AgyEventMapper, agyConversationIdOf } from './agy-mapper';

export interface AgyAdapterOptions {
  /** Binaire Antigravity CLI (défaut : `agy`). */
  binary?: string;
  /** Retire GEMINI_API_KEY / GOOGLE_API_KEY : seule la connexion du CLI officiel est utilisée. Défaut : true. */
  stripApiKey?: boolean;
  env?: NodeJS.ProcessEnv;
}

/**
 * Adaptateur Antigravity CLI (`agy -p= --output-format stream-json --input-format stream-json`).
 * Entrée en streaming NDJSON, modèles dynamiques via `agy models`, permissions statiques en mode headless.
 * Aucun jeton OAuth lu ; seul le binaire officiel non modifié est invoqué sur action de l'utilisateur.
 */
export class AgyAdapter implements AgentAdapter {
  readonly engine: Engine = 'agy';
  readonly capabilities = AGY_CAPABILITIES;

  constructor(private readonly options: AgyAdapterOptions = {}) {}

  start(start: AdapterStartOptions, sink: AdapterSink): AdapterSession {
    return new AgySession(this.options, start, sink);
  }
}

class AgySession implements AdapterSession {
  private readonly mapper: AgyEventMapper;
  private readonly mcpPrepared: AgyMcpPrepared | null;
  private child: ChildProcess | null = null;
  private convId: string | null;
  private mode: PermissionMode;
  private closed = false;
  private interrupted = false;

  constructor(
    private readonly opts: AgyAdapterOptions,
    private readonly start: AdapterStartOptions,
    private readonly sink: AdapterSink,
  ) {
    this.mapper = new AgyEventMapper(start.secretValues ?? []);
    this.convId = start.resume ?? null;
    this.mode = start.permissionMode;
    const servers = start.mcpServers ?? {};
    this.mcpPrepared = Object.keys(servers).length ? prepareAgyMcp(servers) : null;
    if (Object.keys(servers).length) {
      this.sink.emit({
        type: 'mcp.status',
        servers: Object.keys(servers).map((name) => ({ name, status: 'pending' as const })),
      });
    }
    this.spawnProcess();
  }

  private agyMode(): 'plan' | 'accept-edits' | 'auto' {
    // Chat (pas de mode « sans outil ») : `auto` laisse l'agent travailler sans rien de dangereux ni écriture non validée.
    if (this.mode === 'plan') return 'plan';
    return this.start.restrictTools ? 'auto' : 'accept-edits';
  }

  private buildEnv(): NodeJS.ProcessEnv {
    const env = { ...(this.opts.env ?? process.env) };
    if (this.opts.stripApiKey !== false) {
      delete env['GEMINI_API_KEY'];
      delete env['GOOGLE_API_KEY'];
    }
    return env;
  }

  private spawnProcess(): void {
    const binary = this.opts.binary ?? process.env['LUMIO_AGY_BIN'] ?? 'agy';
    const args = [
      '-p=',
      '--output-format',
      'stream-json',
      '--input-format',
      'stream-json',
      '--mode',
      this.agyMode(),
    ];
    if (this.start.model) args.push('--model', this.start.model);
    if (this.convId) args.push('--conversation', this.convId);
    if (this.mcpPrepared)
      args.push('--settings', this.mcpPrepared.settingsPath, '--add-dir', this.mcpPrepared.dir);

    const child = spawn(binary, args, {
      cwd: this.start.cwd,
      env: this.buildEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;

    let stderrBuf = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBuf.length < 16_000) stderrBuf += chunk.toString('utf8');
    });

    if (child.stdout) {
      const rl = createInterface({ input: child.stdout });
      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          return;
        }
        const cid = agyConversationIdOf(parsed);
        if (cid && !this.convId) {
          this.convId = cid;
          this.sink.setEngineSessionId(cid);
        }
        for (const draft of this.mapper.map(parsed)) {
          this.sink.emit(draft);
        }
      });
    }

    child.on('error', (err) => {
      if (this.child === child) this.child = null;
      if (!this.closed) this.sink.crash(err);
    });

    child.on('exit', (code) => {
      if (this.child === child) this.child = null;
      if (this.closed) return;
      if (this.interrupted) {
        this.interrupted = false;
        this.sink.emit({ type: 'turn.completed', reason: 'interrupted', durationMs: 0 });
        if (this.convId) this.spawnProcess();
      } else if (code !== 0 && code !== null) {
        const msg = redactSecrets(
          stderrBuf.trim() || `Antigravity CLI terminé avec le code ${code}`,
          this.start.secretValues ?? [],
        );
        this.sink.crash(new Error(msg));
      }
    });
  }

  send(text: string): void {
    if (this.closed) return;
    if (!this.child || this.child.killed || !this.child.stdin?.writable) {
      this.spawnProcess();
    }
    const payload = JSON.stringify({ event: 'user', message: { role: 'user', content: text } });
    this.child?.stdin?.write(`${payload}\n`);
  }

  async interrupt(): Promise<void> {
    if (!this.child) return;
    this.interrupted = true;
    this.mapper.markInterrupted();
    this.child.kill('SIGINT');
    await Promise.resolve();
  }

  async setMode(mode: PermissionMode): Promise<void> {
    this.mode = mode;
    await Promise.resolve();
  }

  async setModel(): Promise<void> {
    await Promise.resolve();
  }

  respondPermission(): void {
    // Non supporté : permissions statiques uniquement (`capabilities.dynamicPermissions === false`).
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.child) {
      try {
        this.child.stdin?.end();
      } catch {
        /* ignore */
      }
      this.child.kill('SIGTERM');
      this.child = null;
    }
    this.mcpPrepared?.cleanup();
    await Promise.resolve();
  }
}
