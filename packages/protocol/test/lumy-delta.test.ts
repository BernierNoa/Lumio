import { describe, expect, it } from 'vitest';
import {
  LumySnapshotDelta,
  applyLumyDelta,
  diffLumySnapshot,
  type LumyInboxItem,
  type LumySnapshot,
  type LumyTask,
} from '../src/index';

const task = (id: string, patch: Partial<LumyTask> = {}): LumyTask => ({
  id,
  title: id,
  prompt: 'p',
  status: 'completed',
  priority: 'medium',
  progress: 100,
  statusNote: '',
  result: '',
  source: 'user',
  routineId: null,
  sessionId: null,
  createdAt: 1,
  startedAt: 1,
  completedAt: 1,
  updatedAt: 1,
  ...patch,
});
const item = (id: string, patch: Partial<LumyInboxItem> = {}): LumyInboxItem => ({
  id,
  kind: 'task_done',
  title: id,
  body: '',
  unread: true,
  pinned: false,
  archived: false,
  taskId: null,
  routineId: null,
  approvalId: null,
  createdAt: 1,
  ...patch,
});
const stage: LumySnapshot['stage'] = {
  id: 's',
  title: 'Scène',
  scene: { kind: 'html', html: '<p>x</p>' },
  live: null,
  actions: [],
  pinned: false,
  createdAt: 1,
  updatedAt: 1,
};
const snap = (patch: Partial<LumySnapshot> = {}): LumySnapshot => ({
  profile: {
    id: 'default',
    name: 'Lumy',
    handle: '@lumy',
    orbStyle: 'orb',
    tagline: '',
    personality: '',
    instructions: '',
    rules: [],
    autonomy: 'balanced',
    provider: 'claude',
    model: null,
    fastMode: true,
    fastModel: null,
    effort: null,
    projectId: null,
    memoryMode: 'read_write',
    mcpEnabled: true,
    heartbeatEnabled: false,
    heartbeatCron: '',
    mainSessionId: null,
    lastHeartbeatAt: null,
    nextHeartbeatAt: null,
    createdAt: 1,
    updatedAt: 1,
  },
  status: 'idle',
  unreadCount: 0,
  pendingApprovalsCount: 0,
  activeTasksCount: 0,
  sessionIds: [],
  tasks: [],
  routines: [],
  approvals: [],
  inbox: [],
  spaces: [],
  stage: null,
  ...patch,
});

describe('Changements de l’état Lumy', () => {
  const a = task('a');
  const b = task('b');
  const base = snap({ tasks: [a, b], inbox: [item('i')], stage });

  it.each<[string, LumySnapshot]>([
    ['ajout', { ...base, tasks: [task('c'), a, b] }],
    ['modification', { ...base, tasks: [a, { ...b, progress: 5 }] }],
    ['modification sans updatedAt', { ...base, inbox: [item('i', { unread: false })] }],
    ['suppression', { ...base, tasks: [b] }],
    ['réordonnancement', { ...base, tasks: [b, a] }],
    ['scène refermée', { ...base, stage: null }],
    ['scène modifiée', { ...base, stage: { ...stage, title: 'Autre' } }],
    ['compteurs seuls', { ...base, status: 'working', unreadCount: 4 }],
  ])('%s : appliquer les changements redonne l’état exact', (_, next) => {
    const delta = LumySnapshotDelta.parse(diffLumySnapshot(base, next));
    expect(applyLumyDelta(base, delta)).toEqual(next);
  });

  it('sans état précédent, transmet tout', () => {
    expect(applyLumyDelta(snap(), diffLumySnapshot(null, base))).toEqual(base);
  });

  it('garde la référence des éléments inchangés et omet la scène inchangée', () => {
    const delta = diffLumySnapshot(base, { ...base, tasks: [{ ...a }, { ...b, progress: 1 }] });
    expect(delta.tasks.changed.map((t) => t.id)).toEqual(['b']);
    expect('stage' in delta).toBe(false);
    expect(applyLumyDelta(base, delta)!.tasks[0]).toBe(a);
  });

  it('signale un élément introuvable au lieu de l’oublier', () => {
    const delta = diffLumySnapshot(base, base);
    expect(applyLumyDelta(snap(), delta)).toBeNull();
  });

  it('une mission modifiée sur 100 pèse moins de 5 % de l’état', () => {
    const tasks = Array.from({ length: 100 }, (_, i) =>
      task(`t${i}`, { result: 'y'.repeat(5_000) }),
    );
    const prev = snap({ tasks });
    const next = snap({ tasks: tasks.map((t, i) => (i === 3 ? { ...t, progress: 1 } : t)) });
    const ratio =
      JSON.stringify(diffLumySnapshot(prev, next)).length / JSON.stringify(next).length;
    expect(ratio).toBeLessThan(0.05);
  });
});
