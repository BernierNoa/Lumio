import { DEFAULT_MODELS_BY_PROVIDER, type Effort, type Engine } from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import {
  OLLAMA_CAPABILITIES,
  type AdapterMedia,
  type AdapterSession,
  type AdapterSink,
  type AdapterStartOptions,
  type AgentAdapter,
} from '../adapter';
import { redactSecrets } from '../mcp/redact';

export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';

export type OllamaFetch = typeof fetch;

export interface OllamaAdapterOptions {
  /** Adresse du serveur Ollama local (ou fonction lue à chaque tour). */
  baseUrl?: string | (() => string);
  /** Implémentation `fetch` injectable (tests unitaires). */
  fetchFn?: OllamaFetch;
}

interface OllamaChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  images?: string[];
}

interface OllamaStreamChunk {
  model?: unknown;
  message?: { content?: unknown };
  done?: unknown;
  error?: unknown;
  prompt_eval_count?: unknown;
  eval_count?: unknown;
  total_duration?: unknown;
}

/** Normalise une adresse Ollama (`127.0.0.1:11434` ou `http://.../` → `http://127.0.0.1:11434`). */
export function normalizeOllamaUrl(raw?: string | null): string {
  const candidate = (
    raw?.trim() ||
    process.env['OLLAMA_HOST']?.trim() ||
    DEFAULT_OLLAMA_URL
  ).trim();
  const withProto = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)
    ? candidate
    : `http://${candidate}`;
  try {
    const u = new URL(withProto);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return DEFAULT_OLLAMA_URL;
    return u.toString().replace(/\/+$/, '');
  } catch {
    return DEFAULT_OLLAMA_URL;
  }
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/**
 * Adaptateur Ollama local (API HTTP `/api/chat` en streaming NDJSON).
 * Modèles 100 % locaux, sans quota ni abonnement. Réservé au cœur local (jamais activé en `--server`).
 */
export class OllamaAdapter implements AgentAdapter {
  readonly engine: Engine = 'ollama';
  readonly capabilities = OLLAMA_CAPABILITIES;

  constructor(private readonly options: OllamaAdapterOptions = {}) {}

  start(start: AdapterStartOptions, sink: AdapterSink): AdapterSession {
    return new OllamaSession(this.options, start, sink);
  }
}

class OllamaSession implements AdapterSession {
  private readonly messages: OllamaChatMessage[] = [];
  private readonly secrets: readonly string[];
  private model: string;
  private effort: Effort | null;
  private fast: boolean;
  private running = false;
  private interrupted = false;
  private closed = false;
  private activeAbort: AbortController | null = null;
  private turnSeq = 0;

  constructor(
    private readonly opts: OllamaAdapterOptions,
    start: AdapterStartOptions,
    private readonly sink: AdapterSink,
  ) {
    this.secrets = start.secretValues ?? [];
    this.model = start.model?.trim() || DEFAULT_MODELS_BY_PROVIDER.ollama[0]?.id || 'llama3.2';
    this.effort = start.effort ?? null;
    this.fast = Boolean(start.fast);
    sink.setEngineSessionId(start.resume ?? `ollama-${randomUUID()}`);

    if (start.systemPromptAppend?.trim()) {
      this.messages.push({ role: 'system', content: start.systemPromptAppend.trim() });
    }
    if (start.history?.length) {
      for (const h of start.history) {
        if (h.text.trim()) this.messages.push({ role: h.role, content: h.text });
      }
    }

    const mcpNames = Object.keys(start.mcpServers ?? {});
    if (mcpNames.length > 0) {
      sink.emit({
        type: 'mcp.status',
        servers: mcpNames.map((name) => ({
          name,
          status: 'skipped' as const,
          error: 'Ollama local ne prend pas en charge MCP',
        })),
      });
    }
  }

  private clean(text: string): string {
    return this.secrets.length ? redactSecrets(text, this.secrets) : text;
  }

  private baseUrl(): string {
    const raw = typeof this.opts.baseUrl === 'function' ? this.opts.baseUrl() : this.opts.baseUrl;
    return normalizeOllamaUrl(raw);
  }

  send(text: string, media?: readonly AdapterMedia[]): void {
    if (this.closed || this.running) return;
    this.running = true;
    this.interrupted = false;

    const parts: string[] = [];
    if (text.trim()) parts.push(text);
    const images: string[] = [];
    for (const m of media ?? []) {
      if (m.kind === 'image') {
        images.push(m.data.toString('base64'));
      } else if (m.kind === 'pdf' && m.extractedText?.trim()) {
        parts.push(`[PDF : ${m.name}]\n${m.extractedText}`);
      }
    }
    const content = parts.join('\n\n') || (images.length > 0 ? 'Analyse cette image.' : '');
    const userMsg: OllamaChatMessage = {
      role: 'user',
      content,
      ...(images.length > 0 ? { images } : {}),
    };
    this.messages.push(userMsg);

    void this.runTurn(userMsg).finally(() => {
      this.running = false;
      this.activeAbort = null;
    });
  }

  private async runTurn(userMsg: OllamaChatMessage): Promise<void> {
    const startedAt = Date.now();
    const messageId = `ollama-${++this.turnSeq}-${randomUUID().slice(0, 8)}`;
    const url = this.baseUrl();
    const fetchFn = this.opts.fetchFn ?? fetch;
    const abort = new AbortController();
    this.activeAbort = abort;

    let fullText = '';
    let inputTokens = 0;
    let outputTokens = 0;
    let reportedModel = this.model;

    try {
      const res = await fetchFn(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages: this.messages,
          stream: true,
          keep_alive: '30m',
          ...(this.fast && (!this.effort || this.effort === 'low') ? { think: false } : {}),
        }),
        signal: abort.signal,
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        let apiErr = bodyText.trim();
        try {
          const parsed = JSON.parse(bodyText) as { error?: unknown };
          if (typeof parsed.error === 'string' && parsed.error.trim()) apiErr = parsed.error.trim();
        } catch {
          /* corps texte brut */
        }
        const notFound = res.status === 404 || /model .* not found/i.test(apiErr);
        const msg = notFound
          ? `Modèle « ${this.model} » introuvable dans Ollama. Installe-le avec : ollama pull ${this.model}`
          : `Ollama a renvoyé HTTP ${res.status}${apiErr ? ` : ${apiErr}` : ''}`;
        this.popUserMessage(userMsg);
        this.sink.emit({ type: 'error', code: 'ollama_unavailable', message: this.clean(msg) });
        this.sink.emit({
          type: 'turn.completed',
          reason: 'error',
          durationMs: Math.max(0, Date.now() - startedAt),
          model: this.model,
        });
        return;
      }

      if (!res.body) {
        throw new Error('Réponse vide du serveur Ollama');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';

      const handleLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line) return;
        let chunk: OllamaStreamChunk;
        try {
          chunk = JSON.parse(line) as OllamaStreamChunk;
        } catch {
          return;
        }
        if (typeof chunk.error === 'string' && chunk.error.trim()) {
          throw new Error(chunk.error.trim());
        }
        if (typeof chunk.model === 'string' && chunk.model.trim()) {
          reportedModel = chunk.model.trim().slice(0, 120);
        }
        const delta = typeof chunk.message?.content === 'string' ? chunk.message.content : '';
        if (delta) {
          fullText += delta;
          this.sink.emit({ type: 'message.delta', messageId, text: this.clean(delta) });
        }
        if (chunk.done === true) {
          inputTokens = Math.round(num(chunk.prompt_eval_count));
          outputTokens = Math.round(num(chunk.eval_count));
        }
      };

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        for (;;) {
          const nl = buf.indexOf('\n');
          if (nl < 0) break;
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          handleLine(line);
        }
      }
      buf += decoder.decode();
      if (buf.trim()) handleLine(buf);

      if (fullText.trim()) {
        const cleaned = this.clean(fullText);
        this.sink.emit({ type: 'message.completed', messageId, text: cleaned });
        this.messages.push({ role: 'assistant', content: fullText });
      }
      this.sink.emit({
        type: 'turn.completed',
        reason: 'completed',
        durationMs: Math.max(0, Date.now() - startedAt),
        model: reportedModel,
        costUsd: 0,
        usage: { inputTokens, outputTokens },
      });
    } catch (e) {
      if (this.closed) return;
      if (this.interrupted || abort.signal.aborted) {
        if (fullText.trim()) {
          this.sink.emit({ type: 'message.completed', messageId, text: this.clean(fullText) });
          this.messages.push({ role: 'assistant', content: fullText });
        } else {
          this.popUserMessage(userMsg);
        }
        this.sink.emit({
          type: 'turn.completed',
          reason: 'interrupted',
          durationMs: Math.max(0, Date.now() - startedAt),
          model: reportedModel,
        });
        return;
      }
      this.popUserMessage(userMsg);
      const rawErr = e instanceof Error ? e.message : String(e);
      const msg = /ECONNREFUSED|fetch failed|network|abort|timeout/i.test(rawErr)
        ? `Impossible de joindre Ollama sur ${url}. Démarre Ollama localement (\`ollama serve\`) puis réessaie.`
        : rawErr;
      this.sink.emit({ type: 'error', code: 'ollama_unavailable', message: this.clean(msg) });
      this.sink.emit({
        type: 'turn.completed',
        reason: 'error',
        durationMs: Math.max(0, Date.now() - startedAt),
        model: this.model,
      });
    }
  }

  private popUserMessage(userMsg: OllamaChatMessage): void {
    const idx = this.messages.lastIndexOf(userMsg);
    if (idx >= 0) this.messages.splice(idx, 1);
  }

  async interrupt(): Promise<void> {
    if (!this.running) return;
    this.interrupted = true;
    this.activeAbort?.abort();
    await Promise.resolve();
  }

  async setMode(): Promise<void> {
    await Promise.resolve();
  }

  async setModel(model: string | null): Promise<void> {
    if (model?.trim()) this.model = model.trim();
    await Promise.resolve();
  }

  async setEffort(effort: Effort | null): Promise<void> {
    this.effort = effort;
    await Promise.resolve();
  }

  async setFast(fast: boolean): Promise<void> {
    this.fast = fast;
    await Promise.resolve();
  }

  respondPermission(): void {
    // Aucun outil natif soumis à permission dynamique.
  }

  async close(): Promise<void> {
    this.closed = true;
    this.activeAbort?.abort();
    await Promise.resolve();
  }
}
