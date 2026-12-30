import type { AgentEvent, AgentEventDraft, Provider } from '@lumio/protocol';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLAUDE_CAPABILITIES, type AdapterStartOptions, type AgentAdapter } from '../src/adapter';
import { classifyError } from '../src/errors';
import { KanbanService } from '../src/kanban';
import { silentLogger } from '../src/logger';
import { ProjectService } from '../src/project-service';
import type { PushEvent } from '../src/push';
import { QUOTA_RESET_MARGIN_MS, quotaFailureOf, turnUnfinished } from '../src/quota-relay';
import { SessionManager } from '../src/session-manager';
import { SettingsService } from '../src/settings';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { waitFor } from './helpers';

const NOW = 1_800_000_000_000;
const HOUR = 3600_000;

const events = (...drafts: AgentEventDraft[]): AgentEvent[] =>
  drafts.map((d, i) => ({ ...d, sessionId: 's', seq: i + 1, ts: NOW }) as AgentEvent);
const user: AgentEventDraft = { type: 'message.user', text: 'go' };
const failed: AgentEventDraft = { type: 'turn.completed', reason: 'error', durationMs: 1 };
const error = (message: string, code = 'x'): AgentEventDraft => ({ type: 'error', code, message });
const limit = (resetsAt: number): AgentEventDraft => ({
  type: 'rate.limit',
  status: 'rejected',
  windows: [{ window: 'five_hour', status: 'rejected', resetsAt }],
});

describe('détection d’une limite d’usage', () => {
  it('reconnaît le quota et l’heure annoncée, et ignore les autres erreurs', () => {
    expect(
      quotaFailureOf(events(user, limit(NOW + HOUR), error('Le tour a échoué'), failed), NOW),
    ).toEqual({ resetsAt: NOW + HOUR, transient: false });
    expect(quotaFailureOf(events(user, error('usage limit reached'), failed), NOW)).toEqual({
      resetsAt: null,
      transient: false,
    });
    expect(quotaFailureOf(events(user, error('Overloaded'), failed), NOW)?.transient).toBe(true);
    expect(quotaFailureOf(events(user, error('boom'), failed), NOW)).toBeNull();
    expect(quotaFailureOf(events(user, limit(NOW + HOUR), error('401'), failed), NOW)).toBeNull();
    // Limite d'un tour précédent : sans effet sur le tour courant.
    expect(
      quotaFailureOf(events(user, limit(NOW + HOUR), failed, user, error('boom'), failed), NOW),
    ).toBeNull();
    expect(classifyError("You've hit your session limit · resets 3pm")).toBe('rate_limit');
  });

  it('repère un tour resté inachevé', () => {
    expect(turnUnfinished(events(user))).toBe(true);
    expect(turnUnfinished(events(user, failed))).toBe(false);
    expect(turnUnfinished([])).toBe(false);
  });
});

interface Run {
  provider: Provider;
  options: AdapterStartOptions;
  prompts: string[];
  emit: (d: AgentEventDraft) => void;
  crash: (e: unknown) => void;
}

let base: string;
let repoDir: string;
let storage: Storage;
let repo: Repo;
let clock: number;
let runs: Run[];
let pushes: PushEvent[];
const services: KanbanService[] = [];

/** Les résumés répondent seuls ; les vrais tours sont pilotés par le test. */
const adapterOf = (provider: Provider): AgentAdapter => ({
  engine: provider,
  capabilities: CLAUDE_CAPABILITIES,
  start(options, sink) {
    const run: Run = {
      provider,
      options,
      prompts: [],
      emit: (d) => sink.emit(d),
      crash: (e) => sink.crash(e),
    };
    return {
      send(prompt: string) {
        run.prompts.push(prompt);
        if (!prompt.startsWith('Résume cette conversation')) runs.push(run);
        else {
          sink.emit({ type: 'message.completed', messageId: 'm', text: 'RÉSUMÉ' });
          sink.emit({ type: 'turn.completed', reason: 'completed', durationMs: 1 });
        }
      },
      async interrupt() {},
      async setMode() {},
      async setModel() {},
      respondPermission() {},
      async close() {},
    };
  },
});

function boot(relay: Provider[] = []) {
  const ref: { kanban?: KanbanService } = {};
  const manager = new SessionManager(
    repo,
    { claude: adapterOf('claude'), codex: adapterOf('codex'), agy: adapterOf('agy') },
    silentLogger,
    { onTurnCompleted: (s, r) => void ref.kanban?.handleTurnCompleted(s, r) },
  );
  const settings = new SettingsService(repo);
  settings.update({ quotaRelayProviders: relay });
  const projects = new ProjectService(repo, manager, settings);
  const kanban = new KanbanService(repo, manager, {
    worktreesDir: path.join(base, 'worktrees'),
    engineFor: (p) => p,
    settings,
    projects,
    relayAvailable: () => true,
    relayModel: (p) => `${p}-modele`,
    notify: (e) => pushes.push(e),
    now: () => clock,
  });
  ref.kanban = kanban;
  services.push(kanban);
  return { kanban, manager, projects };
}
const hitLimit = (run: Run, resetsAt = clock + HOUR) => {
  run.emit(limit(resetsAt));
  run.emit(error('usage limit reached', 'rate_limit'));
  run.emit(failed);
};
const started = (n: number) => waitFor(() => runs.length === n && runs[n - 1]!.prompts.length > 0);

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'lumio-relay-'));
  repoDir = path.join(base, 'repo');
  mkdirSync(repoDir);
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repoDir });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.com');
  writeFileSync(path.join(repoDir, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  storage = openStorage(':memory:');
  repo = new Repo(storage.db);
  clock = NOW;
  runs = [];
  pushes = [];
});
afterEach(() => {
  for (const s of services.splice(0)) s.dispose();
  storage.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
});

describe('file Kanban et limites d’usage', () => {
  it('sans relais : une seule tâche est tentée, puis reprise dans le même worktree à la remise à zéro', async () => {
    const { kanban, projects } = boot();
    const p = projects.add(repoDir, 'Demo');
    for (const title of ['T1', 'T2', 'T3']) kanban.create({ projectId: p.id, title });
    kanban.setQueue(p.id, { queueActive: true, maxConcurrentTasks: 1 });
    await started(1);
    hitLimit(runs[0]!);
    await waitFor(() => kanban.list(p.id).tasks.every((t) => t.column === 'todo'));
    const t1 = kanban.list(p.id).tasks.find((t) => t.title === 'T1')!;
    expect(t1.resumeAt).toBe(NOW + HOUR + QUOTA_RESET_MARGIN_MS);
    expect(kanban.list(p.id).tasks[0]!.id).toBe(t1.id);
    expect(pushes.map((e) => e.title)).toEqual(['Limite Claude atteinte']);

    await kanban.wake();
    expect(runs).toHaveLength(1);

    clock = t1.resumeAt!;
    await kanban.wake();
    await started(2);
    expect(runs[1]!.options.cwd).toBe(runs[0]!.options.cwd);
    expect(runs[1]!.prompts.at(-1)).toContain('interrompu');
    expect(kanban.getTask(t1.id)).toMatchObject({ column: 'in_progress', resumeAt: null });
  });

  it('avec relais : continue chez le suivant avec résumé et worktree, sans fausser le quota de l’ancien', async () => {
    const { kanban, projects } = boot(['claude', 'codex', 'agy']);
    const p = projects.add(repoDir, 'Demo');
    const task = kanban.create({ projectId: p.id, title: 'T1', description: 'Détail' });
    const first = (await kanban.startTask(task.id)).session;
    hitLimit(runs[0]!);
    await started(2);
    const next = runs[1]!;
    expect(next.provider).toBe('codex');
    expect(next.options).toMatchObject({ model: 'codex-modele', cwd: runs[0]!.options.cwd });
    expect(next.prompts[0]).toContain('RÉSUMÉ');
    expect(next.prompts[0]).toContain('T1\n\nDétail');
    const now = kanban.getTask(task.id);
    expect(now).toMatchObject({ column: 'in_progress', relayProvider: 'codex' });
    expect(now.sessionId).not.toBe(first.id);
    expect(repo.getSession(first.id)).toMatchObject({ provider: 'claude', worktreePath: null });
    expect(repo.listActiveWorktreeSessions(p.id).map((s) => s.id)).toEqual([now.sessionId]);

    // Le deuxième est aussi à sa limite → troisième ; puis plus personne → pause. La consigne ne s'empile pas.
    hitLimit(next);
    await started(3);
    expect(runs[2]!.provider).toBe('agy');
    expect(runs[2]!.prompts[0]!.match(/Demande à terminer/g)).toHaveLength(1);
    hitLimit(runs[2]!);
    await waitFor(() => kanban.getTask(task.id).column === 'todo');
    expect(kanban.getTask(task.id).resumeAt).not.toBeNull();
  });

  it('une nouvelle tâche de la file part directement chez le relais', async () => {
    const { kanban, projects } = boot(['codex']);
    const p = projects.add(repoDir, 'Demo');
    kanban.create({ projectId: p.id, title: 'T1' });
    kanban.create({ projectId: p.id, title: 'T2' });
    kanban.setQueue(p.id, { queueActive: true, maxConcurrentTasks: 1 });
    await started(1);
    hitLimit(runs[0]!);
    await started(2);
    runs[1]!.emit({ type: 'turn.completed', reason: 'completed', durationMs: 1 });
    await started(3);
    expect(runs[2]).toMatchObject({ provider: 'codex', prompts: ['T2'] });
    expect(runs[2]!.options.cwd).not.toBe(runs[1]!.options.cwd);
  });

  it('surcharge passagère : pas de relais, nouvel essai rapide', async () => {
    const { kanban, projects } = boot(['codex']);
    const p = projects.add(repoDir, 'Demo');
    const task = kanban.create({ projectId: p.id, title: 'T1' });
    await kanban.startTask(task.id);
    runs[0]!.emit(error('Overloaded'));
    runs[0]!.emit(failed);
    await waitFor(() => kanban.getTask(task.id).column === 'todo');
    expect(kanban.getTask(task.id).resumeAt).toBe(NOW + 5 * 60_000);
    expect(runs).toHaveLength(1);
  });

  it('arrêter la carte pendant le relais n’en lance aucun', async () => {
    const { kanban, projects } = boot(['codex']);
    const p = projects.add(repoDir, 'Demo');
    const task = kanban.create({ projectId: p.id, title: 'T1' });
    await kanban.startTask(task.id);
    hitLimit(runs[0]!);
    await kanban.stopTask(task.id);
    await new Promise((r) => setTimeout(r, 50));
    expect(runs).toHaveLength(1);
    expect(kanban.getTask(task.id)).toMatchObject({ column: 'todo', resumeAt: null });
  });

  it('erreur ordinaire ou plantage du moteur : à relire, sans rester bloquée', async () => {
    const { kanban, projects } = boot(['codex']);
    const p = projects.add(repoDir, 'Demo');
    const task = kanban.create({ projectId: p.id, title: 'T1' });
    await kanban.startTask(task.id);
    runs[0]!.crash(new Error('process exited'));
    await waitFor(() => kanban.getTask(task.id).column === 'review');
    expect(kanban.getTask(task.id).verifyStatus).toBe('failed');
  });

  it('redémarrage : la carte coupée reprend et la file repart ; la limite en cours est retrouvée', async () => {
    const a = boot();
    const p = a.projects.add(repoDir, 'Demo');
    const task = a.kanban.create({ projectId: p.id, title: 'T1' });
    a.kanban.setQueue(p.id, { queueActive: true, maxConcurrentTasks: 1 });
    await started(1);
    a.kanban.dispose();
    repo.resetStaleStatuses();

    const b = boot();
    await b.kanban.recover();
    await started(2);
    expect(runs[1]!.options.cwd).toBe(runs[0]!.options.cwd);
    hitLimit(runs[1]!);
    await waitFor(() => b.kanban.getTask(task.id).column === 'todo');
    b.kanban.dispose();

    const c = boot();
    await c.kanban.recover();
    expect(runs).toHaveLength(2);
  });
});

describe('relais manuel', () => {
  it('renvoie la dernière demande telle quelle dans le Chat', async () => {
    const { manager } = boot();
    const s = manager.create({ kind: 'chat', engine: 'claude', permissionMode: 'default' });
    manager.send(s.id, 'Quelle heure est-il ?');
    hitLimit(runs[0]!);
    const next = await manager.relay(s.id, { provider: 'codex', engine: 'codex', label: 'ChatGPT' });
    expect(next).toMatchObject({ provider: 'codex', kind: 'chat' });
    const sent = manager.get(next.id).events.find((e) => e.type === 'message.user');
    expect(sent).toMatchObject({ text: 'Quelle heure est-il ?' });
    await expect(
      manager.relay(next.id, { provider: 'agy', engine: 'agy', label: 'Gemini' }),
    ).rejects.toThrow(/fin du tour/);
  });
});
