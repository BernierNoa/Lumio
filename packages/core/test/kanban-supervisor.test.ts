import {
  DEFAULT_LUMY_KANBAN,
  type LumyKanbanSettings,
  type Provider,
  type ProviderModelInfo,
  type UsageLimit,
} from '@lumio/protocol';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CLAUDE_CAPABILITIES,
  type AdapterSink,
  type AdapterStartOptions,
  type AgentAdapter,
} from '../src/adapter';
import { KanbanService } from '../src/kanban';
import { budgetOf, pickTarget, strengthOf, type PickInput } from '../src/kanban-budget';
import { KanbanSupervisor } from '../src/kanban-supervisor';
import { parseTriage } from '../src/kanban-triage';
import { silentLogger } from '../src/logger';
import { ProjectService } from '../src/project-service';
import { SessionManager } from '../src/session-manager';
import { SettingsService } from '../src/settings';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { waitFor } from './helpers';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const MODELS: Partial<Record<Provider, ProviderModelInfo[]>> = {
  claude: [
    { id: 'claude-sonnet-5-5', label: 'Sonnet', efforts: ['low', 'medium', 'high'] },
    { id: 'claude-opus-5-5', label: 'Opus', efforts: ['low', 'medium', 'high'] },
    { id: 'claude-haiku-5-5', label: 'Haiku' },
  ],
  codex: [
    { id: 'gpt-5.4', label: 'GPT', efforts: ['low', 'medium', 'high'] },
    { id: 'gpt-5.4-mini', label: 'Mini', efforts: ['low', 'medium', 'high'] },
  ],
  opencode: [
    { id: 'opencode/payant', label: 'Payant', tier: 'api' },
    { id: 'opencode/gratuit-flash', label: 'Gratuit', tier: 'free' },
  ],
};

/** `left` : pourcentage restant. */
const limit = (
  provider: Provider,
  window: string,
  left: number,
  extra: Partial<UsageLimit> = {},
): UsageLimit => ({
  provider,
  window,
  utilization: (100 - left) / 100,
  resetsAt: NOW + 48 * HOUR,
  updatedAt: NOW - HOUR,
  expired: false,
  ...extra,
});

const input = (limits: UsageLimit[], over: Partial<PickInput> = {}): PickInput => ({
  limits,
  config: { ...DEFAULT_LUMY_KANBAN, enabled: true, providers: ['claude', 'codex'] },
  now: NOW,
  available: () => true,
  blockedUntil: () => null,
  complexity: 'medium',
  models: (p) => MODELS[p] ?? [],
  running: [],
  ...over,
});

describe('quotas et choix du modèle', () => {
  it('à 20 % hebdo restants partout, rien ne part, quelle que soit la taille', () => {
    const dry = [limit('claude', 'seven_day', 20), limit('codex', 'seven_day', 20)];
    for (const complexity of ['small', 'medium', 'large'] as const)
      expect(pickTarget(input(dry, { complexity }))).toBeNull();
    expect(budgetOf('claude', input(dry))).toMatchObject({
      state: 'reserve',
      weeklyRemaining: 20,
      resetsAt: NOW + 48 * HOUR,
    });
    // Un modèle choisi à la main sur la carte ne contourne pas la réserve.
    expect(
      pickTarget(input(dry, { provider: 'claude', model: 'claude-haiku-5-5' })),
    ).toBeNull();
  });

  it('adapte le modèle à la taille et l’abonnement au quota restant', () => {
    const l = [limit('claude', 'seven_day', 80), limit('codex', 'seven_day', 50)];
    expect(pickTarget(input(l, { complexity: 'large' }))).toEqual({
      provider: 'claude',
      model: 'claude-opus-5-5',
      effort: 'high',
    });
    expect(pickTarget(input(l))).toMatchObject({ model: 'claude-sonnet-5-5', effort: 'medium' });
    expect(pickTarget(input(l, { complexity: 'small' }))?.model).toBe('claude-haiku-5-5');
    const inverse = [limit('claude', 'seven_day', 30), limit('codex', 'seven_day', 90)];
    expect(pickTarget(input(inverse))).toMatchObject({ provider: 'codex', model: 'gpt-5.4' });
    expect(['claude-opus-5-5', 'gpt-5.4', 'gemini-3.8-flash-medium'].map(strengthOf)).toEqual([
      'strong',
      'standard',
      'light',
    ]);
  });

  it('près de la réserve, une petite tâche passe mais pas une grosse, et les tâches en cours comptent', () => {
    const l = [limit('claude', 'seven_day', 24), limit('codex', 'seven_day', 5)];
    expect(pickTarget(input(l, { complexity: 'large' }))).toBeNull();
    expect(pickTarget(input(l, { complexity: 'small' }))?.provider).toBe('claude');
    expect(
      pickTarget(
        input(l, {
          complexity: 'medium',
          running: [{ provider: 'claude', complexity: 'medium' }],
        }),
      ),
    ).toBeNull();
  });

  it('tient compte de la fenêtre de 5 h, des limites par modèle et des remises à zéro', () => {
    const l = [
      limit('claude', 'seven_day', 90),
      limit('claude', 'seven_day_opus', 10),
      limit('codex', 'seven_day', 90),
      limit('codex', 'five_hour', 10),
    ];
    // Opus épuisé et ChatGPT à court sur 5 h : reste Sonnet.
    expect(pickTarget(input(l, { complexity: 'large' }))?.model).toBe('claude-sonnet-5-5');
    const reset = [limit('claude', 'seven_day', 0, { resetsAt: NOW - 1, expired: true })];
    expect(budgetOf('claude', input(reset))).toMatchObject({ state: 'ok', weeklyRemaining: 100 });
    expect(
      budgetOf('claude', input([limit('claude', 'seven_day', 90, { status: 'rejected' })])).state,
    ).toBe('reserve');
  });

  it('quota inconnu : une seule tâche à la fois ; jamais de modèle facturé à l’usage', () => {
    expect(pickTarget(input([]))).not.toBeNull();
    const running = [
      { provider: 'claude' as const, complexity: null },
      { provider: 'codex' as const, complexity: null },
    ];
    expect(pickTarget(input([], { running }))).toBeNull();
    const oc = { ...input([]).config, providers: ['opencode' as const] };
    expect(pickTarget(input([], { config: oc }))?.model).toBe('opencode/gratuit-flash');
  });

  it('100 % des quotas : ignore réserve, marges par taille et limite sur quota inconnu, mais s’arrête à 0 % ou bloqué', () => {
    const all = { ...DEFAULT_LUMY_KANBAN, enabled: true, providers: ['claude', 'codex'] as Provider[], useAllQuota: true };
    const low = [
      limit('claude', 'seven_day', 2),
      limit('claude', 'five_hour', 4),
      limit('codex', 'seven_day', 0),
    ];
    expect(budgetOf('claude', input(low, { config: all }))).toMatchObject({
      state: 'ok',
      weeklyRemaining: 2,
    });
    expect(budgetOf('codex', input(low, { config: all })).state).toBe('reserve');
    expect(
      pickTarget(
        input(low, {
          config: all,
          complexity: 'large',
          running: [{ provider: 'claude', complexity: 'large' }],
        }),
      ),
    ).toMatchObject({ provider: 'claude', model: 'claude-opus-5-5' });
    // Quota inconnu avec tâches déjà en cours : autorisé en mode 100 %.
    expect(
      pickTarget(
        input([], {
          config: all,
          running: [
            { provider: 'claude', complexity: 'large' },
            { provider: 'codex', complexity: 'large' },
          ],
        }),
      ),
    ).not.toBeNull();
    // 0 % ou refusé : toujours bloqué.
    expect(
      pickTarget(input([limit('claude', 'seven_day', 0), limit('codex', 'seven_day', 50, { status: 'rejected' })], { config: all })),
    ).toBeNull();
    expect(
      pickTarget(input(low, { config: all, blockedUntil: () => NOW + HOUR })),
    ).toBeNull();
  });

  it('refuse un cadrage inexploitable', () => {
    expect(parseTriage('{"complexity":"small","brief":" b ","question":""}')).toEqual({
      complexity: 'small',
      brief: 'b',
      question: null,
    });
    expect(() => parseTriage('{"complexity":"énorme","brief":"","question":""}')).toThrow();
    expect(() => parseTriage('ok')).toThrow(/illisible/);
  });
});

let base: string;
let repoDir: string;
let storage: Storage;
let kanban: KanbanService;
let supervisor: KanbanSupervisor;
let settings: SettingsService;
let projectId: string;
let limits: UsageLimit[];
let triage: string;
let triagePrompts: string[];
/** Avis successifs du relecteur ; `null` : Lumy n'est pas branchée comme relectrice. */
let reviews: string[] | null;
let reviewPrompts: string[];
let reviewers: Provider[];
/** Résultats successifs de la vérification du projet (réussie par défaut). */
let checks: boolean[];
let declined: string[];
let runs: Array<{ provider: Provider; model: string | null | undefined; prompt: string; end: () => void }>;

const reply = (complexity: string, question = '') =>
  JSON.stringify({ complexity, brief: 'BRIEF', question });
const APPROVED = '{"summary":"Bien.","remarks":[]}';
const REMARKS =
  '{"summary":"Non.","remarks":[{"severity":"blocking","comment":"division par zéro"}]}';

const adapterOf = (provider: Provider) =>
  ({
    engine: provider,
    capabilities: CLAUDE_CAPABILITIES,
    start: (o: AdapterStartOptions, sink: AdapterSink) => ({
      send(prompt: string) {
        const end = () => sink.emit({ type: 'turn.completed', reason: 'completed', durationMs: 1 });
        if (prompt.startsWith('Tu es Lumy')) {
          triagePrompts.push(prompt);
          queueMicrotask(() => {
            sink.emit({ type: 'message.completed', messageId: 'm', text: triage });
            end();
          });
          return;
        }
        if (prompt.startsWith('Tu relis')) {
          reviewers.push(provider);
          reviewPrompts.push(prompt);
          const text = reviews!.shift();
          queueMicrotask(() => {
            if (text === undefined) sink.emit({ type: 'error', code: 'x', message: 'panne' });
            else {
              sink.emit({ type: 'message.completed', messageId: 'm', text });
              end();
            }
          });
          return;
        }
        if (prompt.includes('avec question'))
          sink.emit({
            type: 'permission.request',
            requestId: 'q',
            tool: 'AskUserQuestion',
            input: {},
            suggestions: [],
          });
        if (prompt.includes('avec plan'))
          sink.emit({
            type: 'permission.request',
            requestId: 'p',
            tool: 'ExitPlanMode',
            input: {},
            suggestions: [],
          });
        if (!prompt.includes('sans rien faire'))
          writeFileSync(path.join(o.cwd, `fait-${runs.length}.txt`), 'x\n');
        runs.push({ provider, model: o.model, prompt, end });
      },
      interrupt: async () => {
        setTimeout(
          () => sink.emit({ type: 'turn.completed', reason: 'interrupted', durationMs: 1 }),
          20,
        );
      },
      respondPermission: (_id: string, d: string, m?: string) => void declined.push(`${d} ${m}`),
      close: async () => {},
    }),
  }) as unknown as AgentAdapter;

const configure = (patch: Partial<LumyKanbanSettings>) =>
  settings.update({ lumyKanban: { ...settings.get().lumyKanban, ...patch } });
/** Passe jusqu'à ce que `ok` soit vrai (un cadrage se termine hors du passage qui l'a lancé). */
const until = async (ok: () => boolean) => {
  let last = 0;
  await waitFor(
    () => {
      if (ok()) return true;
      // Un passage peut lancer plusieurs `git` : inutile de les enchaîner sans pause.
      if (Date.now() - last > 100) {
        last = Date.now();
        void supervisor.tick();
      }
      return false;
    },
    20_000,
    'supervision',
  );
};

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'lumio-superv-'));
  repoDir = path.join(base, 'repo');
  mkdirSync(repoDir);
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repoDir });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.com');
  writeFileSync(path.join(repoDir, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  limits = [limit('claude', 'seven_day', 90), limit('codex', 'seven_day', 60)];
  triage = reply('medium');
  triagePrompts = [];
  runs = [];
  reviews = null;
  reviewPrompts = [];
  reviewers = [];
  checks = [];
  declined = [];

  storage = openStorage(':memory:');
  const repo = new Repo(storage.db);
  const ref: { kanban?: KanbanService } = {};
  const adapters = { claude: adapterOf('claude'), codex: adapterOf('codex') };
  const manager = new SessionManager(repo, adapters, silentLogger, {
    onTurnCompleted: (s, r) => void ref.kanban?.handleTurnCompleted(s, r),
  });
  settings = new SettingsService(repo);
  const projects = new ProjectService(repo, manager, settings);
  kanban = new KanbanService(repo, manager, {
    worktreesDir: path.join(base, 'worktrees'),
    engineFor: (p) => p,
    settings,
    projects,
    supervised: () => settings.get().lumyKanban.enabled,
    adapterFor: (e) => adapters[e as 'claude' | 'codex'],
    pickReviewer: (t) => (reviews ? supervisor.pickReviewer(t) : null),
    runVerify: async () =>
      (checks.shift() ?? true)
        ? { ok: true, exitCode: 0, output: 'ok' }
        : { ok: false, exitCode: 1, output: 'TEST ROUGE' },
    now: () => NOW,
  });
  ref.kanban = kanban;
  supervisor = new KanbanSupervisor(repo, kanban, {
    settings,
    limits: () => limits,
    models: (p) => MODELS[p] ?? [],
    available: (p) => p !== 'agy',
    engineFor: (p) => p,
    adapterFor: (e) => adapters[e as 'claude' | 'codex'],
    providerLabel: (p) => p,
    approve: (sid, requestId) => manager.respondPermission(sid, requestId, 'allow'),
    decline: (sid, requestId, message) =>
      manager.respondPermission(sid, requestId, 'deny', message),
    now: () => NOW,
  });
  manager.subscribe((e) => supervisor.onEvent(e));
  projectId = projects.add(repoDir, 'Demo').id;
  configure({ enabled: true });
});
afterEach(() => {
  supervisor.dispose();
  kanban.dispose();
  storage.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
});

const idea = (title = 'Idée', extra = {}) =>
  kanban.create({ projectId, title, column: 'idea', ...extra });

describe('supervision du Kanban par Lumy', () => {
  it('mène une idée du cadrage jusqu’à main', async () => {
    configure({ autoMerge: true });
    kanban.setQueue(projectId, { verifyCommand: 'test' });
    const t = idea();
    await until(() => runs.length === 1);
    expect(kanban.getTask(t.id)).toMatchObject({ column: 'in_progress', complexity: 'medium' });
    expect(runs[0]).toMatchObject({ provider: 'claude', model: 'claude-sonnet-5-5' });
    expect(runs[0]!.prompt).toMatch(/^Idée[\s\S]*BRIEF$/);
    runs[0]!.end();
    await until(() => kanban.getTask(t.id).column === 'done');
    expect(existsSync(path.join(repoDir, 'fait-0.txt'))).toBe(true);
    expect(supervisor.state().decisions.map((d) => d.kind)).toEqual([
      'merged',
      'launched',
      'triaged',
    ]);
  });

  it('sous la réserve, ne cadre et ne lance rien, puis repart quand le quota revient', async () => {
    limits = [limit('claude', 'seven_day', 20), limit('codex', 'seven_day', 12)];
    const t = idea();
    const ready = kanban.create({ projectId, title: 'Prête' });
    kanban.annotate(ready.id, { complexity: 'small' });
    await supervisor.tick();
    await supervisor.tick();
    expect(triagePrompts).toHaveLength(0);
    expect(runs).toHaveLength(0);
    expect(kanban.getTask(t.id).column).toBe('idea');
    expect(supervisor.state().status).toContain('réserve de quota atteinte (claude, codex)');
    expect(supervisor.state().decisions).toHaveLength(1);
    expect(supervisor.allows('claude')).toBe(false);
    limits = [limit('claude', 'seven_day', 100)];
    await until(() => runs.length === 2);
  });

  it('pose sa question sur une idée ambiguë et reprend une fois la réponse écrite', async () => {
    triage = reply('small', 'Quel format ?');
    const t = idea();
    await until(() => kanban.getTask(t.id).held);
    expect(kanban.getTask(t.id)).toMatchObject({ column: 'idea', lumyNote: 'Quel format ?' });
    await supervisor.tick();
    expect(supervisor.state().status).toBe('1 carte en attente de ta réponse.');
    expect(triagePrompts).toHaveLength(1);
    triage = reply('small');
    kanban.update(t.id, { description: 'En CSV' });
    await until(() => runs.length === 1);
    expect(triagePrompts[1]).toContain('En CSV');
    expect(runs[0]!.model).toBe('claude-haiku-5-5');
  });

  it('ne relance pas une tâche arrêtée ou ramenée par l’utilisateur', async () => {
    const t = idea();
    await until(() => runs.length === 1);
    await kanban.stopTask(t.id);
    await supervisor.tick();
    expect(kanban.getTask(t.id)).toMatchObject({ column: 'todo', held: true });
    expect(runs).toHaveLength(1);
    kanban.update(t.id, { held: false });
    await until(() => runs.length === 2);
  });

  it('respecte le nombre d’agents, les projets en pause et la mise en pause générale', async () => {
    configure({ maxParallel: 1 });
    kanban.setQueue(projectId, { queueActive: true });
    for (const title of ['A', 'B']) idea(title);
    await until(() => runs.length === 1 && triagePrompts.length === 2);
    await supervisor.tick();
    expect(runs).toHaveLength(1);
    configure({ maxParallel: 4, pausedProjects: [projectId] });
    await supervisor.tick();
    expect(runs).toHaveLength(1);
    configure({ pausedProjects: [], enabled: false });
    await supervisor.tick();
    expect(runs).toHaveLength(1);
    expect(supervisor.state().status).toBe('Supervision en pause.');
  });

  it('ne fusionne ni un travail vide, ni sans contrôle, ni par-dessus des modifications en cours', async () => {
    configure({ autoMerge: true });
    const a = idea('Sans contrôle');
    await until(() => runs.length === 1);
    runs[0]!.end();
    await until(() => kanban.getTask(a.id).lumyNote !== null);
    expect(kanban.getTask(a.id)).toMatchObject({ column: 'review' });

    kanban.setQueue(projectId, { verifyCommand: 'test' });
    const b = idea('sans rien faire');
    await until(() => runs.length === 2);
    runs[1]!.end();
    await until(() => kanban.getTask(b.id).held);
    expect(kanban.getTask(b.id).lumyNote).toContain('rien modifié');

    writeFileSync(path.join(repoDir, 'brouillon.txt'), 'à moi\n');
    const c = idea('Dépôt occupé');
    await until(() => runs.length === 3);
    runs[2]!.end();
    await until(() => kanban.getTask(c.id).lumyNote !== null);
    expect(kanban.getTask(c.id)).toMatchObject({ column: 'review', held: false });
    rmSync(path.join(repoDir, 'brouillon.txt'));
    await until(() => kanban.getTask(c.id).column === 'done');
  });

  it('un cadrage raté se voit et n’est pas retenté en boucle', async () => {
    triage = 'désolé';
    const t = idea();
    await until(() => kanban.getTask(t.id).held);
    expect(kanban.getTask(t.id).lumyNote).toContain('pas réussi');
    await supervisor.tick();
    expect(triagePrompts).toHaveLength(1);
  });
});

describe('autonomie jusqu’à la fusion (autoMerge)', () => {
  const column = (id: string) => kanban.getTask(id).column;

  it('sans test ni relecteur, fait relire par un autre abonnement puis fusionne', async () => {
    configure({ autoMerge: true });
    reviews = [APPROVED];
    const t = idea();
    await until(() => runs.length === 1);
    runs[0]!.end();
    await until(() => column(t.id) === 'done');
    expect(runs[0]!.provider).toBe('claude');
    expect(reviewers).toEqual(['codex']);
    expect(kanban.getTask(t.id)).toMatchObject({ reviewStatus: 'approved', lumyNote: null });
    expect(existsSync(path.join(repoDir, 'fait-0.txt'))).toBe(true);
  });

  it('sans autoMerge, ne fait rien relire et laisse la carte « À relire »', async () => {
    reviews = [APPROVED];
    const t = idea();
    await until(() => runs.length === 1);
    runs[0]!.end();
    await until(() => column(t.id) === 'review');
    await supervisor.tick();
    expect(reviewers).toEqual([]);
    expect(kanban.getTask(t.id)).toMatchObject({ column: 'review', held: false, lumyNote: null });
    // L'autorisation donnée après coup vaut pour les cartes déjà terminées.
    configure({ autoMerge: true });
    await until(() => column(t.id) === 'done');
    expect(reviewers).toEqual(['codex']);
  });

  it('attend le quota pour faire relire, sans rendre la carte', async () => {
    configure({ autoMerge: true });
    reviews = [APPROVED];
    const t = idea();
    await until(() => runs.length === 1);
    limits = [limit('claude', 'seven_day', 20), limit('codex', 'seven_day', 12)];
    runs[0]!.end();
    await until(() => kanban.getTask(t.id).lumyNote !== null);
    expect(kanban.getTask(t.id)).toMatchObject({ column: 'review', held: false });
    expect(kanban.getTask(t.id).lumyNote).toContain('quota');
    expect(reviewers).toEqual([]);
    limits = [limit('claude', 'seven_day', 90), limit('codex', 'seven_day', 12)];
    await until(() => column(t.id) === 'done');
    expect(reviewers).toEqual(['claude']); // faute d'un autre abonnement, celui de l'auteur
  });

  it('une relecture en panne est retentée une fois, puis la carte revient sans être fusionnée', async () => {
    configure({ autoMerge: true });
    reviews = [];
    const t = idea();
    await until(() => runs.length === 1);
    runs[0]!.end();
    await until(() => kanban.getTask(t.id).held);
    expect(kanban.getTask(t.id)).toMatchObject({ column: 'review', reviewStatus: 'failed' });
    expect(kanban.getTask(t.id).lumyNote).toContain('panne');
    expect(reviewers).toHaveLength(2);
    expect(existsSync(path.join(repoDir, 'fait-0.txt'))).toBe(false);
    // « Rendre à Lumy » redonne un essai.
    reviews = [APPROVED];
    kanban.update(t.id, { held: false });
    await until(() => column(t.id) === 'done');
  });

  it('relance une fois une vérification en échec avec sa sortie, puis fusionne', async () => {
    configure({ autoMerge: true });
    kanban.setQueue(projectId, { verifyCommand: 'test' });
    checks = [false];
    const t = idea('Idée', { maxRetries: 0 });
    await until(() => runs.length === 1);
    runs[0]!.end();
    await until(() => runs.length === 2);
    expect(runs[1]!.prompt).toContain('TEST ROUGE');
    expect(runs[1]!.prompt).toContain('sans repartir de zéro');
    runs[1]!.end();
    await until(() => column(t.id) === 'done');
  });

  it('ne fusionne jamais malgré des contrôles négatifs : un seul nouvel essai, puis la main', async () => {
    configure({ autoMerge: true });
    kanban.setQueue(projectId, { verifyCommand: 'test' });
    checks = [false, false];
    const a = idea('Tests rouges', { maxRetries: 0 });
    await until(() => runs.length === 1);
    runs[0]!.end();
    await until(() => runs.length === 2);
    runs[1]!.end();
    await until(() => kanban.getTask(a.id).held);
    expect(kanban.getTask(a.id)).toMatchObject({ column: 'review', verifyStatus: 'failed' });

    kanban.setQueue(projectId, { verifyCommand: null });
    reviews = Array.from({ length: 4 }, () => REMARKS);
    const b = idea('Remarques');
    // Deux relectures par lancement, deux lancements.
    for (let n = 3; n <= 6; n++) {
      await until(() => runs.length === n);
      runs[n - 1]!.end();
    }
    await until(() => kanban.getTask(b.id).held);
    expect(runs[4]!.prompt).toContain('division par zéro');
    expect(kanban.getTask(b.id)).toMatchObject({ column: 'review', reviewStatus: 'changes' });
    expect(existsSync(path.join(repoDir, 'fait-0.txt'))).toBe(false);
    expect(existsSync(path.join(repoDir, 'fait-2.txt'))).toBe(false);
  });

  it('un conflit est signalé sur la carte, sans fusion forcée', async () => {
    configure({ autoMerge: true });
    kanban.setQueue(projectId, { verifyCommand: 'test' });
    const t = idea();
    await until(() => runs.length === 1);
    writeFileSync(path.join(repoDir, 'fait-0.txt'), 'autre version\n');
    execFileSync('git', ['add', '.'], { cwd: repoDir });
    execFileSync('git', ['commit', '-q', '-m', 'autre'], { cwd: repoDir });
    runs[0]!.end();
    await until(() => kanban.getTask(t.id).held);
    expect(kanban.getTask(t.id).column).toBe('review');
    expect(kanban.getTask(t.id).lumyNote).toContain('Fusion impossible');
    expect(readFileSync(path.join(repoDir, 'fait-0.txt'), 'utf8').replace(/\r\n/g, '\n')).toBe(
      'autre version\n',
    );
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: repoDir }).toString()).toBe('');
  });

  it('tranche une question sur une tâche simple, la pose encore pour une grosse', async () => {
    configure({ autoMerge: true });
    triage = reply('small', 'Quel format ?');
    const t = idea();
    await until(() => runs.length === 1);
    expect(triagePrompts[0]).toContain('décide à la place de l’utilisateur');
    expect(runs[0]!.prompt).toContain('Quel format ?');
    expect(runs[0]!.prompt).toContain('laisse décider');
    expect(kanban.getTask(t.id)).toMatchObject({ held: false, lumyNote: null });
    triage = reply('large', 'Quelle base ?');
    const big = idea('Grosse');
    await until(() => kanban.getTask(big.id).held);
    expect(kanban.getTask(big.id)).toMatchObject({ column: 'idea', lumyNote: 'Quelle base ?' });
  });

  it('répond à l’agent qui pose une question en cours de tâche, seulement si l’autonomie est active', async () => {
    const a = idea('avec question');
    await until(() => runs.length === 1);
    await supervisor.tick();
    expect(declined).toEqual([]);
    await kanban.stopTask(a.id);
    configure({ autoMerge: true });
    idea('Autre avec question');
    await until(() => runs.length === 2);
    await until(() => declined.length === 1);
    expect(declined[0]).toMatch(/^deny .*laisse décider/);
  });

  it('un cadrage raté n’arrête pas la carte', async () => {
    configure({ autoMerge: true });
    triage = 'désolé';
    const t = idea();
    await until(() => runs.length === 1);
    expect(kanban.getTask(t.id)).toMatchObject({ complexity: 'medium', held: false });
  });
});

describe('champ libre, 100 % des quotas et consignes', () => {
  const column = (id: string) => kanban.getTask(id).column;

  it('champ libre : tranche même les grosses tâches, approuve les plans et relaye le mandat aux agents', async () => {
    configure({ fullAutonomy: true });
    kanban.setQueue(projectId, { verifyCommand: 'test' });
    triage = reply('large', 'Quelle architecture ?');
    const t = idea('Grosse avec question et avec plan');
    await until(() => runs.length === 1);
    expect(triagePrompts[0]).toContain('champ libre');
    expect(runs[0]!.prompt).toContain('champ libre');
    expect(runs[0]!.prompt).toContain('Quelle architecture ?');
    expect(kanban.getTask(t.id)).toMatchObject({ column: 'in_progress', held: false });
    await until(() => declined.length === 2);
    expect(declined).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^deny .*champ libre/),
        'allow undefined',
      ]),
    );
    runs[0]!.end();
    await until(() => column(t.id) === 'done');
    expect(existsSync(path.join(repoDir, 'fait-0.txt'))).toBe(true);
  });

  it('champ libre : relance jusqu’à 3 fois en cas d’échec avant de rendre la main', async () => {
    configure({ fullAutonomy: true });
    kanban.setQueue(projectId, { verifyCommand: 'test' });
    checks = [false, false, false, true];
    const t = idea('Coriace', { maxRetries: 0 });
    for (let n = 1; n <= 4; n++) {
      await until(() => runs.length === n);
      runs[n - 1]!.end();
    }
    await until(() => column(t.id) === 'done');
    expect(runs).toHaveLength(4);
  });

  it('100 % des quotas : lance même sous la réserve habituelle et signale « quota épuisé » à 0 %', async () => {
    configure({ useAllQuota: true });
    limits = [limit('claude', 'seven_day', 5), limit('codex', 'seven_day', 0)];
    const t = idea('Dernière goutte');
    await until(() => runs.length === 1);
    expect(runs[0]!.provider).toBe('claude');
    expect(kanban.getTask(t.id).column).toBe('in_progress');
    limits = [limit('claude', 'seven_day', 0), limit('codex', 'seven_day', 0)];
    idea('Plus de quota');
    await supervisor.tick();
    expect(supervisor.state().status).toContain('quota épuisé (claude, codex)');
    expect(supervisor.allows('claude')).toBe(false);
  });

  it('transmet les consignes libres au cadrage, à l’agent de code et au relecteur', async () => {
    configure({ autoMerge: true, instructions: 'Ne touche pas aux migrations SQL.' });
    reviews = [APPROVED];
    const t = idea('Nettoyage');
    await until(() => runs.length === 1);
    expect(triagePrompts[0]).toContain('Ne touche pas aux migrations SQL.');
    expect(runs[0]!.prompt).toContain('Ne touche pas aux migrations SQL.');
    runs[0]!.end();
    await until(() => column(t.id) === 'done');
    expect(reviewPrompts[0]).toContain('Ne touche pas aux migrations SQL.');
  });

  it('les anciens réglages lumyKanban sans les nouveaux champs restent valides', () => {
    const repo = new Repo(storage.db);
    repo.setSetting('lumyKanban', {
      enabled: true,
      providers: ['claude'],
      weeklyReserve: 25,
      sessionReserve: 10,
      maxParallel: 3,
      autoMerge: true,
      pausedProjects: [],
    });
    const fresh = new SettingsService(repo).get().lumyKanban;
    expect(fresh).toMatchObject({
      enabled: true,
      weeklyReserve: 25,
      useAllQuota: false,
      fullAutonomy: false,
      instructions: '',
    });
  });
});
