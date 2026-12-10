import {
  WorkflowDraft,
  type WorkflowDraftInput,
  type WorkflowRun,
  type WorkflowStepInput,
} from '@lumio/protocol';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { AgentService } from '../src/agents';
import { extractJson, validateJson } from '../src/json-schema';
import { startCore } from '../src/server';
import { SessionManager } from '../src/session-manager';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { workflowRuns, workflows as workflowsTable } from '../src/storage/schema';
import { WorkflowService, getPath, normalizeSteps, renderTemplate } from '../src/workflows';
import { fixture } from './helpers';

type Reply = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const draft = (d: WorkflowDraftInput) => WorkflowDraft.parse(d);

/** Fixture minimale : une réponse d'assistant unique. */
const replyLines = (text: string) => [
  { type: 'system', subtype: 'init', session_id: 'fake-wf' },
  {
    type: 'assistant',
    message: {
      id: 'm',
      content: [{ type: 'text', text }],
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  },
  {
    type: 'result',
    subtype: 'success',
    is_error: false,
    duration_ms: 1,
    total_cost_usd: 0,
    usage: { input_tokens: 1, output_tokens: 1 },
    modelUsage: {},
  },
];

let storage: Storage;
let chatsDir: string;
let manager: SessionManager;
let agents: AgentService;
let wf: WorkflowService;
let clock: number;
let calls: Array<{ url: string; method: string; body?: string }>;
/** Réponses successives des conversations IA (la dernière est répétée). */
let aiReplies: string[];
let prompts: string[];

const makeService = () =>
  new WorkflowService(storage.db, manager, agents, {
    engineFor: () => 'fake',
    now: () => clock,
    fetch: (async (url: URL, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body as string });
      return new Response('{"ok":true,"n":7,"items":[{"title":"A"}]}', { status: 200 });
    }) as typeof fetch,
  });

beforeEach(() => {
  storage = openStorage(':memory:');
  const repo = new Repo(storage.db);
  chatsDir = mkdtempSync(join(tmpdir(), 'lumio-wf2-'));
  clock = new Date(2026, 11, 1, 8, 0, 0).getTime();
  calls = [];
  aiReplies = [];
  prompts = [];
  const echo = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
  manager = new SessionManager(
    repo,
    {
      fake: {
        engine: 'fake',
        capabilities: CLAUDE_CAPABILITIES,
        start: (o, s) => {
          if (aiReplies.length === 0) return echo.start(o, s);
          const text = aiReplies.length > 1 ? aiReplies.shift()! : aiReplies[0]!;
          const inner = new FakeAdapter({ fixture: replyLines(text) });
          const session = inner.start(o, s);
          return {
            ...session,
            send: (...a: Parameters<typeof session.send>) => {
              prompts.push(String(a[0]));
              return session.send(...a);
            },
          } as typeof session;
        },
      },
    },
    undefined,
    { chatsDir },
  );
  agents = new AgentService(storage.db, manager, { engineFor: () => 'fake', now: () => clock });
  wf = makeService();
});
afterEach(async () => {
  wf.stopScheduler();
  await manager.shutdown();
  storage.close();
  rmSync(chatsDir, { recursive: true, force: true });
});

describe('rétrocompatibilité v1', () => {
  it('un workflow v1 stocké tel quel (sans champ v2) s’exécute à l’identique', async () => {
    // Lignes écrites directement, comme le faisait la v1 (aucune migration manuelle).
    storage.db
      .insert(workflowsTable)
      .values({
        id: 'wf-v1',
        name: 'Ancien',
        description: 'v1',
        enabled: true,
        triggerJson: JSON.stringify({ type: 'schedule', cron: '0 8 * * *' }),
        stepsJson: JSON.stringify([
          {
            type: 'http',
            id: 'api',
            method: 'GET',
            url: 'http://x/{{trigger.text}}',
            headers: {},
            body: '',
          },
          { type: 'transform', id: 'fmt', template: 'Reçu {{steps.api.output}}' },
          { type: 'condition', id: 'gate', value: '{{last}}', operator: 'contains', operand: 'ok' },
          {
            type: 'ai',
            id: 'ia',
            prompt: 'Résume : {{last}}',
            provider: 'claude',
            model: null,
            effort: null,
          },
          { type: 'agent', id: 'ag', agent: 'Inconnu', message: 'x' },
        ]),
        origin: 'user',
        lastRunAt: null,
        lastStatus: 'success',
        createdAt: 1,
        updatedAt: 1,
      })
      .run();
    storage.db
      .insert(workflowRuns)
      .values({
        id: 'run-old',
        workflowId: 'wf-v1',
        trigger: 'manual',
        status: 'success',
        startedAt: 5,
        endedAt: 6,
        resultsJson: JSON.stringify([
          { stepId: 'api', status: 'success', output: 'o', error: null, durationMs: 1 },
        ]),
        error: null,
      })
      .run();
    const reopened = makeService();
    expect(reopened.get('wf-v1')).toMatchObject({
      trigger: { type: 'schedule' },
      pendingApprovals: 0,
    });
    expect(reopened.runs('wf-v1')[0]).toMatchObject({ id: 'run-old', status: 'success' });
    const run = await reopened.start('wf-v1', 'manual', 'abc').done;
    // L'agent « Inconnu » n'existe pas : l'erreur arrête le run exactement comme en v1.
    expect(run.results.map((r) => [r.stepId, r.status])).toEqual([
      ['api', 'success'],
      ['fmt', 'success'],
      ['gate', 'success'],
      ['ia', 'success'],
      ['ag', 'error'],
    ]);
    expect(run.status).toBe('error');
    expect(run.error).toMatch(/Étape « ag »/);
    // Les résultats v1 ne portent aucun champ v2.
    for (const r of run.results.slice(0, 4)) {
      expect(r).not.toHaveProperty('parentId');
      expect(r).not.toHaveProperty('json');
      expect(r).not.toHaveProperty('branch');
    }
    expect(calls[0]).toEqual({ url: 'http://x/abc', method: 'GET', body: undefined });
    expect(run.results[1]!.output).toContain('Reçu {"ok":true');
  });

  it('une condition fausse arrête toujours le workflow (sans erreur) ; mêmes opérateurs + numériques', async () => {
    const w = wf.create(
      draft({
        name: 'Stop',
        steps: [
          { type: 'transform', id: 'n', template: '12' },
          { type: 'condition', value: '{{last}}', operator: 'gt', operand: '10' },
          { type: 'condition', value: '{{steps.n.output}}', operator: 'lte', operand: '3' },
          { type: 'http', url: 'http://x/never' },
        ],
      }),
    );
    const run = await wf.start(w.id, 'manual').done;
    expect(run.status).toBe('stopped');
    expect(run.results).toHaveLength(3);
    expect(calls).toEqual([]);
  });
});

describe('modèles : chemins et sorties JSON', () => {
  it('accès par chemin pointé, index de tableau, introuvable → vide', () => {
    const ctx = {
      triggerText: 'T',
      triggerBody: '{"repository":{"name":"lumio"}}',
      triggerJson: { repository: { name: 'lumio' }, tags: ['a', 'b'] },
      triggerQuery: { env: 'prod' },
      last: 'L',
      lastJson: { urgent: true },
      workflowName: 'W',
      outputs: new Map([['s', 'texte']]),
      jsons: new Map<string, unknown>([
        ['s', { summary: 'ok', items: [{ title: 'X' }, { title: 'Y' }] }],
      ]),
      now: 0,
    };
    const r = (t: string) => renderTemplate(t, ctx);
    expect(r('{{trigger.json.repository.name}}')).toBe('lumio');
    expect(r('{{trigger.json.tags.1}}')).toBe('b');
    expect(r('{{trigger.query.env}}|{{trigger.query.nope}}')).toBe('prod|');
    expect(r('{{trigger.body}}')).toBe('{"repository":{"name":"lumio"}}');
    expect(r('{{last.json.urgent}}')).toBe('true');
    expect(r('{{steps.s.json.summary}}')).toBe('ok');
    expect(r('{{steps.s.json.items.1.title}}')).toBe('Y');
    expect(r('{{steps.s.json.items}}')).toBe('[{"title":"X"},{"title":"Y"}]');
    expect(
      r(
        '[{{steps.s.json.items.9.title}}][{{steps.s.json.a.b.c}}][{{steps.zz.json.a}}][{{last.json.x.y}}]',
      ),
    ).toBe('[][][][]');
    expect(r('{{steps.s.json.__proto__}}|{{steps.s.json.constructor}}')).toBe('|');
    expect(getPath({ a: [1] }, ['a', '0'])).toBe(1);
  });

  it('validateur de schéma et extraction JSON', () => {
    const schema = {
      type: 'object',
      properties: { a: { type: 'string' }, n: { type: 'integer', minimum: 1 } },
      required: ['a'],
      additionalProperties: false,
    };
    expect(validateJson(schema, { a: 'x', n: 2 })).toEqual([]);
    expect(validateJson(schema, { n: 0, z: 1 }).join('|')).toMatch(/requise.*« a »/);
    expect(
      validateJson({ summary: 'string', tags: ['string'] }, { summary: 's', tags: [1] }),
    ).toHaveLength(1);
    expect(extractJson('Voici :\n```json\n{"a":1}\n```').ok).toBe(true);
    expect(extractJson('blabla {"a":[1,2]} fin')).toEqual({ ok: true, value: { a: [1, 2] } });
    expect(extractJson('pas de json').ok).toBe(false);
  });
});

describe('sorties structurées', () => {
  const schema = {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      items: { type: 'array', items: { type: 'object' } },
    },
    required: ['summary'],
  };

  it('valide, stocke output + json et résout {{steps.<id>.json.a.b}}', async () => {
    aiReplies = ['```json\n{"summary":"Tout va bien","items":[{"title":"Premier"}]}\n```'];
    const w = wf.create(
      draft({
        name: 'Struct',
        steps: [
          { type: 'ai', id: 'ia', prompt: 'Analyse', outputSchema: schema },
          {
            type: 'transform',
            id: 'fmt',
            template: '{{steps.ia.json.summary}} / {{last.json.items.0.title}}',
          },
        ],
      }),
    );
    const run = await wf.start(w.id, 'manual').done;
    expect(run.status).toBe('success');
    expect(run.results[0]!.json).toEqual({
      summary: 'Tout va bien',
      items: [{ title: 'Premier' }],
    });
    expect(run.results[0]!.output).toBe('{"summary":"Tout va bien","items":[{"title":"Premier"}]}');
    expect(run.results[1]!.output).toBe('Tout va bien / Premier');
    expect(prompts[0]).toContain('UNIQUEMENT avec un JSON valide');
  });

  it('un seul nouvel essai avec l’erreur de validation, puis succès', async () => {
    aiReplies = ['pas du json du tout', '{"summary":"corrigé"}'];
    const w = wf.create(
      draft({
        name: 'Retry',
        steps: [{ type: 'ai', id: 'ia', prompt: 'x', outputSchema: schema }],
      }),
    );
    const run = await wf.start(w.id, 'manual').done;
    expect(run.status).toBe('success');
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toMatch(/réponse précédente est invalide : JSON invalide/);
    expect(run.results[0]!.json).toEqual({ summary: 'corrigé' });
  });

  it('échoue l’étape si le second essai est encore invalide', async () => {
    aiReplies = ['{"summary":1}'];
    const w = wf.create(
      draft({ name: 'Fail', steps: [{ type: 'ai', id: 'ia', prompt: 'x', outputSchema: schema }] }),
    );
    const run = await wf.start(w.id, 'manual').done;
    expect(prompts).toHaveLength(2);
    expect(run.status).toBe('error');
    expect(run.error).toMatch(/Sortie JSON invalide après nouvel essai.*summary/);
  });

  it('http parseJson : json accessible, erreur si la réponse n’est pas du JSON', async () => {
    const w = wf.create(
      draft({
        name: 'Http',
        steps: [
          { type: 'http', id: 'api', url: 'http://x/a', parseJson: true },
          { type: 'transform', template: '{{steps.api.json.n}}-{{steps.api.json.items.0.title}}' },
        ],
      }),
    );
    expect((await wf.start(w.id, 'manual').done).results[1]!.output).toBe('7-A');
  });
});

describe('contrôle de flux', () => {
  it('branch : branche then puis else, {{last}} = dernière étape de la branche prise', async () => {
    const mk = (name: string) =>
      wf.create(
        draft({
          name,
          steps: [
            {
              type: 'branch',
              id: 'check',
              value: '{{trigger.text}}',
              operator: 'contains',
              operand: 'urgent',
              then: [
                { type: 'transform', id: 'a', template: 'A:{{trigger.text}}' },
                { type: 'transform', id: 'b', template: 'B:{{last}}' },
              ],
              else: [{ type: 'transform', id: 'c', template: 'C' }],
            },
            { type: 'transform', id: 'end', template: 'fin={{last}}' },
          ],
        }),
      );
    const w = mk('Branch');
    const yes = await wf.start(w.id, 'manual', 'très urgent').done;
    expect(yes.status).toBe('success');
    expect(yes.results.map((r) => [r.stepId, r.parentId ?? null, r.branch ?? null])).toEqual([
      ['check', null, 'then'],
      ['a', 'check', null],
      ['b', 'check', null],
      ['end', null, null],
    ]);
    expect(yes.results.at(-1)!.output).toBe('fin=B:A:très urgent');
    const no = await wf.start(w.id, 'manual', 'calme').done;
    expect(no.results.map((r) => r.stepId)).toEqual(['check', 'c', 'end']);
    expect(no.results.at(-1)!.output).toBe('fin=C');
  });

  it('branch sans else : branche vide, le workflow continue avec le {{last}} précédent', async () => {
    const w = wf.create(
      draft({
        name: 'SansElse',
        steps: [
          { type: 'transform', id: 'p', template: 'avant' },
          {
            type: 'branch',
            value: '{{last}}',
            operator: 'equals',
            operand: 'autre',
            then: [{ type: 'transform', template: 'x' }],
          },
          { type: 'transform', id: 'z', template: '{{last}}!' },
        ],
      }),
    );
    const run = await wf.start(w.id, 'manual').done;
    expect(run.status).toBe('success');
    expect(run.results.at(-1)!.output).toBe('avant!');
  });

  it('parallel : sous-étapes concurrentes, sorties par id et agrégat', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const slow = new WorkflowService(storage.db, manager, agents, {
      engineFor: () => 'fake',
      now: () => clock,
      fetch: (async (url: URL) => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 40));
        inFlight--;
        return new Response(`{"from":"${new URL(String(url)).pathname}"}`, { status: 200 });
      }) as typeof fetch,
    });
    const w = slow.create(
      draft({
        name: 'Par',
        steps: [
          { type: 'transform', id: 'pre', template: 'avant' },
          {
            type: 'parallel',
            id: 'fetch_all',
            steps: [
              { type: 'http', id: 'one', url: 'http://x/1', parseJson: true },
              { type: 'http', id: 'two', url: 'http://x/2' },
              { type: 'transform', id: 'tri', template: '{{last}}+' },
            ],
          },
          {
            type: 'transform',
            id: 'out',
            template:
              '{{steps.one.output}}|{{steps.two.output}}|{{steps.fetch_all.json.one.from}}|{{steps.fetch_all.json.tri}}',
          },
        ],
      }),
    );
    const run = await slow.start(w.id, 'manual').done;
    expect(run.status).toBe('success');
    expect(maxInFlight).toBe(2);
    expect(run.results.at(-1)!.output).toBe('{"from":"/1"}|{"from":"/2"}|/1|avant+');
    const agg = run.results.find((r) => r.stepId === 'fetch_all')!;
    expect(agg.json).toEqual({ one: { from: '/1' }, two: '{"from":"/2"}', tri: 'avant+' });
    expect(run.results.filter((r) => r.parentId === 'fetch_all')).toHaveLength(3);
  });

  it('parallel : une erreur échoue l’étape après la fin des autres (failFast=false) ou tout de suite (true)', async () => {
    const mk = (failFast: boolean) =>
      wf.create(
        draft({
          name: `P${failFast}`,
          steps: [
            {
              type: 'parallel',
              id: 'p',
              failFast,
              steps: [
                { type: 'http', id: 'bad', url: 'nope://x' },
                { type: 'transform', id: 'good', template: 'ok' },
              ],
            },
            { type: 'transform', id: 'never', template: 'x' },
          ],
        }),
      );
    const slow = await wf.start(mk(false).id, 'manual').done;
    expect(slow.status).toBe('error');
    expect(slow.results.map((r) => r.stepId).sort()).toEqual(['bad', 'good', 'p']);
    expect(slow.error).toMatch(/« bad »/);
    const fast = await wf.start(mk(true).id, 'manual').done;
    expect(fast.status).toBe('error');
    expect(fast.results.some((r) => r.stepId === 'never')).toBe(false);
  });

  it('garde-fous : profondeur, total d’étapes, identifiants dupliqués, approval dans parallel', () => {
    const nest = (depth: number): WorkflowStepInput =>
      depth === 0
        ? { type: 'transform', template: 'x' }
        : { type: 'branch', value: 'a', operator: 'not_empty', then: [nest(depth - 1)] };
    expect(() => draft({ name: 'ok3', steps: [nest(3)] })).not.toThrow();
    expect(() => draft({ name: 'deep', steps: [nest(4)] })).toThrow(/Imbrication trop profonde/);
    const many = Array.from({ length: 16 }, (_, i) => ({
      type: 'transform' as const,
      template: `${i}`,
    }));
    expect(() =>
      draft({
        name: 'big',
        steps: [
          { type: 'parallel', steps: many },
          { type: 'parallel', steps: many },
        ],
      }),
    ).toThrow(/Trop d'étapes au total/);
    expect(() =>
      draft({
        name: 'dup',
        steps: [
          { type: 'transform', id: 'a', template: '1' },
          { type: 'branch', value: 'x', then: [{ type: 'transform', id: 'a', template: '2' }] },
        ],
      }),
    ).toThrow(/double/);
    expect(() =>
      draft({
        name: 'apar',
        steps: [{ type: 'parallel', steps: [{ type: 'approval', prompt: 'ok ?' }] }],
      }),
    ).toThrow(/approval/);
    // Identifiants auto : uniques sur tout l'arbre.
    const steps = normalizeSteps(
      draft({
        name: 'auto',
        steps: [
          {
            type: 'branch',
            value: 'x',
            then: [{ type: 'transform', template: 'a' }],
            else: [{ type: 'transform', template: 'b' }],
          },
          { type: 'transform', template: 'c' },
        ],
      }).steps,
    );
    expect(steps.map((s) => s.id)).toEqual(['step1', 'step2']);
    const ids = JSON.stringify(steps).match(/"id":"[^"]+"/g)!;
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('validation humaine (approval)', () => {
  const approvalFlow = (over: Record<string, unknown> = {}) =>
    wf.create(
      draft({
        name: 'Valid',
        steps: [
          { type: 'transform', id: 'resume', template: 'Résumé de {{trigger.text}}' },
          {
            type: 'approval',
            id: 'confirm',
            prompt: 'Envoyer ?',
            content: '{{last}}',
            editable: true,
            timeoutMinutes: 60,
            ...over,
          },
          { type: 'transform', id: 'send', template: 'ENVOYÉ[{{steps.confirm.output}}|{{last}}]' },
        ],
      }),
    );

  it('met en pause (waiting_approval) sans exécuter la suite, état persisté', async () => {
    const w = approvalFlow();
    const run = await wf.start(w.id, 'manual', 'lundi').done;
    expect(run.status).toBe('waiting_approval');
    expect(run.endedAt).toBeNull();
    expect(run.waiting).toMatchObject({
      stepId: 'confirm',
      prompt: 'Envoyer ?',
      content: 'Résumé de lundi',
      editable: true,
      expiresAt: clock + 60 * 60_000,
    });
    expect(run.results.map((r) => [r.stepId, r.status])).toEqual([
      ['resume', 'success'],
      ['confirm', 'waiting'],
    ]);
    expect(wf.get(w.id)).toMatchObject({ lastStatus: 'waiting_approval', pendingApprovals: 1 });
    // Un workflow en attente ne bloque pas un nouveau déclenchement.
    expect(() => wf.start(w.id, 'manual', 'mardi')).not.toThrow();
  });

  it('survit à un redémarrage : reprise sur un nouveau service, contenu édité, exactement à l’étape suivante', async () => {
    const w = approvalFlow();
    const paused = await wf.start(w.id, 'manual', 'lundi').done;
    // « Redémarrage » : nouveau service sur la même base (l'ancien n'existe plus).
    wf.stopScheduler();
    const after = makeService();
    expect(after.runs(w.id)[0]).toMatchObject({ id: paused.id, status: 'waiting_approval' });
    expect(after.pendingRuns()).toHaveLength(1);
    // Le workflow est modifié entre-temps : le run en attente garde ses étapes figées.
    after.update(w.id, { steps: [{ type: 'transform', id: 'resume', template: 'AUTRE' }] });
    const { done } = after.resolveApproval(paused.id, {
      action: 'approve',
      content: 'Texte corrigé',
    });
    const run = await done;
    expect(run.status).toBe('success');
    expect(run.results.map((r) => [r.stepId, r.status])).toEqual([
      ['resume', 'success'],
      ['confirm', 'success'],
      ['send', 'success'],
    ]);
    expect(run.results[1]!.output).toBe('Texte corrigé');
    expect(run.results[2]!.output).toBe('ENVOYÉ[Texte corrigé|Texte corrigé]');
    expect(run.waiting).toBeNull();
    expect(after.runs(w.id).find((r) => r.id === paused.id)).toMatchObject({ status: 'success' });
    expect(after.get(w.id).pendingApprovals).toBe(0);
    // Pas de double résolution.
    expect(() => after.resolveApproval(paused.id, { action: 'approve' })).toThrow(/n'attend pas/);
  });

  it('approuve sans modification ; refuse l’édition si l’étape n’est pas editable', async () => {
    const w = approvalFlow({ editable: false });
    const paused = await wf.start(w.id, 'manual', 'x').done;
    expect(() => wf.resolveApproval(paused.id, { action: 'approve', content: 'piraté' })).toThrow(
      /modification/,
    );
    const run = await wf.resolveApproval(paused.id, { action: 'approve' }).done;
    expect(run.results.at(-1)!.output).toBe('ENVOYÉ[Résumé de x|Résumé de x]');
  });

  it('rejet : run annulé (cancelled) avec motif, suite non exécutée', async () => {
    const w = approvalFlow();
    const paused = await wf.start(w.id, 'manual', 'x').done;
    const { run } = wf.resolveApproval(paused.id, { action: 'reject', reason: 'trop long' });
    expect(run).toMatchObject({ status: 'cancelled', error: 'Rejeté : trop long' });
    const stored = wf.runs(w.id)[0]!;
    expect(stored.status).toBe('cancelled');
    expect(stored.results.some((r) => r.stepId === 'send')).toBe(false);
    expect(wf.get(w.id)).toMatchObject({ lastStatus: 'cancelled', pendingApprovals: 0 });
  });

  it('expiration : timed_out au tick, y compris pour un run expiré pendant un arrêt', async () => {
    const w = approvalFlow({ timeoutMinutes: 10 });
    const paused = await wf.start(w.id, 'manual', 'x').done;
    clock += 9 * 60_000;
    expect(wf.expireDue()).toHaveLength(0);
    clock += 2 * 60_000;
    wf.tick(new Date(clock));
    expect(wf.runs(w.id).find((r) => r.id === paused.id)).toMatchObject({
      status: 'timed_out',
      error: 'Validation humaine expirée',
    });
    expect(() => wf.resolveApproval(paused.id, { action: 'approve' })).toThrow(/n'attend pas/);

    // Expiré pendant que Lumio était arrêté : constaté au démarrage.
    const w2 = wf.create(
      draft({
        name: 'Autre',
        steps: [{ type: 'approval', id: 'ok', prompt: 'ok ?', timeoutMinutes: 5 }],
      }),
    );
    const p2 = await wf.start(w2.id, 'manual').done;
    clock += 6 * 60_000;
    const reborn = makeService();
    expect(reborn.runs(w2.id).find((r) => r.id === p2.id)!.status).toBe('timed_out');
    // Approuver après l'échéance (sans passage du tick) expire aussi proprement.
    const w3 = wf.create(
      draft({
        name: 'Troisième',
        steps: [{ type: 'approval', id: 'ok', prompt: 'ok ?', timeoutMinutes: 5 }],
      }),
    );
    const p3 = await reborn.start(w3.id, 'manual').done;
    clock += 6 * 60_000;
    expect(reborn.resolveApproval(p3.id, { action: 'approve' }).run.status).toBe('timed_out');
  });

  it('approval dans une branche : reprise au bon endroit puis suite du workflow', async () => {
    const w = wf.create(
      draft({
        name: 'Imbriqué',
        steps: [
          {
            type: 'branch',
            id: 'br',
            value: '{{trigger.text}}',
            operator: 'equals',
            operand: 'go',
            then: [
              { type: 'transform', id: 'pre', template: 'brouillon' },
              { type: 'approval', id: 'ok', prompt: '?', editable: true },
              { type: 'transform', id: 'post', template: 'publié:{{last}}' },
            ],
            else: [{ type: 'transform', id: 'no', template: 'non' }],
          },
          { type: 'transform', id: 'fin', template: 'fin<{{last}}>' },
        ],
      }),
    );
    const paused = await wf.start(w.id, 'manual', 'go').done;
    expect(paused.status).toBe('waiting_approval');
    const after = makeService();
    const run = await after.resolveApproval(paused.id, { action: 'approve', content: '{"v":1}' })
      .done;
    expect(run.status).toBe('success');
    expect(run.results.map((r) => r.stepId)).toEqual(['br', 'pre', 'ok', 'post', 'fin']);
    expect(run.results.at(-1)!.output).toBe('fin<publié:{"v":1}>');
    expect(run.results.find((r) => r.stepId === 'br')).toMatchObject({
      status: 'success',
      branch: 'then',
    });
  });
});

describe('webhook (HTTP, cœur complet)', () => {
  const TOKEN = 'tok-webhooks-0123456789';
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  async function boot(extra: Partial<Parameters<typeof startCore>[0]> = {}) {
    const starts: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const core = await startCore({
      dataDir: ':memory:',
      token: TOKEN,
      disableAgentScheduler: true,
      adapters: {
        fake: {
          engine: 'fake',
          capabilities: CLAUDE_CAPABILITIES,
          start: (o, s) => (starts.push(o), inner.start(o, s)),
        },
      },
      ...extra,
    });
    const ws = new WebSocket(`${core.url}?token=${TOKEN}`);
    await new Promise<void>((res, rej) => (ws.once('open', res), ws.once('error', rej)));
    close = async () => {
      ws.close();
      await core.close();
    };
    let seq = 0;
    const call = (type: string, body: Record<string, unknown> = {}) =>
      new Promise<Reply>((resolve, reject) => {
        const id = `r-${++seq}`;
        const on = (raw: WebSocket.RawData) => {
          const m = JSON.parse(String(raw)) as Reply;
          if (m['id'] !== id) return;
          ws.off('message', on);
          if (m['type'] === 'error') reject(new Error(m['error'].message));
          else resolve(m);
        };
        ws.on('message', on);
        ws.send(JSON.stringify({ id, type, ...body }));
      });
    const base = core.url.replace(/^ws/, 'http').split('?')[0]!.replace(/\/$/, '');
    return { core, call, base, starts };
  }

  const hook = (
    base: string,
    id: string,
    init: RequestInit & { secret?: string; query?: string } = {},
  ) =>
    fetch(`${base}/api/webhooks/workflows/${id}${init.query ?? ''}`, {
      method: 'POST',
      ...init,
      headers: {
        ...(init.secret ? { 'x-lumio-secret': init.secret } : {}),
        ...(init.headers as object),
      },
    });

  it('secret généré, jamais relisible ; 401 mauvais secret, 403 désactivé, 404 inconnu, 405 GET', async () => {
    const { call, base } = await boot();
    const created = await call('workflow.create', {
      draft: {
        name: 'Hook',
        enabled: false,
        trigger: { type: 'webhook', secret: 'choisi-par-le-client' },
        steps: [{ type: 'transform', id: 't', template: 'repo={{trigger.json.repository.name}}' }],
      },
    });
    const secret = created['data'].webhookSecret as string;
    const wfInfo = created['data'].workflow;
    expect(secret).toMatch(/^whsec_[\w-]{40,}$/);
    expect(secret).not.toBe('choisi-par-le-client');
    expect(wfInfo.webhook).toEqual({
      path: `/api/webhooks/workflows/${wfInfo.id}`,
      hasSecret: true,
    });
    expect(wfInfo.trigger).toEqual({ type: 'webhook', responseMode: 'async' });
    expect(JSON.stringify(await call('workflow.list'))).not.toContain(secret);

    // Désactivé : refusé même avec le bon secret.
    expect((await hook(base, wfInfo.id, { secret, body: '{}' })).status).toBe(403);
    await call('workflow.update', { workflowId: wfInfo.id, patch: { enabled: true } });
    expect((await hook(base, wfInfo.id, { secret: 'whsec_mauvais', body: '{}' })).status).toBe(401);
    expect((await hook(base, wfInfo.id, { body: '{}' })).status).toBe(401);
    expect(
      (await hook(base, wfInfo.id, { secret: 'choisi-par-le-client', body: '{}' })).status,
    ).toBe(401);
    expect((await hook(base, 'inconnu', { secret, body: '{}' })).status).toBe(404);
    expect((await fetch(`${base}/api/webhooks/workflows/${wfInfo.id}`)).status).toBe(405);

    // Secret valide (en-tête dédié ou Bearer) : 202 + runId, {{trigger.json.*}} accessible.
    const ok = await hook(base, wfInfo.id, {
      secret,
      body: JSON.stringify({ repository: { name: 'lumio' } }),
      headers: { 'content-type': 'application/json' },
    });
    expect(ok.status).toBe(202);
    const { runId } = (await ok.json()) as { runId: string };
    expect(runId).toBeTruthy();
    const deadline = Date.now() + 3000;
    let run: Reply | undefined;
    while (Date.now() < deadline) {
      run = ((await call('workflow.runs', { workflowId: wfInfo.id }))['data'].runs as Reply[]).find(
        (r) => r['id'] === runId,
      );
      if (run?.['status'] === 'success') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(run).toMatchObject({ status: 'success', trigger: 'webhook' });
    expect(run!['results'][0].output).toBe('repo=lumio');
    const bearer = await fetch(`${base}/api/webhooks/workflows/${wfInfo.id}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}` },
      body: 'x',
    });
    expect([202, 409]).toContain(bearer.status);
  });

  it('rotation : l’ancien secret cesse de fonctionner ; la modification par l’IA ne révèle rien', async () => {
    const { call, base } = await boot();
    const c = await call('workflow.create', {
      draft: {
        name: 'Rot',
        enabled: true,
        trigger: { type: 'webhook' },
        steps: [{ type: 'transform', template: 'x' }],
      },
    });
    const id = c['data'].workflow.id as string;
    const oldSecret = c['data'].webhookSecret as string;
    const rotated = await call('workflow.webhook.rotate', { workflowId: id });
    const fresh = rotated['data'].secret as string;
    expect(fresh).not.toBe(oldSecret);
    expect((await hook(base, id, { secret: oldSecret, body: '' })).status).toBe(401);
    expect((await hook(base, id, { secret: fresh, body: '' })).status).toBe(202);
    // Pas de rotation sur un workflow sans webhook.
    const other = await call('workflow.create', {
      draft: { name: 'Man', steps: [{ type: 'transform', template: 'x' }] },
    });
    await expect(
      call('workflow.webhook.rotate', { workflowId: other['data'].workflow.id }),
    ).rejects.toThrow(/webhook/);
  });

  it('corps limité (413), paramètres d’URL, texte JSON, mode sync, limite d’échecs (429)', async () => {
    const { call, base } = await boot();
    const mk = async (name: string, responseMode: string, tpl: string) => {
      const c = await call('workflow.create', {
        draft: {
          name,
          enabled: true,
          trigger: { type: 'webhook', responseMode },
          steps: [{ type: 'transform', id: 't', template: tpl }],
        },
      });
      return { id: c['data'].workflow.id as string, secret: c['data'].webhookSecret as string };
    };
    const big = await mk('Big', 'async', 'x');
    expect(
      (await hook(base, big.id, { secret: big.secret, body: 'a'.repeat(300 * 1024) })).status,
    ).toBe(413);

    const sync = await mk(
      'Sync',
      'sync',
      '[{{trigger.text}}][{{trigger.query.env}}][{{trigger.body}}]',
    );
    const r = await hook(base, sync.id, {
      secret: sync.secret,
      query: '?env=prod&x=1',
      body: JSON.stringify({ text: 'bonjour', autre: 1 }),
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      status: 'success',
      output: '[bonjour][prod][{"text":"bonjour","autre":1}]',
    });
    const raw = await hook(base, sync.id, { secret: sync.secret, body: 'texte brut' });
    expect(((await raw.json()) as Reply)['output']).toBe('[texte brut][][texte brut]');

    // Limite d'échecs : après 10 secrets invalides, même le bon secret est refusé temporairement.
    for (let i = 0; i < 10; i++) await hook(base, big.id, { secret: 'whsec_x', body: '' });
    expect((await hook(base, big.id, { secret: 'whsec_x', body: '' })).status).toBe(429);
  });

  it('mode sync : une validation humaine répond 202 (waiting_approval) ; le run se résout par WS', async () => {
    const { call, base } = await boot();
    const c = await call('workflow.create', {
      draft: {
        name: 'SyncApp',
        enabled: true,
        trigger: { type: 'webhook', responseMode: 'sync' },
        steps: [
          {
            type: 'approval',
            id: 'ok',
            prompt: 'Valider {{trigger.text}} ?',
            content: '{{trigger.text}}',
            editable: true,
          },
          { type: 'transform', id: 'fin', template: 'validé:{{last}}' },
        ],
      },
    });
    const id = c['data'].workflow.id as string;
    const r = await hook(base, id, { secret: c['data'].webhookSecret, body: 'devis' });
    expect(r.status).toBe(202);
    const body = (await r.json()) as Reply;
    expect(body).toMatchObject({
      status: 'waiting_approval',
      waiting: { prompt: 'Valider devis ?' },
    });
    const resolved = await call('workflow.approval.resolve', {
      runId: body['runId'],
      decision: 'approve',
      content: 'devis V2',
    });
    expect(resolved['data'].run.status).toBe('running');
    const deadline = Date.now() + 3000;
    let status = '';
    while (Date.now() < deadline && status !== 'success') {
      status = ((await call('workflow.runs', { workflowId: id }))['data'].runs as Reply[])[0]![
        'status'
      ];
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(status).toBe('success');
    await expect(
      call('workflow.approval.resolve', { runId: body['runId'], decision: 'reject' }),
    ).rejects.toThrow(/n'attend pas/);
  });

  it('MCP : schémas des nouveaux types exposés, secret jamais renvoyé, runs en attente remontés', async () => {
    const { call, starts } = await boot();
    const chat = await call('session.create', {
      kind: 'chat',
      engine: 'fake',
      permissionMode: 'default',
    });
    await call('session.send', { sessionId: chat['data'].session.id, text: 'go' });
    const deadline = Date.now() + 5000;
    while (starts.length < 1 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    const srv = starts[0]!.mcpServers?.['lumio_workflows'] as {
      url: string;
      headers: Record<string, string>;
    };
    const client = new Client({ name: 't', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(srv.url), {
        requestInit: { headers: srv.headers },
      }),
    );
    const tools = (await client.listTools()).tools;
    const create = tools.find((t) => t.name === 'create_workflow')!;
    expect(create.description).toMatch(/webhook/);
    expect(create.description).toMatch(/parallel/);
    expect(create.description).toMatch(/approval/);
    expect(create.description).toMatch(/outputSchema/);
    const schemaText = JSON.stringify(create.inputSchema);
    for (const t of [
      'branch',
      'parallel',
      'approval',
      'outputSchema',
      'parseJson',
      'webhook',
      'gte',
    ])
      expect(schemaText).toContain(t);

    const made = await client.callTool({
      name: 'create_workflow',
      arguments: {
        name: 'Via IA',
        trigger: { type: 'webhook', responseMode: 'sync', secret: 'tentative' },
        steps: [
          {
            type: 'branch',
            id: 'b',
            value: '{{trigger.text}}',
            operator: 'contains',
            operand: 'x',
            then: [{ type: 'approval', id: 'ok', prompt: 'ok ?' }],
          },
        ],
      },
    });
    expect(made.isError).toBeFalsy();
    expect(JSON.stringify(made)).not.toMatch(/whsec_|tentative/);
    const listed = await call('workflow.list');
    const w = listed['data'].workflows[0];
    expect(w).toMatchObject({ enabled: false, origin: 'ai', webhook: { hasSecret: true } });
    // Profondeur excessive refusée côté MCP.
    const bad = await client.callTool({
      name: 'create_workflow',
      arguments: {
        name: 'Trop profond',
        steps: [
          {
            type: 'branch',
            value: 'a',
            then: [
              {
                type: 'branch',
                value: 'a',
                then: [
                  {
                    type: 'branch',
                    value: 'a',
                    then: [
                      { type: 'branch', value: 'a', then: [{ type: 'transform', template: 'x' }] },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(bad.isError).toBe(true);

    // get_workflow remonte les validations en attente, sans secret.
    await call('workflow.update', { workflowId: w.id, patch: { enabled: true } });
    const gate = await call('workflow.create', {
      draft: {
        name: 'Gate',
        enabled: true,
        steps: [{ type: 'approval', id: 'ok', prompt: 'Confirmer ?' }],
      },
    });
    await call('workflow.run', { workflowId: gate['data'].workflow.id });
    await new Promise((r) => setTimeout(r, 100));
    const got = await client.callTool({ name: 'get_workflow', arguments: { workflow: 'Gate' } });
    const txt = JSON.stringify(got);
    expect(txt).toMatch(/waiting_approval/);
    expect(txt).toMatch(/validation humaine/);
    const hooked = await client.callTool({
      name: 'get_workflow',
      arguments: { workflow: 'Via IA' },
    });
    expect(JSON.stringify(hooked)).toMatch(/non communiqué/);
    expect(JSON.stringify(hooked)).not.toMatch(/whsec_/);
    await client.close();
  });
});

describe('typage des runs', () => {
  it('WorkflowRun reste lisible pour un historique v1 (waiting absent)', () => {
    const run: WorkflowRun = {
      id: 'r',
      workflowId: 'w',
      trigger: 'manual',
      status: 'success',
      startedAt: 1,
      endedAt: 2,
      currentStepId: null,
      results: [],
      error: null,
    };
    expect(run.waiting).toBeUndefined();
  });
});
