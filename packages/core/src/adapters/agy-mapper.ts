import type { AgentEventDraft } from '@lumio/protocol';
import { redactSecrets } from '../mcp/redact';
import { deriveLimitStatus, parseAgyQuotaWindows } from '../quotas';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' ? (v as Obj) : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Extrait le `conversation_id` de l'événement `init` d'Antigravity CLI (`agy`). */
export function agyConversationIdOf(raw: unknown): string | null {
  const m = obj(raw);
  if (!m) return null;
  if (typeof m['conversation_id'] === 'string' && m['conversation_id'].length > 0) {
    return m['conversation_id'];
  }
  const res = obj(m['result']);
  if (res && typeof res['conversation_id'] === 'string' && res['conversation_id'].length > 0) {
    return res['conversation_id'];
  }
  return null;
}

/**
 * Traduit le flux JSONL d'Antigravity CLI (`agy -p --output-format stream-json`) vers `@lumio/protocol`.
 * Voir `docs/spikes-providers.md` §2 pour la table de correspondance.
 */
export class AgyEventMapper {
  private interrupted = false;
  private textByStep = new Map<number, string>();
  private completedSteps = new Set<number>();
  private startedTools = new Set<number>();
  private turnCounter = 0;
  private currentModel: string | undefined;

  constructor(private readonly secrets: readonly string[] = []) {}

  markInterrupted(): void {
    this.interrupted = true;
  }

  private clean(text: string): string {
    return redactSecrets(text, this.secrets);
  }

  private mapQuota(raw: unknown): AgentEventDraft[] {
    const windows = parseAgyQuotaWindows(raw);
    if (windows.length === 0) return [];
    const worst = windows.reduce<number | undefined>(
      (acc, w) => (w.utilization === undefined ? acc : Math.max(acc ?? 0, w.utilization)),
      undefined,
    );
    const rejected = windows.some((w) => w.status === 'rejected');
    return [{ type: 'rate.limit', status: deriveLimitStatus(worst, rejected), windows }];
  }

  map(raw: unknown): AgentEventDraft[] {
    const m = obj(raw);
    if (!m) return [];
    const ev = str(m['event']);

    if (ev === 'init') {
      const initObj = obj(m['init']);
      const model = str(initObj?.['model']) || str(m['model']);
      if (model) this.currentModel = model.slice(0, 120);
      return [];
    }

    if (ev === 'rate_limit' || ev === 'quota' || ev === 'usage_limit') {
      return this.mapQuota(m['quota'] ?? m['rate_limit'] ?? m['rate_limits'] ?? m);
    }

    if (ev === 'step_update') {
      const su = obj(m['step_update']);
      if (!su) return [];
      const stepIndex = num(su['step_index']);
      const stepType = str(su['step_type']);
      const state = str(su['state']);

      if (stepType === 'agent_response') {
        const messageId = `agy-${this.turnCounter}-${stepIndex}`;
        const out: AgentEventDraft[] = [];
        const delta = str(su['text_delta']);
        if (delta) {
          const prev = this.textByStep.get(stepIndex) ?? '';
          this.textByStep.set(stepIndex, prev + delta);
          out.push({ type: 'message.delta', messageId, text: this.clean(delta) });
        }
        if (state === 'DONE' && !this.completedSteps.has(stepIndex)) {
          this.completedSteps.add(stepIndex);
          const full = this.textByStep.get(stepIndex) ?? '';
          if (full) out.push({ type: 'message.completed', messageId, text: this.clean(full) });
        }
        return out;
      }

      if (stepType === 'tool') {
        const toolId = `agy-tool-${this.turnCounter}-${stepIndex}`;
        const info = obj(su['tool_info']);
        const name = str(su['tool_name']) || str(info?.['name']) || 'tool';
        const input = obj(info?.['parameters']) ?? {};
        const out: AgentEventDraft[] = [];

        if (!this.startedTools.has(stepIndex)) {
          this.startedTools.add(stepIndex);
          out.push({ type: 'tool.call', id: toolId, name, input });
        }
        if (state === 'DONE' || state === 'ERROR') {
          const rawOut =
            str(info?.['output']) || str(info?.['error']) || (state === 'ERROR' ? 'error' : 'ok');
          out.push({
            type: 'tool.result',
            id: toolId,
            output: this.clean(rawOut),
            isError: state === 'ERROR',
          });
        }
        return out;
      }

      return [];
    }

    if (ev === 'result') {
      const res = obj(m['result']);
      if (!res) return [];
      const status = str(res['status']);
      const durationMs = Math.max(0, Math.round(num(res['duration_seconds']) * 1000));
      const u = obj(res['usage']);
      const usage = u
        ? {
            inputTokens: num(u['input_tokens']),
            outputTokens: num(u['output_tokens']),
            ...(typeof u['cache_read_tokens'] === 'number'
              ? { cacheReadTokens: num(u['cache_read_tokens']) }
              : {}),
          }
        : undefined;

      const out: AgentEventDraft[] = this.mapQuota(
        res['quota'] ?? res['rate_limits'] ?? res['rate_limit'],
      );
      let reason: 'completed' | 'interrupted' | 'error' = 'completed';
      if (this.interrupted) {
        reason = 'interrupted';
      } else if (status === 'ERROR') {
        reason = 'error';
        const errMsg = this.clean(str(res['error']) || 'Erreur Antigravity CLI');
        out.push({ type: 'error', code: 'agy_error', message: errMsg });
      }
      const model = (str(res['model']) || this.currentModel)?.slice(0, 120);
      out.push({
        type: 'turn.completed',
        reason,
        durationMs,
        ...(model ? { model } : {}),
        ...(usage ? { usage } : {}),
      });

      this.interrupted = false;
      this.textByStep.clear();
      this.completedSteps.clear();
      this.startedTools.clear();
      this.turnCounter += 1;
      return out;
    }

    return [];
  }
}
