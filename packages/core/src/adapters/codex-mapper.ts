import type { AgentEventDraft } from '@lumio/protocol';
import { redactSecrets } from '../mcp/redact';
import { deriveLimitStatus, parseCodexRateLimits } from '../quotas';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' ? (v as Obj) : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Extrait le `thread_id` de l'événement `thread.started` de Codex CLI. */
export function codexThreadIdOf(raw: unknown): string | null {
  const m = obj(raw);
  if (!m || m['type'] !== 'thread.started') return null;
  const id = m['thread_id'];
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/**
 * Traduit le flux JSONL de `codex exec --json` vers les événements communs `@lumio/protocol`.
 * Voir `docs/spikes-providers.md` §1 pour la table de correspondance.
 */
export class CodexEventMapper {
  private interrupted = false;
  private startedAt = Date.now();
  private msgSeq = 0;
  private currentModel: string | undefined;

  constructor(private readonly secrets: readonly string[] = []) {}

  markInterrupted(): void {
    this.interrupted = true;
  }

  resetTurn(): void {
    this.interrupted = false;
    this.startedAt = Date.now();
  }

  private clean(text: string): string {
    return redactSecrets(text, this.secrets);
  }

  private mapRateLimits(raw: unknown): AgentEventDraft[] {
    const windows = parseCodexRateLimits(raw);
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
    const type = str(m['type']);

    if (type === 'thread.started' || type === 'turn.started') {
      const model = str(m['model']);
      if (model) this.currentModel = model.slice(0, 120);
      if (type === 'turn.started') this.startedAt = Date.now();
      return [];
    }

    if (type === 'event_msg') {
      const payload = obj(m['payload']);
      if (payload && payload['type'] === 'token_count') {
        return this.mapRateLimits(payload['rate_limits'] ?? payload['rateLimits']);
      }
      return [];
    }

    if (type === 'account/rateLimits/updated' || type === 'rate_limits') {
      return this.mapRateLimits(m['rate_limits'] ?? m['rateLimits'] ?? m);
    }

    if (type === 'item.started') {
      const item = obj(m['item']);
      if (!item) return [];
      const itemType = str(item['type']);
      const id = str(item['id']) || `codex-item-${++this.msgSeq}`;
      if (itemType === 'command_execution') {
        return [
          {
            type: 'tool.call',
            id,
            name: 'Bash',
            input: { command: this.clean(str(item['command'])) },
          },
        ];
      }
      if (itemType === 'file_change') {
        return [
          {
            type: 'tool.call',
            id,
            name: 'FileChange',
            input: { changes: item['changes'] ?? [] },
          },
        ];
      }
      if (itemType === 'mcp_tool_call') {
        const server = str(item['server']);
        const tool = str(item['tool']);
        return [
          {
            type: 'tool.call',
            id,
            name: server && tool ? `mcp__${server}__${tool}` : tool || 'mcp_tool',
            input: obj(item['arguments']) ?? {},
          },
        ];
      }
      return [];
    }

    if (type === 'item.completed') {
      const item = obj(m['item']);
      if (!item) return [];
      const itemType = str(item['type']);
      const id = str(item['id']) || `codex-item-${++this.msgSeq}`;

      if (itemType === 'agent_message') {
        const text = this.clean(str(item['text']));
        const messageId = `codex-${id}`;
        return [
          { type: 'message.delta', messageId, text },
          { type: 'message.completed', messageId, text },
        ];
      }

      if (itemType === 'command_execution') {
        const exitCode = typeof item['exit_code'] === 'number' ? item['exit_code'] : 0;
        const failed = str(item['status']) === 'failed' || exitCode !== 0;
        const output = this.clean(
          str(item['aggregated_output']) || (failed ? `exit ${exitCode}` : 'ok'),
        );
        return [{ type: 'tool.result', id, output, isError: failed }];
      }

      if (itemType === 'file_change') {
        const failed = str(item['status']) === 'failed';
        const changes = Array.isArray(item['changes']) ? item['changes'] : [];
        const summary = changes
          .map((c) => {
            const co = obj(c);
            return co ? `${str(co['kind'])} ${str(co['path'])}` : '';
          })
          .filter(Boolean)
          .join('\n');
        return [
          {
            type: 'tool.result',
            id,
            output: this.clean(summary || str(item['status'])),
            isError: failed,
          },
        ];
      }

      if (itemType === 'mcp_tool_call') {
        const failed = str(item['status']) === 'failed' || Boolean(item['error']);
        const errObj = obj(item['error']);
        let output: string;
        if (errObj) {
          output = str(errObj['message']) || JSON.stringify(errObj);
        } else {
          const resObj = obj(item['result']);
          const content = resObj && Array.isArray(resObj['content']) ? resObj['content'] : [];
          output = content
            .map((c) => str(obj(c)?.['text']))
            .filter(Boolean)
            .join('\n');
          if (!output && resObj) output = JSON.stringify(resObj);
        }
        return [{ type: 'tool.result', id, output: this.clean(output), isError: failed }];
      }

      return [];
    }

    if (type === 'turn.completed') {
      const u = obj(m['usage']);
      const usage = u
        ? {
            inputTokens: num(u['input_tokens']),
            outputTokens: num(u['output_tokens']),
            ...(typeof u['cached_input_tokens'] === 'number'
              ? { cacheReadTokens: num(u['cached_input_tokens']) }
              : {}),
            ...(typeof u['cache_write_input_tokens'] === 'number'
              ? { cacheCreationTokens: num(u['cache_write_input_tokens']) }
              : {}),
          }
        : undefined;
      const reason = this.interrupted ? 'interrupted' : 'completed';
      this.interrupted = false;
      const model = (str(m['model']) || this.currentModel)?.slice(0, 120);
      const out: AgentEventDraft[] = this.mapRateLimits(m['rate_limits'] ?? m['rateLimits']);
      out.push({
        type: 'turn.completed',
        reason,
        durationMs: Math.max(0, Date.now() - this.startedAt),
        ...(model ? { model } : {}),
        ...(usage ? { usage } : {}),
      });
      return out;
    }

    if (type === 'turn.failed' || type === 'error') {
      const err = obj(m['error']);
      const message = this.clean(str(err?.['message']) || str(m['message']) || 'Erreur Codex CLI');
      const reason = this.interrupted ? 'interrupted' : 'error';
      this.interrupted = false;
      const out: AgentEventDraft[] = [];
      if (reason === 'error') out.push({ type: 'error', code: 'codex_error', message });
      out.push({
        type: 'turn.completed',
        reason,
        durationMs: Math.max(0, Date.now() - this.startedAt),
      });
      return out;
    }

    return [];
  }
}
