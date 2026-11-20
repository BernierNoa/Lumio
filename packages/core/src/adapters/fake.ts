import type { AgentEventDraft, Engine, PermissionDecision, PermissionMode } from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { AdapterSession, AdapterSink, AdapterStartOptions, AgentAdapter } from '../adapter';
import { SdkEventMapper } from './claude-mapper';

/**
 * Format d'une fixture JSONL : une ligne = un message brut du SDK (rejoué via le même mapper que
 * ClaudeAdapter), ou une directive :
 *  - `{"$fake":"permission","tool":…,"input":…,"suggestions":[…]}` : demande de permission, le rejeu attend la réponse ;
 *  - `{"$fake":"delay","ms":N}` ; `{"$fake":"crash","message":…}` : plante l'adaptateur.
 * Un champ `"$when":"allow"|"deny"` sur n'importe quelle ligne la rend conditionnelle à la dernière décision.
 */
export interface FakeAdapterOptions {
  /** Chemin d'une fixture JSONL, ou lignes déjà chargées. */
  fixture: string | readonly Record<string, unknown>[];
  /** Délai entre deux lignes (ms), fixe ou calculé. Défaut : 0. */
  delayMs?: number | ((index: number, line: Record<string, unknown>) => number);
}

export function loadFixture(path: string): Record<string, unknown>[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

export class FakeAdapter implements AgentAdapter {
  readonly engine: Engine = 'fake';
  constructor(private readonly options: FakeAdapterOptions) {}

  start(start: AdapterStartOptions, sink: AdapterSink): AdapterSession {
    const lines =
      typeof this.options.fixture === 'string'
        ? loadFixture(this.options.fixture)
        : [...this.options.fixture];
    return new FakeSession(lines, this.options.delayMs ?? 0, start, sink);
  }
}

class FakeSession implements AdapterSession {
  private mode: PermissionMode;
  private running = false;
  private aborted = false;
  private wake: (() => void) | undefined;
  private pending = new Map<
    string,
    (d: { decision: PermissionDecision; message?: string }) => void
  >();
  private permissionCounter = 0;

  constructor(
    private readonly lines: Record<string, unknown>[],
    private readonly delayMs: NonNullable<FakeAdapterOptions['delayMs']>,
    start: AdapterStartOptions,
    private readonly sink: AdapterSink,
  ) {
    this.mode = start.permissionMode;
    sink.setEngineSessionId(start.resume ?? `fake-${randomUUID()}`);
  }

  send(): void {
    if (this.running) return;
    this.running = true;
    this.aborted = false;
    this.runTurn()
      .catch((e: unknown) => this.sink.crash(e))
      .finally(() => {
        this.running = false;
      });
  }

  private async sleep(ms: number): Promise<void> {
    if (ms <= 0 || this.aborted) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      this.wake = () => {
        clearTimeout(t);
        resolve();
      };
    });
    this.wake = undefined;
  }

  private async runTurn(): Promise<void> {
    const mapper = new SdkEventMapper();
    let last: 'allow' | 'deny' | undefined;
    const emit = (drafts: AgentEventDraft[]) => drafts.forEach((d) => this.sink.emit(d));

    for (const [index, line] of this.lines.entries()) {
      if (this.aborted) break;
      const when = line['$when'];
      if (when !== undefined && when !== last) continue;
      const delay = typeof this.delayMs === 'function' ? this.delayMs(index, line) : this.delayMs;
      await this.sleep(delay);
      if (this.aborted) break;

      const directive = line['$fake'];
      if (directive === 'delay') {
        await this.sleep(Number(line['ms'] ?? 0));
      } else if (directive === 'crash') {
        throw new Error(String(line['message'] ?? 'fake crash'));
      } else if (directive === 'permission') {
        const tool = String(line['tool'] ?? 'Write');
        const input = (line['input'] ?? {}) as Record<string, unknown>;
        if (this.mode === 'acceptEdits' && EDIT_TOOLS.has(tool)) {
          last = 'allow'; // comportement réel : acceptEdits n'appelle pas canUseTool pour les éditions
          continue;
        }
        const requestId = `fake-perm-${++this.permissionCounter}`;
        this.sink.emit({
          type: 'permission.request',
          requestId,
          tool,
          input,
          suggestions: Array.isArray(line['suggestions']) ? line['suggestions'] : [],
        });
        const answer = await new Promise<{ decision: PermissionDecision; message?: string }>(
          (resolve) => this.pending.set(requestId, resolve),
        );
        last = answer.decision === 'deny' ? 'deny' : 'allow';
      } else {
        emit(mapper.map(line));
      }
    }

    if (this.aborted) {
      mapper.markInterrupted();
      emit(
        mapper.map({
          type: 'result',
          subtype: 'error_during_execution',
          is_error: true,
          duration_ms: 0,
        }),
      );
    }
  }

  async interrupt(): Promise<void> {
    if (!this.running) return;
    this.aborted = true;
    this.wake?.();
    for (const [id, resolve] of this.pending) {
      this.pending.delete(id);
      resolve({ decision: 'deny', message: 'interrompu' });
    }
    await Promise.resolve();
  }

  setMode(mode: PermissionMode): Promise<void> {
    this.mode = mode;
    return Promise.resolve();
  }

  setModel(): Promise<void> {
    return Promise.resolve();
  }

  respondPermission(requestId: string, decision: PermissionDecision, message?: string): void {
    const resolve = this.pending.get(requestId);
    if (!resolve) return;
    this.pending.delete(requestId);
    resolve(message === undefined ? { decision } : { decision, message });
  }

  async close(): Promise<void> {
    await this.interrupt();
  }
}
