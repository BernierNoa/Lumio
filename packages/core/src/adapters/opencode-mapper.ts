import type { AgentEventDraft } from '@lumio/protocol';
import { redactSecrets } from '../mcp/redact';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' ? (v as Obj) : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Identifiant de session OpenCode (`ses_…`) porté par chaque événement de `opencode run --format json`. */
export function opencodeSessionIdOf(raw: unknown): string | null {
  const id = obj(raw)?.['sessionID'];
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** Noms d'outils OpenCode → noms connus de l'interface (cartes d'outils de l'onglet Code). */
const TOOL_NAMES: Record<string, string> = {
  read: 'Read',
  write: 'Write',
  edit: 'Edit',
  patch: 'Edit',
  bash: 'Bash',
  grep: 'Grep',
  glob: 'Glob',
  list: 'LS',
  webfetch: 'WebFetch',
  websearch: 'WebSearch',
  todowrite: 'TodoWrite',
  task: 'Task',
};

/** Clés d'arguments OpenCode (camelCase) → clés attendues par l'interface (snake_case, comme Claude Code). */
const INPUT_KEYS: Record<string, string> = {
  filePath: 'file_path',
  oldString: 'old_string',
  newString: 'new_string',
  replaceAll: 'replace_all',
};

function mapInput(input: Obj): Obj {
  const out: Obj = {};
  for (const [k, v] of Object.entries(input)) out[INPUT_KEYS[k] ?? k] = v;
  return out;
}

/**
 * Traduit le flux JSON de `opencode run --format json` vers les événements communs `@lumio/protocol`.
 * Événements observés : `step_start`, `text`, `reasoning`, `tool_use` (un seul événement, déjà terminé),
 * `step_finish` (jetons, coût, raison) et `error`.
 */
export class OpenCodeEventMapper {
  private startedAt = Date.now();
  private interrupted = false;
  private seq = 0;
  private input = 0;
  private output = 0;
  private cacheRead = 0;
  private cacheWrite = 0;
  private cost = 0;
  private lastContext = 0;
  private done = false;
  private hasText = false;
  private hasTool = false;
  private stepReasoning = '';
  /** Outils déjà annoncés (`tool.call`) alors qu'ils étaient encore en cours. */
  private readonly announced = new Set<string>();
  /** Fin de texte retenue par bloc : un secret peut être coupé entre deux fragments. */
  private readonly pending = new Map<string, string>();
  private readonly holdBack: number;
  private model: string | undefined;

  constructor(
    private readonly secrets: readonly string[] = [],
    model?: string,
  ) {
    this.model = model;
    this.holdBack = Math.max(0, ...secrets.map((s) => s.length - 1));
  }

  setModel(model?: string): void {
    this.model = model;
  }

  resetTurn(): void {
    this.startedAt = Date.now();
    this.interrupted = false;
    this.input = this.output = this.cacheRead = this.cacheWrite = this.cost = this.lastContext = 0;
    this.done = false;
    this.hasText = false;
    this.hasTool = false;
    this.stepReasoning = '';
    this.announced.clear();
    this.pending.clear();
  }

  markInterrupted(): void {
    this.interrupted = true;
  }

  /** Le tour a-t-il déjà été clos par un événement du flux ? */
  get finished(): boolean {
    return this.done;
  }

  private clean(text: string): string {
    return redactSecrets(text, this.secrets);
  }

  private completed(reason: 'completed' | 'interrupted' | 'error'): AgentEventDraft {
    this.done = true;
    const usage = {
      inputTokens: this.input,
      outputTokens: this.output,
      ...(this.cacheRead ? { cacheReadTokens: this.cacheRead } : {}),
      ...(this.cacheWrite ? { cacheCreationTokens: this.cacheWrite } : {}),
    };
    return {
      type: 'turn.completed',
      reason,
      durationMs: Math.max(0, Date.now() - this.startedAt),
      usage,
      ...(this.cost > 0 ? { costUsd: this.cost } : {}),
      ...(this.lastContext > 0 ? { contextTokens: this.lastContext } : {}),
      ...(this.model ? { model: this.model.slice(0, 120) } : {}),
    };
  }

  /**
   * Clôture un tour qui s'est terminé sans erreur ni interruption :
   * - si le modèle a émis du texte normal, renvoie simplement `turn.completed` ;
   * - si le modèle a tout écrit dans `reasoning` sans bloc `text` (ex. certains modèles gratuits OpenCode),
   *   publie ce contenu en repli pour éviter un arrêt silencieux ;
   * - s'il n'a produit ni texte ni raisonnement, émet une erreur explicite (`opencode_empty_turn`).
   */
  private finalizeCompleted(): AgentEventDraft[] {
    if (this.interrupted) return [this.completed('interrupted')];
    if (this.hasText) return [this.completed('completed')];
    const reasoning = this.stepReasoning.trim();
    if (reasoning) {
      const messageId = `opencode-reasoning-${++this.seq}`;
      const text = `> *Réponse extraite du raisonnement (le modèle n’a pas émis de texte final).*\n\n${reasoning}`;
      this.hasText = true;
      return [
        { type: 'message.delta', messageId, text },
        { type: 'message.completed', messageId, text },
        this.completed('completed'),
      ];
    }
    const message = this.hasTool
      ? 'Le modèle s’est arrêté après ses appels d’outils sans formuler de réponse.'
      : 'Le modèle s’est arrêté sans produire de réponse. Réessaie ou change de modèle.';
    return [{ type: 'error', code: 'opencode_empty_turn', message }, this.completed('error')];
  }

  /** Clôture manuelle (sortie du processus sans `step_finish` final). */
  finish(reason: 'completed' | 'interrupted' | 'error'): AgentEventDraft[] {
    if (this.done) return [];
    if (reason === 'completed') return this.finalizeCompleted();
    return [this.completed(reason)];
  }

  map(raw: unknown): AgentEventDraft[] {
    const m = obj(raw);
    if (!m) return [];
    const type = str(m['type']);
    const part = obj(m['part']);

    if (type === 'step_start') {
      this.stepReasoning = '';
      return [];
    }

    if (type === 'reasoning' && part) {
      const text = this.clean(str(part['text']));
      if (text) this.stepReasoning += (this.stepReasoning ? '\n' : '') + text;
      return [];
    }

    // Mode serveur : fragments de texte au fil de l'eau, puis `text` avec le bloc complet.
    if (type === 'text_delta' && part) {
      const id = str(part['id']);
      const buf = this.clean((this.pending.get(id) ?? '') + str(part['text']));
      const cut = Math.max(0, buf.length - this.holdBack);
      this.pending.set(id, buf.slice(cut));
      if (cut === 0) return [];
      this.hasText = true;
      return [{ type: 'message.delta', messageId: `opencode-${id}`, text: buf.slice(0, cut) }];
    }

    if (type === 'text' && part) {
      const text = this.clean(str(part['text']));
      if (!text.trim()) return [];
      this.hasText = true;
      const messageId = `opencode-${str(part['id']) || ++this.seq}`;
      const rest = this.pending.get(str(part['id'])) ?? text;
      this.pending.delete(str(part['id']));
      return [
        ...(rest ? [{ type: 'message.delta' as const, messageId, text: rest }] : []),
        { type: 'message.completed', messageId, text },
      ];
    }

    if (type === 'tool_use' && part) {
      this.hasTool = true;
      const state = obj(part['state']);
      const id = str(part['callID']) || str(part['id']) || `opencode-tool-${++this.seq}`;
      const rawName = str(part['tool']);
      const name = TOOL_NAMES[rawName] ?? rawName;
      const input = mapInput(obj(state?.['input']) ?? {});
      const status = str(state?.['status']);
      const out: AgentEventDraft[] = this.announced.has(id)
        ? []
        : [{ type: 'tool.call', id, name, input }];
      this.announced.add(id);
      if (status === 'completed' || status === 'error') {
        const failed = status === 'error';
        const output = failed
          ? str(state?.['error']) || str(state?.['output']) || 'Échec de l’outil'
          : str(state?.['output']);
        out.push({ type: 'tool.result', id, output: this.clean(output), isError: failed });
      }
      return out;
    }

    if (type === 'step_finish' && part) {
      const t = obj(part['tokens']);
      const cache = obj(t?.['cache']);
      const stepInput = num(t?.['input']);
      const stepCacheRead = num(cache?.['read']);
      this.input += stepInput;
      this.output += num(t?.['output']) + num(t?.['reasoning']);
      this.cacheRead += stepCacheRead;
      this.cacheWrite += num(cache?.['write']);
      this.cost += num(part['cost']);
      this.lastContext = stepInput + stepCacheRead + num(cache?.['write']);
      // `tool-calls` : le modèle enchaîne sur un autre pas ; toute autre raison (`stop`, `length`…) clôt le tour.
      if (str(part['reason']) === 'tool-calls') return [];
      return this.finalizeCompleted();
    }

    if (type === 'error') {
      const err = obj(m['error']);
      const data = obj(err?.['data']);
      const message = this.clean(
        str(data?.['message']) || str(err?.['message']) || str(err?.['name']) || 'Erreur OpenCode',
      );
      return [
        { type: 'error', code: 'opencode_error', message },
        this.completed(this.interrupted ? 'interrupted' : 'error'),
      ];
    }

    return [];
  }
}
