import { describe, expect, it } from 'vitest';
import {
  AgentEventDraftSchema,
  AgentEventSchema,
  ProtocolError,
  decodeClientMessage,
  decodeServerMessage,
  encodeClientMessage,
  encodeServerMessage,
  eventPayloads,
  type AgentEvent,
} from '../src/index';

const base = { sessionId: 's1', seq: 0, ts: 1 };

describe('événements d’agent (PLAN §6)', () => {
  it('couvre tous les types du §6', () => {
    expect(Object.keys(eventPayloads).sort()).toEqual(
      [
        'session.status',
        'message.user',
        'message.delta',
        'message.completed',
        'tool.call',
        'tool.result',
        'permission.request',
        'permission.response',
        'plan.update',
        'turn.completed',
        'mcp.status',
        'context.compacted',
        'memory.updated',
        'artifact.updated',
        'rate.limit',
        'error',
      ].sort(),
    );
  });

  it('accepte des événements valides', () => {
    const events: AgentEvent[] = [
      { ...base, type: 'session.status', status: 'working' },
      { ...base, type: 'message.delta', messageId: 'm', text: 'a' },
      { ...base, type: 'tool.call', id: 't', name: 'Write', input: { file_path: 'a' } },
      { ...base, type: 'tool.result', id: 't', output: 'ok', isError: false },
      {
        ...base,
        type: 'permission.request',
        requestId: 'r',
        tool: 'Write',
        input: {},
        suggestions: [{ a: 1 }],
      },
      { ...base, type: 'permission.response', requestId: 'r', decision: 'allowAlways' },
      { ...base, type: 'plan.update', items: [{ content: 'x', status: 'pending' }] },
      { ...base, type: 'turn.completed', reason: 'interrupted', durationMs: 5 },
      { ...base, type: 'error', code: 'x', message: 'y' },
    ];
    for (const e of events) expect(AgentEventSchema.safeParse(e).success).toBe(true);
  });

  it('turn.completed exige un reason valide', () => {
    expect(
      AgentEventSchema.safeParse({
        ...base,
        type: 'turn.completed',
        reason: 'error_during_execution',
        durationMs: 1,
      }).success,
    ).toBe(false);
    expect(
      AgentEventSchema.safeParse({ ...base, type: 'turn.completed', durationMs: 1 }).success,
    ).toBe(false);
  });

  it('rejette type inconnu, seq négatif, champs manquants', () => {
    expect(AgentEventSchema.safeParse({ ...base, type: 'nope' }).success).toBe(false);
    expect(
      AgentEventSchema.safeParse({ ...base, seq: -1, type: 'message.user', text: 'a' }).success,
    ).toBe(false);
    expect(AgentEventSchema.safeParse({ ...base, type: 'tool.call', id: 't' }).success).toBe(false);
  });

  it('un brouillon d’adaptateur n’a ni sessionId ni seq', () => {
    expect(AgentEventDraftSchema.safeParse({ type: 'message.user', text: 'a' }).success).toBe(true);
    expect(AgentEventDraftSchema.safeParse({ type: 'message.user' }).success).toBe(false);
  });
});

describe('commandes client', () => {
  it('applique les valeurs par défaut de session.create', () => {
    const m = decodeClientMessage(
      JSON.stringify({ id: '1', type: 'session.create', kind: 'code', cwd: '/tmp/x' }),
    );
    expect(m).toMatchObject({ engine: 'claude', permissionMode: 'default' });
  });

  it('valide toutes les commandes du §6', () => {
    const cmds = [
      { type: 'session.send', sessionId: 's', text: 'hi' },
      { type: 'session.interrupt', sessionId: 's' },
      { type: 'session.setMode', sessionId: 's', mode: 'plan' },
      { type: 'session.setModel', sessionId: 's', model: 'm' },
      { type: 'permission.respond', sessionId: 's', requestId: 'r', decision: 'deny' },
      { type: 'session.list' },
      { type: 'session.get', sessionId: 's', afterSeq: 3 },
      { type: 'session.rename', sessionId: 's', title: 't' },
      { type: 'session.delete', sessionId: 's' },
      { type: 'git.status', projectId: 'p' },
      { type: 'git.diff', projectId: 'p', path: 'a.txt' },
      { type: 'git.stage', projectId: 'p', paths: ['a.txt'] },
      { type: 'git.unstage', projectId: 'p', paths: ['a.txt'] },
      { type: 'git.commit', projectId: 'p', message: 'm' },
      { type: 'git.init', projectId: 'p' },
      { type: 'git.suggestMessage', projectId: 'p' },
      { type: 'terminal.open', projectId: 'p', cols: 80, rows: 24 },
      { type: 'terminal.list', projectId: 'p' },
      { type: 'terminal.write', terminalId: 't', data: 'ls' },
      { type: 'terminal.resize', terminalId: 't', cols: 1, rows: 1 },
      { type: 'terminal.close', terminalId: 't' },
      { type: 'mcp.list' },
      { type: 'mcp.add', server: { name: 'n', transport: 'stdio', command: 'node' } },
      {
        type: 'mcp.add',
        server: {
          name: 'h',
          transport: 'http',
          url: 'https://x.test/mcp',
          headers: { Authorization: 'Bearer abc' },
        },
      },
      { type: 'mcp.update', serverId: 'x', patch: { name: 'n2', unsetEnv: ['A'] } },
      { type: 'mcp.remove', serverId: 'x' },
      { type: 'mcp.test', serverId: 'x' },
      { type: 'mcp.bind', serverId: 'x', projectId: 'p', enabled: true },
      { type: 'mcp.bind', serverId: 'x', projectId: 'p', enabled: null },
      { type: 'mcp.importPreview', source: 'claude-global' },
      { type: 'mcp.import', previewId: 'p', names: ['a'] },
      { type: 'mcp.active', projectId: 'p' },
    ];
    for (const [i, c] of cmds.entries())
      expect(() => decodeClientMessage(JSON.stringify({ id: String(i), ...c }))).not.toThrow();
  });

  it.each([
    ['JSON invalide', '{nope', 'invalid_json'],
    ['sans id', JSON.stringify({ type: 'session.list' }), 'invalid_message'],
    ['type inconnu', JSON.stringify({ id: '1', type: 'session.explode' }), 'invalid_message'],
    [
      'mode invalide',
      JSON.stringify({
        id: '1',
        type: 'session.setMode',
        sessionId: 's',
        mode: 'bypassPermissions',
      }),
      'invalid_message',
    ],
    [
      'champ en trop (strict)',
      JSON.stringify({ id: '1', type: 'session.list', extra: 1 }),
      'invalid_message',
    ],
    [
      'texte vide',
      JSON.stringify({ id: '1', type: 'session.send', sessionId: 's', text: '' }),
      'invalid_message',
    ],
  ])('rejette avec une erreur typée : %s', (_n, raw, code) => {
    try {
      decodeClientMessage(raw);
      expect.unreachable('doit lever');
    } catch (e) {
      expect(e).toBeInstanceOf(ProtocolError);
      expect((e as ProtocolError).code).toBe(code);
      expect((e as ProtocolError).toWire().code).toBe(code);
    }
  });

  it('encodeClientMessage valide avant envoi', () => {
    expect(() => encodeClientMessage({ id: '1', type: 'session.list' })).not.toThrow();
    expect(() => encodeClientMessage({ id: '', type: 'session.list' })).toThrow(ProtocolError);
  });
});

describe('messages serveur (validés en sortie)', () => {
  const session = {
    id: 's',
    kind: 'code',
    projectId: null,
    chatProjectId: null,
    title: 't',
    provider: 'claude',
    engine: 'fake',
    model: null,
    effort: null,
    permissionMode: 'default',
    cwd: '/x',
    branch: null,
    engineSessionId: null,
    preview: null,
    archivedAt: null,
    status: 'idle',
    createdAt: 1,
    updatedAt: 1,
  } as const;

  it('encode/décode un event, un reply et une erreur', () => {
    const ev = encodeServerMessage({
      type: 'event',
      event: { ...base, type: 'message.user', text: 'a' },
    });
    expect(decodeServerMessage(ev)).toMatchObject({ type: 'event' });
    const rep = encodeServerMessage({
      type: 'reply',
      id: '1',
      command: 'session.create',
      data: { session },
    });
    expect(decodeServerMessage(rep)).toMatchObject({ type: 'reply', command: 'session.create' });
    const err = encodeServerMessage({
      type: 'error',
      id: '1',
      error: { code: 'unknown_session', message: 'x' },
    });
    expect(decodeServerMessage(err)).toMatchObject({ type: 'error' });
  });

  it('refuse d’émettre un message serveur invalide', () => {
    expect(() =>
      encodeServerMessage({
        type: 'reply',
        id: '1',
        command: 'session.list',
        data: { sessions: [{ id: 1 }] },
      } as never),
    ).toThrow(ProtocolError);
    expect(() =>
      encodeServerMessage({ type: 'error', error: { code: 'bogus', message: 'x' } } as never),
    ).toThrow(ProtocolError);
  });
});

describe('validation stricte des serveurs MCP', () => {
  const add = (server: unknown) => JSON.stringify({ id: '1', type: 'mcp.add', server });
  const bad = (server: unknown) => expect(() => decodeClientMessage(add(server))).toThrow();
  const good = (server: unknown) => expect(() => decodeClientMessage(add(server))).not.toThrow();

  it('nom : restreint (devient le préfixe des outils)', () => {
    bad({ name: 'a b', transport: 'stdio', command: 'x' });
    bad({ name: '', transport: 'stdio', command: 'x' });
    bad({ name: 'x'.repeat(41), transport: 'stdio', command: 'x' });
    bad({ name: 'a__b/../c', transport: 'stdio', command: 'x' });
    good({ name: 'mon-serveur_2', transport: 'stdio', command: 'x' });
  });

  it('stdio : commande obligatoire, pas d’URL ; http : URL http(s) obligatoire, pas de commande', () => {
    bad({ name: 'a', transport: 'stdio' });
    bad({ name: 'a', transport: 'stdio', command: 'x', url: 'https://x.test' });
    bad({ name: 'a', transport: 'http' });
    bad({ name: 'a', transport: 'http', url: 'file:///etc/passwd' });
    bad({ name: 'a', transport: 'http', url: 'javascript:alert(1)' });
    bad({ name: 'a', transport: 'sse', url: 'https://x.test', command: 'x' });
    good({ name: 'a', transport: 'sse', url: 'http://localhost:3000/sse' });
  });

  it('variables et en-têtes : noms valides, valeurs non vides sans saut de ligne', () => {
    bad({ name: 'a', transport: 'stdio', command: 'x', env: { '1BAD': 'v' } });
    bad({ name: 'a', transport: 'stdio', command: 'x', env: { OK: '' } });
    bad({ name: 'a', transport: 'stdio', command: 'x', env: { OK: 'a\nb' } });
    bad({ name: 'a', transport: 'http', url: 'https://x.test', headers: { 'Bad Name': 'v' } });
    bad({
      name: 'a',
      transport: 'http',
      url: 'https://x.test',
      headers: { A: 'x\r\nInjected: 1' },
    });
    good({ name: 'a', transport: 'stdio', command: 'x', env: { API_KEY: 'v' } });
  });

  it('champs inconnus et commande avec saut de ligne refusés', () => {
    bad({ name: 'a', transport: 'stdio', command: 'x', shell: true });
    bad({ name: 'a', transport: 'stdio', command: 'x\ny' });
    bad({
      name: 'a',
      transport: 'stdio',
      command: 'x',
      args: Array.from({ length: 101 }, () => 'a'),
    });
  });

  it('mcp.update : patch strict', () => {
    const upd = (patch: unknown) =>
      JSON.stringify({ id: '1', type: 'mcp.update', serverId: 's', patch });
    expect(() => decodeClientMessage(upd({ enabled: false }))).not.toThrow();
    expect(() => decodeClientMessage(upd({ transport: 'http' }))).toThrow();
    expect(() => decodeClientMessage(upd({ env: { A: '' } }))).toThrow();
  });
});

describe('médias (images collées et PDF)', () => {
  const validId = 'a'.repeat(48);

  it('valide media.upload, chatProject.addPdf et session.send avec media', () => {
    expect(() =>
      decodeClientMessage(
        JSON.stringify({
          id: '1',
          type: 'media.upload',
          name: 'capture.png',
          mediaType: 'image/png',
          dataBase64: 'AAAA',
        }),
      ),
    ).not.toThrow();
    expect(() =>
      decodeClientMessage(
        JSON.stringify({
          id: '2',
          type: 'chatProject.addPdf',
          chatProjectId: 'p1',
          name: 'guide.pdf',
          dataBase64: 'JVBERi0=',
        }),
      ),
    ).not.toThrow();
    // Texte vide accepté si au moins un média est joint
    expect(() =>
      decodeClientMessage(
        JSON.stringify({
          id: '3',
          type: 'session.send',
          sessionId: 's1',
          text: '',
          media: [validId],
        }),
      ),
    ).not.toThrow();
  });

  it('rejette les types non autorisés et les identifiants médias invalides', () => {
    expect(() =>
      decodeClientMessage(
        JSON.stringify({
          id: '1',
          type: 'media.upload',
          name: 'x.svg',
          mediaType: 'image/svg+xml',
          dataBase64: 'AAAA',
        }),
      ),
    ).toThrow(ProtocolError);
    expect(() =>
      decodeClientMessage(
        JSON.stringify({
          id: '2',
          type: 'session.send',
          sessionId: 's1',
          text: 'hi',
          media: ['../etc/passwd'],
        }),
      ),
    ).toThrow(ProtocolError);
  });

  it('accepte un checkpoint initial avec eventSeq = -1 (avant le 1er événement)', () => {
    expect(() =>
      encodeServerMessage({
        type: 'checkpoint.updated',
        sessionId: 's1',
        checkpoints: [
          {
            id: 'cp1',
            sessionId: 's1',
            projectId: 'p1',
            eventSeq: -1,
            gitRef: 'abc1234',
            label: 'Premier message',
            createdAt: 1000,
          },
        ],
      }),
    ).not.toThrow();
  });
});
