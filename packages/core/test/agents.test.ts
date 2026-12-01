import { AgentDraft, cronMatches, nextCronRun, parseCron, type AgentEvent } from '@lumio/protocol';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { AgentService, type AgentChange } from '../src/agents';
import { agentToken } from '../src/agents-mcp';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture } from './helpers';

let storage: Storage;
let chatsDir: string;
let manager: SessionManager;
let agents: AgentService;
let clock: number;
const started: AdapterStartOptions[] = [];
const sent: string[] = [];
const draft = (input: Partial<AgentDraft> & { name: string }) => AgentDraft.parse(input);

function idle(sessionId: string): Promise<void> {
  return new Promise((resolve) => {
    const off = manager.subscribe((e: AgentEvent) => {
      if (e.sessionId === sessionId && e.type === 'turn.completed') {
        off();
        resolve();
      }
    });
  });
}

beforeEach(() => {
  storage = openStorage(':memory:');
  const repo = new Repo(storage.db);
  chatsDir = mkdtempSync(join(tmpdir(), 'lumio-agents-'));
  started.length = 0;
  sent.length = 0;
  clock = new Date(2026, 11, 1, 8, 0, 0).getTime();
  const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
  const ref: { agents?: AgentService } = {};
  manager = new SessionManager(
    repo,
    {
      fake: {
        engine: 'fake',
        capabilities: CLAUDE_CAPABILITIES,
        start: (o, sink) => {
          started.push(o);
          const s = inner.start(o, sink);
          const send = s.send.bind(s);
          s.send = (t) => (sent.push(t), send(t));
          return s;
        },
      },
    },
    undefined,
    { chatsDir, agents: { contextOf: (sid) => ref.agents?.contextOf(sid) } },
  );
  agents = new AgentService(storage.db, manager, { engineFor: () => 'fake', now: () => clock });
  ref.agents = agents;
});
afterEach(async () => {
  agents.stopScheduler();
  await manager.shutdown();
  storage.close();
  rmSync(chatsDir, { recursive: true, force: true });
});

describe('cron', () => {
  it('analyse les expressions à 5 champs', () => {
    expect(parseCron('*/15 8-18 * * 1-5')?.[0]).toEqual([0, 15, 30, 45]);
    expect(parseCron('0 9 * * 7')?.[4]).toEqual([0]);
    expect(parseCron('0 9 * *')).toBeNull();
    expect(parseCron('60 * * * *')).toBeNull();
    expect(parseCron('a * * * *')).toBeNull();
  });
  it('correspondance et prochaine échéance (heure locale)', () => {
    const f = parseCron('30 9 * * 1')!;
    expect(cronMatches(f, new Date(2026, 10, 30, 9, 30))).toBe(true); // lundi
    expect(cronMatches(f, new Date(2026, 11, 1, 9, 30))).toBe(false); // mardi
    expect(nextCronRun('0 8 * * *', new Date(2026, 11, 1, 8, 0))).toBe(
      new Date(2026, 11, 2, 8, 0).getTime(),
    );
  });
});

describe('Agents', () => {
  it('crée, modifie, liste, supprime et diffuse ; noms uniques', async () => {
    const changes: AgentChange[] = [];
    agents.subscribe((c) => changes.push(c));
    const a = agents.create(
      draft({
        name: ' Veille ',
        role: 'Suit l’actualité',
        schedule: '0 8 * * *',
        scheduleEnabled: true,
      }),
    );
    expect(a).toMatchObject({ name: 'Veille', mcp: true, talk: true, sessionId: null });
    expect(a.nextRunAt).toBe(new Date(2026, 11, 2, 8, 0).getTime());
    expect(() => agents.create(draft({ name: 'veille' }))).toThrow(/déjà/);
    const u = await agents.update(a.id, {
      mission: 'Résumer les nouvelles',
      scheduleEnabled: false,
    });
    expect(u.mission).toBe('Résumer les nouvelles');
    expect(u.nextRunAt).toBeNull();
    await agents.remove(a.id);
    expect(agents.list()).toEqual([]);
    expect(changes.at(-1)).toEqual({ type: 'removed', agentId: a.id });
  });

  it('conversation dédiée en mode auto, contexte injecté avec l’équipe', async () => {
    const a = agents.create(
      draft({
        name: 'Rédacteur',
        instructions: 'Style sobre',
        mission: 'Écrire le bilan',
        context: 'Client : ACME',
      }),
    );
    agents.create(draft({ name: 'Analyste', role: 'Chiffres et tableaux' }));
    const { session } = agents.ensureSession(a.id);
    expect(session).toMatchObject({
      kind: 'chat',
      permissionMode: 'auto',
      title: 'Agent · Rédacteur',
    });
    expect(agents.ensureSession(a.id).session.id).toBe(session.id);
    const ctx = agents.contextOf(session.id)!;
    expect(ctx).toContain('<instructions>\nStyle sobre');
    expect(ctx).toContain('<mission>\nÉcrire le bilan');
    expect(ctx).toContain('Client : ACME');
    expect(ctx).toContain('- Analyste : Chiffres et tableaux');
    expect(agents.mcpOf(session.id)).toEqual({ mcp: true, talk: true });
    expect(agents.mcpOf('autre')).toBeUndefined();

    const done = idle(session.id);
    const r = await agents.run(a.id, 'manual', 'Insiste sur les délais');
    await done;
    expect(started[0]?.systemPromptAppend).toContain('Rédacteur');
    expect(sent[0]).toContain('Accomplis ta mission');
    expect(sent[0]).toContain('Insiste sur les délais');
    expect(r.agent).toMatchObject({ lastRunTrigger: 'manual', lastRunAt: clock });
  });

  it('un agent écrit à un autre et reçoit sa réponse', async () => {
    const a = agents.create(draft({ name: 'Chef' }));
    agents.create(draft({ name: 'Expert' }));
    const { session } = agents.ensureSession(a.id);
    const answer = await agents.ask(session.id, 'expert', 'Quel est le plan ?');
    expect(answer).toContain('Voici une réponse');
    expect(sent.at(-1)).toContain('[Message de l’agent « Chef »]');
    await expect(agents.ask(session.id, 'Chef', 'moi')).rejects.toThrow(/lui-même/);
    await expect(agents.ask(session.id, 'Inconnu', 'x')).rejects.toThrow(/Expert/);
  });

  it('planificateur : déclenche une fois par minute correspondante', async () => {
    const a = agents.create(draft({ name: 'Matin', schedule: '0 8 * * *', scheduleEnabled: true }));
    agents.create(draft({ name: 'Off', schedule: '0 8 * * *', scheduleEnabled: false }));
    const at = new Date(clock);
    const sid = agents.ensureSession(a.id).session.id;
    const done = idle(sid);
    expect(await agents.tick(at)).toEqual([a.id]);
    expect(await agents.tick(at)).toEqual([]);
    await done;
    expect(sent[0]).toContain('[Exécution planifiée');
    expect(agents.get(a.id).lastRunTrigger).toBe('schedule');
    expect(await agents.tick(new Date(2026, 11, 1, 9, 0))).toEqual([]);
  });

  it('jeton du MCP des agents propre à chaque session', () => {
    expect(agentToken('s', 'a')).not.toBe(agentToken('s', 'b'));
    expect(agentToken('s', 'a')).toHaveLength(64);
  });
});
