import type {
  AdapterCapabilities,
  AgentEventDraft,
  Engine,
  PermissionDecision,
  PermissionMode,
} from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  CLAUDE_CAPABILITIES,
  type AdapterMedia,
  type AdapterSession,
  type AdapterSink,
  type AdapterStartOptions,
  type AgentAdapter,
} from '../adapter';
import { AgyEventMapper } from './agy-mapper';
import { SdkEventMapper } from './claude-mapper';
import { CodexEventMapper } from './codex-mapper';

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
  /**
   * Scénarios supplémentaires choisis par une balise `[nom]` dans le message (ex. « [perm] modifie a.txt »).
   * Sans balise connue, la fixture principale est rejouée.
   */
  routes?: Record<string, string>;
  /** Identifiant moteur simulé (défaut : `fake`). */
  engine?: Engine;
  /** Capacités déclarées par cet adaptateur factice (défaut : capacités Claude). */
  capabilities?: AdapterCapabilities;
  /** Format de fixture rejoué (`claude` par défaut, `codex` ou `agy`). */
  format?: 'claude' | 'codex' | 'agy';
}

export function loadFixture(path: string): Record<string, unknown>[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

/** Remplace `{{prompt}}` dans toutes les chaînes d'une ligne de fixture (réponses « écho » réalistes). */
function substitute<T>(value: T, prompt: string): T {
  if (typeof value === 'string') return value.split('{{prompt}}').join(prompt) as T;
  if (Array.isArray(value)) return value.map((v) => substitute(v, prompt)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, substitute(v, prompt)]),
    ) as T;
  }
  return value;
}

const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

export class FakeAdapter implements AgentAdapter {
  readonly engine: Engine;
  readonly capabilities: AdapterCapabilities;
  constructor(private readonly options: FakeAdapterOptions) {
    this.engine = options.engine ?? 'fake';
    this.capabilities = options.capabilities ?? CLAUDE_CAPABILITIES;
  }

  start(start: AdapterStartOptions, sink: AdapterSink): AdapterSession {
    const lines =
      typeof this.options.fixture === 'string'
        ? loadFixture(this.options.fixture)
        : [...this.options.fixture];
    return new FakeSession(
      lines,
      this.options.routes ?? {},
      this.options.delayMs ?? 0,
      this.options.format ?? 'claude',
      start,
      sink,
    );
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
  private turns = 0;
  /** Outils « toujours autorisés » pour cette session (jamais global). */
  private readonly alwaysAllowed = new Set<string>();
  private readonly toolByRequest = new Map<string, string>();
  /** Rend les identifiants uniques aussi après une reprise (nouvelle instance de session). */
  private readonly salt = randomUUID().slice(0, 8);

  constructor(
    private readonly defaultLines: Record<string, unknown>[],
    private readonly routes: Record<string, string>,
    private readonly delayMs: NonNullable<FakeAdapterOptions['delayMs']>,
    private readonly format: 'claude' | 'codex' | 'agy',
    start: AdapterStartOptions,
    private readonly sink: AdapterSink,
  ) {
    this.mode = start.permissionMode;
    sink.setEngineSessionId(start.resume ?? `fake-${randomUUID()}`);
    const mcp = Object.keys(start.mcpServers ?? {});
    // Comme le `system/init` du SDK : chaque serveur injecté est annoncé connecté.
    if (mcp.length)
      sink.emit({
        type: 'mcp.status',
        servers: mcp.map((name) => ({ name, status: 'connected' as const })),
      });
  }

  send(text: string, media?: readonly AdapterMedia[]): void {
    if (this.running) return;
    this.running = true;
    this.aborted = false;
    const mediaTag = media?.length ? media.map((m) => m.name).join(', ') : '';
    const prompt = text.trim() ? text : mediaTag ? `[Pièces jointes : ${mediaTag}]` : '';
    this.runTurn(prompt)
      .catch((e: unknown) => this.sink.crash(e))
      .finally(() => {
        this.running = false;
      });
  }

  /** Comme `/compact` de Claude Code : frontière de compaction puis résultat sans usage. */
  compact(): void {
    // Le core n'appelle compact qu'au repos ; `running` peut encore être vrai juste après `turn.completed`.
    this.running = true;
    const mapper = new SdkEventMapper();
    const delay = typeof this.delayMs === 'number' ? this.delayMs : 0;
    void this.sleep(delay * 4)
      .then(() => {
        for (const raw of [
          {
            type: 'system',
            subtype: 'compact_boundary',
            compact_metadata: { trigger: 'manual', pre_tokens: 48_000, post_tokens: 6_000 },
          },
          {
            type: 'result',
            subtype: 'success',
            duration_ms: 1,
            usage: { input_tokens: 0, output_tokens: 0 },
          },
        ])
          for (const d of mapper.map(raw)) this.sink.emit(d);
      })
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

  private async runTurn(prompt: string): Promise<void> {
    const mapper =
      this.format === 'codex'
        ? new CodexEventMapper()
        : this.format === 'agy'
          ? new AgyEventMapper()
          : new SdkEventMapper();
    let last: 'allow' | 'deny' | undefined;
    // Les vrais identifiants de message du SDK sont uniques ; on les rend uniques par tour dans les fixtures.
    const turn = ++this.turns;
    const emit = (drafts: AgentEventDraft[]) =>
      drafts.forEach((d) =>
        this.sink.emit(
          d.type === 'message.delta' || d.type === 'message.completed'
            ? { ...d, messageId: `${d.messageId}#${this.salt}-${turn}` }
            : d,
        ),
      );

    const tag = /\[(\w+)\]/.exec(prompt)?.[1];
    const routed = tag ? this.routes[tag] : undefined;
    const lines = routed ? loadFixture(routed) : this.defaultLines;
    for (const [index, line] of lines.entries()) {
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
        if (this.alwaysAllowed.has(tool)) {
          last = 'allow'; // « toujours autoriser » accordé plus tôt dans cette session pour cet outil
          continue;
        }
        if (this.mode === 'plan' && tool !== 'ExitPlanMode') {
          last = 'deny'; // le mode plan bloque les outils qui modifient quoi que ce soit
          continue;
        }
        if (this.mode === 'auto' && tool !== 'AskUserQuestion' && tool !== 'ExitPlanMode') {
          last = 'allow'; // mode auto : tous les outils sont acceptés sans demander
          continue;
        }
        if (this.mode === 'acceptEdits' && EDIT_TOOLS.has(tool)) {
          last = 'allow'; // comportement réel : acceptEdits n'appelle pas canUseTool pour les éditions
          continue;
        }
        const requestId = `fake-perm-${++this.permissionCounter}`;
        this.toolByRequest.set(requestId, tool);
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
        if (answer.decision === 'allowAlways') this.alwaysAllowed.add(tool);
        last = answer.decision === 'deny' ? 'deny' : 'allow';
      } else {
        emit(mapper.map(substitute(line, prompt)));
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
