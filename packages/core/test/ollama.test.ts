import {
  DEFAULT_MODELS_BY_PROVIDER,
  decodeServerMessage,
  type AgentEvent,
  type AgentEventDraft,
  type ProviderStatus,
  type ServerMessage,
} from '@lumio/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { OLLAMA_CAPABILITIES } from '../src/adapter';
import {
  DEFAULT_OLLAMA_URL,
  OllamaAdapter,
  normalizeOllamaUrl,
  type OllamaFetch,
} from '../src/adapters/ollama';
import { silentLogger } from '../src/logger';
import { checkOllama, parseOllamaTags } from '../src/providers-check';
import { startCore, type CoreHandle } from '../src/server';
import { SessionManager } from '../src/session-manager';
import { openStorage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { waitFor } from './helpers';

const TOKEN = 'ollama-test-token-0123456789abcdef';

function streamResponse(chunks: string[], status = 200): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { 'content-type': 'application/x-ndjson' } });
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('normalizeOllamaUrl & parseOllamaTags & checkOllama', () => {
  it('normalise les adresses Ollama et rejette les schémas non http(s)', () => {
    const prevHost = process.env['OLLAMA_HOST'];
    delete process.env['OLLAMA_HOST'];
    try {
      expect(normalizeOllamaUrl()).toBe(DEFAULT_OLLAMA_URL);
      expect(normalizeOllamaUrl('')).toBe(DEFAULT_OLLAMA_URL);
      expect(normalizeOllamaUrl('127.0.0.1:11434')).toBe('http://127.0.0.1:11434');
      expect(normalizeOllamaUrl('http://localhost:11434///')).toBe('http://localhost:11434');
      expect(normalizeOllamaUrl('https://ollama.local:8443/')).toBe('https://ollama.local:8443');
      expect(normalizeOllamaUrl('ftp://127.0.0.1:11434')).toBe(DEFAULT_OLLAMA_URL);
      expect(normalizeOllamaUrl('file:///etc/passwd')).toBe(DEFAULT_OLLAMA_URL);
    } finally {
      if (prevHost !== undefined) process.env['OLLAMA_HOST'] = prevHost;
    }
  });

  it('parse /api/tags en nettoyant :latest, en formatant la taille et en dédupliquant', () => {
    const parsed = parseOllamaTags({
      models: [
        { name: 'llama3.2:latest', details: { parameter_size: '3.2B' } },
        { name: 'qwen2.5-coder:7b', details: { parameter_size: '7.6B' } },
        { name: 'llama3.2:latest', details: { parameter_size: '3.2B' } },
        { model: 'mistral:latest' },
        { invalid: true },
        null,
      ],
    });
    expect(parsed).toEqual([
      { id: 'llama3.2:latest', label: 'llama3.2 (3.2B)' },
      { id: 'qwen2.5-coder:7b', label: 'qwen2.5-coder:7b (7.6B)' },
      { id: 'mistral:latest', label: 'mistral' },
    ]);
    expect(parseOllamaTags(null)).toEqual([]);
    expect(parseOllamaTags({ models: 'bad' })).toEqual([]);
  });

  it('checkOllama distingue connecté avec modèles / démarré sans modèle / introuvable', async () => {
    const okFetch: OllamaFetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/api/version')) return jsonResponse({ version: '0.6.5' });
      if (url.endsWith('/api/tags')) {
        return jsonResponse({
          models: [{ name: 'qwen2.5-coder:7b', details: { parameter_size: '7.6B' } }],
        });
      }
      return new Response(null, { status: 404 });
    };
    const ok = await checkOllama({ ollamaUrl: 'http://127.0.0.1:11434', fetchFn: okFetch });
    expect(ok.state).toBe('ok');
    expect(ok.version).toBe('0.6.5');
    expect(ok.models).toEqual([{ id: 'qwen2.5-coder:7b', label: 'qwen2.5-coder:7b (7.6B)' }]);

    const emptyFetch: OllamaFetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/api/version')) return jsonResponse({ version: '0.6.5' });
      return jsonResponse({ models: [] });
    };
    const empty = await checkOllama({ ollamaUrl: 'http://127.0.0.1:11434', fetchFn: emptyFetch });
    expect(empty.state).toBe('error');
    expect(empty.version).toBe('0.6.5');
    expect(empty.models).toEqual([...DEFAULT_MODELS_BY_PROVIDER.ollama]);

    const downFetch: OllamaFetch = async () => {
      throw new Error('fetch failed: ECONNREFUSED');
    };
    const down = await checkOllama({ ollamaUrl: 'http://127.0.0.1:11434', fetchFn: downFetch });
    expect(down.state).toBe('not_found');
    expect(down.loginCommand).toBe('ollama serve');
  });
});

describe('OllamaAdapter (streaming NDJSON, historique, médias, interruption, erreurs)', () => {
  it('streame un flux NDJSON découpé, gère le prompt système, les médias, setModel et la rédaction de secrets', async () => {
    const bodies: Array<{
      model: string;
      messages: Array<Record<string, unknown>>;
      stream: boolean;
    }> = [];
    const fetchFn: OllamaFetch = async (_input, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        model: string;
        messages: Array<Record<string, unknown>>;
        stream: boolean;
      };
      bodies.push(parsed);
      if (bodies.length === 1) {
        // NDJSON volontairement coupé au milieu d'une ligne JSON
        const line1 = JSON.stringify({
          model: 'llama3.2',
          message: { content: 'Bon' },
          done: false,
        });
        const line2 = JSON.stringify({
          model: 'llama3.2',
          message: { content: 'jour SECRET_VAL' },
          done: false,
        });
        const line3 = JSON.stringify({
          model: 'llama3.2',
          done: true,
          prompt_eval_count: 120,
          eval_count: 15,
        });
        return streamResponse([
          `${line1}\n${line2.slice(0, 14)}`,
          `${line2.slice(14)}\n${line3}\n`,
        ]);
      }
      return streamResponse([
        `${JSON.stringify({ model: 'mistral', message: { content: 'Suite OK' }, done: false })}\n`,
        `${JSON.stringify({ model: 'mistral', done: true, prompt_eval_count: 200, eval_count: 8 })}\n`,
      ]);
    };

    const adapter = new OllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn });
    const events: AgentEventDraft[] = [];
    let engineSessionId: string | null = null;

    const sess = adapter.start(
      {
        cwd: '/tmp',
        permissionMode: 'default',
        model: 'llama3.2',
        systemPromptAppend: 'Tu es un assistant concis.',
        history: [
          { role: 'user', text: 'Ancien message' },
          { role: 'assistant', text: 'Ancienne réponse' },
        ],
        mcpServers: { demo: { type: 'stdio', command: 'node', args: [], env: {} } },
        secretValues: ['SECRET_VAL'],
      },
      {
        emit: (e) => events.push(e),
        setEngineSessionId: (id) => {
          engineSessionId = id;
        },
        crash: (e) => {
          throw e;
        },
      },
    );

    expect(engineSessionId).toMatch(/^ollama-/);
    // MCP non supporté par Ollama → annoncé explicitement comme skipped
    expect(events[0]).toEqual({
      type: 'mcp.status',
      servers: [
        { name: 'demo', status: 'skipped', error: 'Ollama local ne prend pas en charge MCP' },
      ],
    });

    sess.send('Analyse ceci', [
      {
        id: 'm-img',
        kind: 'image',
        name: 'shot.png',
        mediaType: 'image/png',
        data: Buffer.from('PNGDATA'),
      },
      {
        id: 'm-pdf',
        kind: 'pdf',
        name: 'doc.pdf',
        mediaType: 'application/pdf',
        data: Buffer.from('%PDF-1.4'),
        extractedText: 'Contenu PDF',
      },
    ]);

    await waitFor(() => events.some((e) => e.type === 'turn.completed'), 3000, 'tour 1');

    const deltas = events.filter((e) => e.type === 'message.delta');
    expect(deltas.map((d) => d.text).join('')).toBe('Bonjour ••••');
    const completed = events.find((e) => e.type === 'message.completed');
    expect(completed?.type === 'message.completed' && completed.text).toBe('Bonjour ••••');
    const turn1 = events.find((e) => e.type === 'turn.completed');
    expect(turn1).toMatchObject({
      type: 'turn.completed',
      reason: 'completed',
      model: 'llama3.2',
      costUsd: 0,
      usage: { inputTokens: 120, outputTokens: 15 },
    });

    // Vérifier le payload envoyé à Ollama (system + history + user avec image base64 & texte PDF)
    expect(bodies[0]?.model).toBe('llama3.2');
    expect(bodies[0]?.stream).toBe(true);
    expect(bodies[0]?.messages).toEqual([
      { role: 'system', content: 'Tu es un assistant concis.' },
      { role: 'user', content: 'Ancien message' },
      { role: 'assistant', content: 'Ancienne réponse' },
      {
        role: 'user',
        content: 'Analyse ceci\n\n[PDF : doc.pdf]\nContenu PDF',
        images: [Buffer.from('PNGDATA').toString('base64')],
      },
    ]);

    // Changement de modèle en cours de session
    await sess.setModel('mistral');
    sess.send('Deuxième question');
    await waitFor(
      () => events.filter((e) => e.type === 'turn.completed').length === 2,
      3000,
      'tour 2',
    );
    expect(bodies[1]?.model).toBe('mistral');
    expect(bodies[1]?.messages.at(-2)).toEqual({
      role: 'assistant',
      content: 'Bonjour SECRET_VAL',
    });
    expect(bodies[1]?.messages.at(-1)).toEqual({ role: 'user', content: 'Deuxième question' });

    await sess.close();
  });

  it('interrompt un tour en cours proprement sans émettre d’erreur', async () => {
    let fetchAborted = false;
    const fetchFn: OllamaFetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          fetchAborted = true;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });

    const adapter = new OllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn });
    const events: AgentEventDraft[] = [];
    const sess = adapter.start(
      { cwd: '/tmp', permissionMode: 'default', model: 'llama3.2' },
      {
        emit: (e) => events.push(e),
        setEngineSessionId: () => undefined,
        crash: (e) => {
          throw e;
        },
      },
    );

    sess.send('Longue réponse');
    await sess.interrupt();

    await waitFor(() => events.some((e) => e.type === 'turn.completed'), 3000, 'interrupted');
    expect(fetchAborted).toBe(true);
    expect(events.some((e) => e.type === 'error')).toBe(false);
    expect(events.find((e) => e.type === 'turn.completed')).toMatchObject({
      type: 'turn.completed',
      reason: 'interrupted',
    });
    await sess.close();
  });

  it('émet ollama_unavailable sur HTTP 404 modèle manquant et sur ECONNREFUSED', async () => {
    const fetch404: OllamaFetch = async () =>
      jsonResponse({ error: "model 'unknown:1b' not found" }, 404);
    const events404: AgentEventDraft[] = [];
    const s1 = new OllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn: fetch404 }).start(
      { cwd: '/tmp', permissionMode: 'default', model: 'unknown:1b' },
      {
        emit: (e) => events404.push(e),
        setEngineSessionId: () => undefined,
        crash: () => undefined,
      },
    );
    s1.send('test');
    await waitFor(() => events404.some((e) => e.type === 'turn.completed'), 3000, '404');
    expect(events404.find((e) => e.type === 'error')).toMatchObject({
      type: 'error',
      code: 'ollama_unavailable',
    });
    expect((events404.find((e) => e.type === 'error') as { message: string }).message).toContain(
      'ollama pull unknown:1b',
    );
    await s1.close();

    const fetchDown: OllamaFetch = async () => {
      throw new Error('fetch failed: ECONNREFUSED');
    };
    const eventsDown: AgentEventDraft[] = [];
    const s2 = new OllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn: fetchDown }).start(
      { cwd: '/tmp', permissionMode: 'default', model: 'llama3.2' },
      {
        emit: (e) => eventsDown.push(e),
        setEngineSessionId: () => undefined,
        crash: () => undefined,
      },
    );
    s2.send('test');
    await waitFor(() => eventsDown.some((e) => e.type === 'turn.completed'), 3000, 'down');
    expect(eventsDown.find((e) => e.type === 'error')).toMatchObject({
      type: 'error',
      code: 'ollama_unavailable',
    });
    expect((eventsDown.find((e) => e.type === 'error') as { message: string }).message).toContain(
      'ollama serve',
    );
    await s2.close();
  });

  it('rejoue l’historique SQLite lors de la reprise d’une session Ollama via SessionManager', async () => {
    const storage = openStorage(':memory:');
    const repo = new Repo(storage.db);
    const seenMessages: Array<Array<Record<string, unknown>>> = [];
    const fetchFn: OllamaFetch = async (_input, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<Record<string, unknown>>;
      };
      seenMessages.push(parsed.messages);
      return streamResponse([
        `${JSON.stringify({ model: 'llama3.2', message: { content: `Réponse ${seenMessages.length}` }, done: false })}\n`,
        `${JSON.stringify({ model: 'llama3.2', done: true, prompt_eval_count: 10, eval_count: 5 })}\n`,
      ]);
    };

    const mgr = new SessionManager(repo, {
      ollama: new OllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn }),
    });
    try {
      const session = mgr.create({
        kind: 'chat',
        provider: 'ollama',
        engine: 'ollama',
        model: 'llama3.2',
        permissionMode: 'default',
      });

      mgr.send(session.id, 'Premier tour');
      await waitFor(() => repo.getSession(session.id)?.status === 'idle', 3000, 'tour 1');

      // Fermeture de l'adaptateur (simule un redémarrage de Lumio)
      await mgr.close(session.id);

      // Deuxième tour : SessionManager relance OllamaAdapter avec l'historique SQLite
      mgr.send(session.id, 'Deuxième tour');
      await waitFor(
        () => seenMessages.length === 2 && repo.getSession(session.id)?.status === 'idle',
        3000,
        'tour 2',
      );

      expect(seenMessages[1]).toEqual([
        { role: 'user', content: 'Premier tour' },
        { role: 'assistant', content: 'Réponse 1' },
        { role: 'user', content: 'Deuxième tour' },
      ]);
    } finally {
      await mgr.shutdown();
      storage.close();
    }
  });
});

describe('startCore — Ollama disponible en local mais strictement bloqué en mode --server', () => {
  let core: CoreHandle | undefined;
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const s of sockets.splice(0)) s.terminate();
    await core?.close();
    core = undefined;
  });

  async function openClient(c: CoreHandle) {
    const ws = new WebSocket(`${c.url}/?token=${TOKEN}`);
    sockets.push(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    const messages: ServerMessage[] = [];
    ws.on('message', (d) => messages.push(decodeServerMessage(d.toString())));
    let seq = 0;
    return {
      request: async (type: string, params: Record<string, unknown> = {}) => {
        const id = `r${++seq}`;
        ws.send(JSON.stringify({ id, type, ...params }));
        return waitFor(
          () => messages.find((m) => (m.type === 'reply' || m.type === 'error') && m.id === id),
          3000,
          `reply ${type}`,
        );
      },
      events: () =>
        messages
          .filter((m): m is { type: 'event'; event: AgentEvent } => m.type === 'event')
          .map((m) => m.event),
    };
  }

  const fakeProvidersWithOllama: ProviderStatus[] = [
    {
      provider: 'claude',
      state: 'ok',
      version: '2.1.9',
      loginCommand: 'claude login',
      capabilities: OLLAMA_CAPABILITIES,
      models: [{ id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' }],
    },
    {
      provider: 'ollama',
      state: 'ok',
      version: '0.6.5',
      loginCommand: 'ollama serve',
      capabilities: OLLAMA_CAPABILITIES,
      models: [{ id: 'llama3.2', label: 'Llama 3.2' }],
    },
  ];

  it('serverMode: true exclut strictement Ollama de providers.status, providers.models, session.create et agent.create', async () => {
    core = await startCore({
      token: TOKEN,
      dataDir: ':memory:',
      logger: silentLogger,
      serverMode: true,
      disableAgentScheduler: true,
      providersCheck: async () => fakeProvidersWithOllama,
    });
    const cli = await openClient(core);

    const statusReply = await cli.request('providers.status');
    expect(statusReply).toMatchObject({ type: 'reply', command: 'providers.status' });
    if (statusReply.type === 'reply' && statusReply.command === 'providers.status') {
      expect(statusReply.data.providers.map((p) => p.provider)).toEqual(['claude']);
    }

    const modelsReply = await cli.request('providers.models', { provider: 'ollama' });
    expect(modelsReply).toMatchObject({
      type: 'error',
      error: { code: 'unsupported_capability' },
    });

    const sessReply = await cli.request('session.create', {
      kind: 'chat',
      provider: 'ollama',
      engine: 'ollama',
    });
    expect(sessReply).toMatchObject({
      type: 'error',
      error: { code: 'unsupported_capability' },
    });

    const agentReply = await cli.request('agent.create', {
      draft: { name: 'BotLocal', provider: 'ollama' },
    });
    expect(agentReply).toMatchObject({
      type: 'error',
      error: { code: 'unsupported_capability' },
    });
  });

  it('serverMode: false expose Ollama et permet de créer et exécuter une session Ollama locale', async () => {
    const fetchFn: OllamaFetch = async () =>
      streamResponse([
        `${JSON.stringify({ model: 'llama3.2', message: { content: 'Salut local' }, done: false })}\n`,
        `${JSON.stringify({ model: 'llama3.2', done: true, prompt_eval_count: 12, eval_count: 4 })}\n`,
      ]);

    core = await startCore({
      token: TOKEN,
      dataDir: ':memory:',
      logger: silentLogger,
      serverMode: false,
      disableAgentScheduler: true,
      adapters: {
        ollama: new OllamaAdapter({ baseUrl: 'http://127.0.0.1:11434', fetchFn }),
      },
      providersCheck: async () => fakeProvidersWithOllama,
    });
    const cli = await openClient(core);

    const statusReply = await cli.request('providers.status');
    expect(statusReply).toMatchObject({ type: 'reply', command: 'providers.status' });
    if (statusReply.type === 'reply' && statusReply.command === 'providers.status') {
      expect(statusReply.data.providers.map((p) => p.provider)).toEqual(['claude', 'ollama']);
    }

    const sessReply = await cli.request('session.create', {
      kind: 'chat',
      provider: 'ollama',
      engine: 'ollama',
      model: 'llama3.2',
    });
    expect(sessReply.type).toBe('reply');
    if (sessReply.type !== 'reply' || sessReply.command !== 'session.create') {
      throw new Error('session.create attendu');
    }
    const sessionId = sessReply.data.session.id;
    expect(sessReply.data.session.provider).toBe('ollama');
    expect(sessReply.data.session.engine).toBe('ollama');

    const sendReply = await cli.request('session.send', { sessionId, text: 'Coucou' });
    expect(sendReply.type).toBe('reply');

    await waitFor(
      () => cli.events().some((e) => e.sessionId === sessionId && e.type === 'turn.completed'),
      3000,
      'tour ollama',
    );
    const completed = cli
      .events()
      .find((e) => e.sessionId === sessionId && e.type === 'message.completed');
    expect(completed?.type === 'message.completed' && completed.text).toBe('Salut local');
  });
});

describe('OllamaAdapter (optimisations de latence)', () => {
  it('envoie keep_alive: 30m et think: false uniquement quand fast est actif', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock: OllamaFetch = async (url, init) => {
      if (String(url).includes('/api/chat') && init?.body) {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      }
      return streamResponse([
        JSON.stringify({ message: { role: 'assistant', content: 'ok' }, done: true }) + '\n',
      ]);
    };

    const adapter = new OllamaAdapter({ fetchFn: fetchMock });
    let resolveTurn!: () => void;
    let turnPromise = new Promise<void>((r) => (resolveTurn = r));
    const sess = adapter.start(
      {
        cwd: '/tmp',
        permissionMode: 'default',
        model: 'qwen3:8b',
        fast: true,
      },
      {
        emit: (e) => {
          if (e.type === 'turn.completed') resolveTurn();
        },
        setEngineSessionId: () => undefined,
        crash: () => resolveTurn(),
      },
    );

    sess.send('Salut');
    await turnPromise;
    expect(bodies[0]?.['keep_alive']).toBe('30m');
    expect(bodies[0]?.['think']).toBe(false);

    await sess.setFast?.(false);
    turnPromise = new Promise<void>((r) => (resolveTurn = r));
    sess.send('Analyse');
    await turnPromise;
    expect(bodies[1]?.['keep_alive']).toBe('30m');
    expect('think' in (bodies[1] ?? {})).toBe(false);

    await sess.close();
  });
});
