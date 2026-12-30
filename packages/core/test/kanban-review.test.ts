import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
import { parseReview, reviewChanges } from '../src/kanban-review';
import { silentLogger } from '../src/logger';
import { ProjectService } from '../src/project-service';
import { SessionManager } from '../src/session-manager';
import { SettingsService } from '../src/settings';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { waitFor } from './helpers';

const OK = JSON.stringify({ summary: 'Rien à redire', remarks: [] });
const BLOCKING = JSON.stringify({
  summary: 'Un bug',
  remarks: [
    { severity: 'blocking', file: 'a.txt:1', comment: 'division par zéro' },
    { severity: 'minor', comment: 'nom peu clair' },
  ],
});

describe('avis du relecteur', () => {
  it('seule une remarque bloquante refuse, et une réponse inexploitable n’est jamais un accord', () => {
    expect(parseReview('```json\n' + OK + '\n```')).toEqual({ approved: true, text: 'Rien à redire' });
    const r = parseReview(BLOCKING);
    expect(r.approved).toBe(false);
    expect(r.text).toContain('- a.txt:1 : division par zéro');
    expect(r.text).toContain('Remarques mineures');
    expect(() => parseReview('Tout va bien !')).toThrow(/illisible/);
    expect(() => parseReview('{"summary":"ok"}')).toThrow(/invalide/);
  });

  it('refuse toute permission demandée et s’arrête sur interruption', async () => {
    const answers: string[] = [];
    let closed = 0;
    let sink!: AdapterSink;
    const adapter = {
      engine: 'fake',
      capabilities: CLAUDE_CAPABILITIES,
      start(options: AdapterStartOptions, s: AdapterSink) {
        sink = s;
        expect(options.permissionMode).toBe('plan');
        return {
          send: () =>
            s.emit({
              type: 'permission.request',
              requestId: 'r',
              tool: 'Bash',
              input: {},
              suggestions: [],
            }),
          respondPermission: (_id: string, d: string) => void answers.push(d),
          close: async () => void closed++,
        };
      },
    } as unknown as AgentAdapter;
    const ac = new AbortController();
    const p = reviewChanges(adapter, {
      cwd: '/',
      title: 't',
      description: '',
      diff: 'd',
      signal: ac.signal,
    });
    expect(sink).toBeDefined();
    ac.abort();
    await expect(p).rejects.toThrow(/interrompue/);
    expect(answers).toEqual(['deny']);
    expect(closed).toBe(1);
  });
});

let base: string;
let storage: Storage;
let kanban: KanbanService;
let projectId: string;
let agentPrompts: string[];
let reviewPrompts: string[];
let replies: Array<string | null>;
let stopReview: (() => void) | null;

beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'lumio-review-'));
  const repoDir = path.join(base, 'repo');
  mkdirSync(repoDir);
  const git = (...a: string[]) => execFileSync('git', a, { cwd: repoDir });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'T');
  git('config', 'user.email', 't@example.com');
  writeFileSync(path.join(repoDir, 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  agentPrompts = [];
  reviewPrompts = [];
  replies = [];
  stopReview = null;

  // L'agent (claude) écrit un fichier non suivi ; le relecteur (codex) rend l'avis suivant de `replies`.
  const agent = {
    engine: 'claude',
    capabilities: CLAUDE_CAPABILITIES,
    start: (o: AdapterStartOptions, sink: AdapterSink) => ({
      send(prompt: string) {
        agentPrompts.push(prompt);
        if (!prompt.includes('sans rien faire'))
          writeFileSync(path.join(o.cwd, 'nouveau.txt'), `v${agentPrompts.length}\n`);
        queueMicrotask(() =>
          sink.emit({ type: 'turn.completed', reason: 'completed', durationMs: 1 }),
        );
      },
      interrupt: async () => {},
      close: async () => {},
    }),
  } as unknown as AgentAdapter;
  const reviewer = {
    engine: 'codex',
    capabilities: CLAUDE_CAPABILITIES,
    start: (_o: AdapterStartOptions, sink: AdapterSink) => ({
      send(prompt: string) {
        reviewPrompts.push(prompt);
        const reply = replies.shift();
        if (reply === null) return void (stopReview = () => undefined); // ne répond jamais
        queueMicrotask(() => {
          if (reply === undefined) sink.emit({ type: 'error', code: 'x', message: 'quota' });
          else {
            sink.emit({ type: 'message.completed', messageId: 'm', text: reply });
            sink.emit({ type: 'turn.completed', reason: 'completed', durationMs: 1 });
          }
        });
      },
      close: async () => {},
    }),
  } as unknown as AgentAdapter;

  storage = openStorage(':memory:');
  const repo = new Repo(storage.db);
  const ref: { kanban?: KanbanService } = {};
  const adapters = { claude: agent, codex: reviewer };
  const manager = new SessionManager(repo, adapters, silentLogger, {
    onTurnCompleted: (s, r) => void ref.kanban?.handleTurnCompleted(s, r),
  });
  const settings = new SettingsService(repo);
  const projects = new ProjectService(repo, manager, settings);
  kanban = new KanbanService(repo, manager, {
    worktreesDir: path.join(base, 'worktrees'),
    engineFor: (p) => p,
    adapterFor: (e) => adapters[e as 'claude' | 'codex'],
    settings,
    projects,
  });
  ref.kanban = kanban;
  projectId = projects.add(repoDir, 'Demo').id;
  kanban.setQueue(projectId, { reviewProvider: 'codex' });
});
afterEach(() => {
  kanban.dispose();
  storage.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
});

const run = async (title = 'T1') => {
  const t = kanban.create({ projectId, title });
  await kanban.startTask(t.id);
  await waitFor(() => kanban.getTask(t.id).column === 'review');
  return kanban.getTask(t.id);
};

describe('relecture croisée dans la file Kanban', () => {
  it('renvoie les remarques bloquantes à l’agent, puis valide après correction', async () => {
    replies = [BLOCKING, OK];
    expect(await run()).toMatchObject({ reviewStatus: 'approved', reviewCount: 2 });
    expect(agentPrompts).toHaveLength(2);
    expect(agentPrompts[1]).toContain('division par zéro');
    expect(reviewPrompts[0]).toContain('+v1'); // fichier non suivi inclus
    expect(reviewPrompts[0]).not.toContain('relecture précédente');
    expect(reviewPrompts[1]).toContain('+v2');
    expect(reviewPrompts[1]).toContain('relecture précédente');
  });

  it('s’arrête après deux relectures et laisse les remarques à l’utilisateur', async () => {
    replies = [BLOCKING, BLOCKING, OK];
    const t = await run();
    expect(t).toMatchObject({ reviewStatus: 'changes', reviewCount: 2 });
    expect(t.reviewOutput).toContain('division par zéro');
    expect(agentPrompts).toHaveLength(2);
  });

  it('une relecture impossible ou sans objet ne bloque pas la carte et se voit', async () => {
    expect(await run()).toMatchObject({ reviewStatus: 'failed', reviewCount: 0 });
    const empty = await run('sans rien faire');
    expect(empty.reviewOutput).toBe('Aucune modification à relire.');
    expect(reviewPrompts).toHaveLength(1);
  });

  it('interrompre pendant la relecture remet la carte à faire', async () => {
    replies = [null];
    const t = kanban.create({ projectId, title: 'T1' });
    await kanban.startTask(t.id);
    await waitFor(() => stopReview);
    expect(kanban.getTask(t.id).reviewStatus).toBe('running');
    await kanban.stopTask(t.id);
    await waitFor(() => kanban.getTask(t.id).reviewStatus === 'none');
    expect(kanban.getTask(t.id).column).toBe('todo');
  });

  it('sans relecteur, rien ne change ; changer de relecteur oublie son modèle', async () => {
    kanban.setQueue(projectId, { reviewModel: 'gpt-x' });
    expect(kanban.setQueue(projectId, { reviewProvider: null }).queue.reviewModel).toBeNull();
    expect(await run()).toMatchObject({ reviewStatus: 'none' });
    expect(reviewPrompts).toHaveLength(0);
  });
});
