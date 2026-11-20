import type { AgentEventDraft } from '@lumio/protocol';
import { classifyError } from '../errors';
import { redactSecrets } from '../mcp/redact';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

function blocks(content: unknown): Obj[] {
  return Array.isArray(content) ? content.filter(isObj) : [];
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  return blocks(content)
    .map((b) => (b['type'] === 'text' ? (str(b['text']) ?? '') : `[${str(b['type']) ?? 'bloc'}]`))
    .join('\n');
}

function planStatus(v: unknown): 'pending' | 'in_progress' | 'completed' {
  return v === 'in_progress' || v === 'completed' ? v : 'pending';
}

/**
 * Traduit les messages natifs du Claude Agent SDK en événements Lumio (table de mapping du PLAN §6).
 * Le SDK n'émet pas `message.completed`, `tool.result` ni `turn.completed` : ils sont dérivés ici
 * (docs/spikes.md §2). Fonction pure côté entrée → partagée par ClaudeAdapter et FakeAdapter.
 */
export class SdkEventMapper {
  private currentMessageId: string | undefined;
  private interruptRequested = false;

  /**
   * `secrets` : valeurs (serveurs MCP) masquées dans les textes complets, sorties d'outils et erreurs.
   * `onlyServers` : si défini, seuls ces serveurs MCP sont rapportés (les connecteurs du compte Claude, chargés
   * malgré `settingSources: []`, ne sont pas des serveurs Lumio : docs/spikes.md §2).
   */
  constructor(
    private readonly secrets: readonly string[] = [],
    private readonly onlyServers?: readonly string[],
  ) {}

  private clean(text: string): string {
    return this.secrets.length ? redactSecrets(text, this.secrets) : text;
  }

  /** À appeler quand Lumio demande `interrupt()` : le résultat `error_during_execution` devient `interrupted`. */
  markInterrupted(): void {
    this.interruptRequested = true;
  }

  map(raw: unknown): AgentEventDraft[] {
    if (!isObj(raw)) return [];
    switch (raw['type']) {
      case 'stream_event':
        return this.mapStream(raw);
      case 'assistant':
        return this.mapAssistant(raw);
      case 'user':
        return this.mapUser(raw);
      case 'result':
        return this.mapResult(raw);
      case 'system':
        return this.mapSystem(raw);
      default:
        return []; // system/*, rate_limit_event… : pas d'équivalent dans le protocole Lumio
    }
  }

  /** `system/init` : état de connexion des serveurs MCP (le reste de `system/*` n'a pas d'équivalent). */
  private mapSystem(m: Obj): AgentEventDraft[] {
    if (m['subtype'] !== 'init' || !Array.isArray(m['mcp_servers'])) return [];
    const known = ['connected', 'failed', 'needs-auth', 'pending', 'disabled'] as const;
    const servers = m['mcp_servers'].filter(isObj).flatMap((s) => {
      const name = str(s['name']);
      if (name && this.onlyServers && !this.onlyServers.includes(name)) return [];
      const status = known.find((k) => k === s['status']);
      if (!name || !status) return [];
      const error = str(s['error']);
      return [{ name, status, ...(error ? { error: this.clean(error) } : {}) }];
    });
    return servers.length ? [{ type: 'mcp.status', servers }] : [];
  }

  private mapStream(m: Obj): AgentEventDraft[] {
    const ev = m['event'];
    if (!isObj(ev)) return [];
    if (ev['type'] === 'message_start' && isObj(ev['message'])) {
      this.currentMessageId = str(ev['message']['id']);
      return [];
    }
    const delta = ev['delta'];
    if (
      ev['type'] === 'content_block_delta' &&
      isObj(delta) &&
      delta['type'] === 'text_delta' &&
      m['parent_tool_use_id'] == null
    ) {
      const text = str(delta['text']);
      if (text)
        return [{ type: 'message.delta', messageId: this.currentMessageId ?? 'unknown', text }];
    }
    return [];
  }

  private mapAssistant(m: Obj): AgentEventDraft[] {
    const message = m['message'];
    if (!isObj(message)) return [];
    const out: AgentEventDraft[] = [];
    const messageId = str(message['id']) ?? str(m['uuid']) ?? 'unknown';
    const content = blocks(message['content']);
    const text = content
      .filter((b) => b['type'] === 'text')
      .map((b) => str(b['text']) ?? '')
      .join('\n');
    if (text.trim()) out.push({ type: 'message.completed', messageId, text: this.clean(text) });
    for (const b of content) {
      if (b['type'] !== 'tool_use') continue;
      const id = str(b['id']);
      const name = str(b['name']);
      if (!id || !name) continue;
      const input = isObj(b['input']) ? b['input'] : {};
      out.push({ type: 'tool.call', id, name, input });
      if (name === 'TodoWrite' && Array.isArray(input['todos'])) {
        out.push({
          type: 'plan.update',
          items: input['todos'].filter(isObj).map((t) => {
            const activeForm = str(t['activeForm']);
            return {
              content: str(t['content']) ?? '',
              status: planStatus(t['status']),
              ...(activeForm === undefined ? {} : { activeForm }),
            };
          }),
        });
      }
    }
    return out;
  }

  private mapUser(m: Obj): AgentEventDraft[] {
    const message = m['message'];
    if (!isObj(message)) return [];
    const out: AgentEventDraft[] = [];
    for (const b of blocks(message['content'])) {
      if (b['type'] !== 'tool_result') continue;
      const id = str(b['tool_use_id']);
      if (!id) continue;
      out.push({
        type: 'tool.result',
        id,
        output: this.clean(toolResultText(b['content'])),
        isError: b['is_error'] === true,
      });
    }
    return out;
  }

  private mapResult(m: Obj): AgentEventDraft[] {
    const subtype = str(m['subtype']);
    const isError = m['is_error'] === true || (subtype !== undefined && subtype !== 'success');
    const interrupted = subtype === 'error_during_execution' && this.interruptRequested;
    this.interruptRequested = false;

    const out: AgentEventDraft[] = [];
    if (isError && !interrupted) {
      const errors = Array.isArray(m['errors'])
        ? m['errors'].filter((e): e is string => typeof e === 'string')
        : [];
      const message = errors.join('; ') || str(m['result']) || 'Le tour a échoué';
      out.push({
        type: 'error',
        code: classifyError(message) ?? subtype ?? 'error',
        message: this.clean(message),
      });
    }
    const u = isObj(m['usage']) ? m['usage'] : undefined;
    const cacheRead = num(u?.['cache_read_input_tokens']);
    const cacheCreation = num(u?.['cache_creation_input_tokens']);
    const costUsd = num(m['total_cost_usd']);
    out.push({
      type: 'turn.completed',
      reason: interrupted ? 'interrupted' : isError ? 'error' : 'completed',
      durationMs: Math.max(0, Math.round(num(m['duration_ms']) ?? 0)),
      ...(u
        ? {
            usage: {
              inputTokens: num(u['input_tokens']) ?? 0,
              outputTokens: num(u['output_tokens']) ?? 0,
              ...(cacheRead === undefined ? {} : { cacheReadTokens: cacheRead }),
              ...(cacheCreation === undefined ? {} : { cacheCreationTokens: cacheCreation }),
            },
          }
        : {}),
      ...(costUsd === undefined ? {} : { costUsd }),
    });
    return out;
  }
}

/** Identifiant de session du moteur présent sur la plupart des messages du SDK. */
export function engineSessionIdOf(raw: unknown): string | undefined {
  return isObj(raw) ? str(raw['session_id']) : undefined;
}
