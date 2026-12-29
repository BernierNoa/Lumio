import type { KanbanTaskInfo, LumyUiAction, SessionInfo, UsageSummary } from '@lumio/protocol';
import { LumyStageScene } from '@lumio/protocol';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAdapter } from '../src/adapters/fake';
import { LumyService, type LumyServiceOptions } from '../src/lumy';
import { CpuMeter, LumyLive } from '../src/lumy-live';
import { SessionManager } from '../src/session-manager';
import { openStorage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';

let storage: ReturnType<typeof openStorage>;
let services: LumyService[];
let chatsDir: string;
let managers: SessionManager[];
let tasks: Array<Partial<KanbanTaskInfo>>;
let sessions: Array<Partial<SessionInfo>>;
let actions: LumyUiAction[];

const totals = {
  turns: 2,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  costUsd: 1.5,
};
const live = () =>
  new LumyLive({
    sessions: () => sessions as SessionInfo[],
    projects: () => [{ id: 'p', name: 'Lumio' }],
    kanbanTasks: () => tasks as KanbanTaskInfo[],
    usage: () => ({ totals, byDay: [{ ...totals, day: '2026-12-29' }] }) as unknown as UsageSummary,
    limits: () => [
      { provider: 'claude', window: 'five_hour', utilization: 0.92, updatedAt: 1, expired: false },
      { provider: 'codex', window: 'five_hour', utilization: 0.5, updatedAt: 1, expired: true },
    ],
  });

function build(over: Partial<LumyServiceOptions> = {}) {
  const manager = new SessionManager(
    new Repo(storage.db),
    { fake: new FakeAdapter({ fixture: [] }) },
    undefined,
    { chatsDir },
  );
  managers.push(manager);
  const reader = live();
  const lumy = new LumyService(storage.db, manager, {
    engineFor: () => 'fake',
    live: () => reader,
    onAction: (a) => (actions.push(a), true),
    putStagePreview: () => `/artifact/${Math.random()}`,
    ...over,
  });
  services.push(lumy);
  return lumy;
}

beforeEach(() => {
  vi.useFakeTimers();
  storage = openStorage(':memory:');
  services = [];
  managers = [];
  chatsDir = mkdtempSync(join(tmpdir(), 'lumio-lumy-live-'));
  actions = [];
  tasks = [{ column: 'todo', title: 'A' }];
  sessions = [];
});
afterEach(() => {
  services.forEach((l) => l.stopScheduler());
  storage.close();
  rmSync(chatsDir, { recursive: true, force: true });
  vi.useRealTimers();
});

describe('Scènes en direct', () => {
  it('chaque source donne une scène valide, même sans aucune donnée', () => {
    for (const source of ['system', 'sessions', 'usage', 'quotas', 'kanban'] as const) {
      const built = live().build({ source }, { activeTasks: 0, pendingApprovals: 0 });
      expect(() => LumyStageScene.parse(built.scene)).not.toThrow();
      expect(built.actions.length).toBeGreaterThan(0);
    }
  });

  it('quotas : ignore les fenêtres déjà remises à zéro', () => {
    const { scene } = live().build({ source: 'quotas' }, { activeTasks: 0, pendingApprovals: 0 });
    expect(scene).toMatchObject({ items: [{ displayValue: '92 %', tone: 'danger' }] });
  });

  it('mesure le processeur entre deux lectures', () => {
    const reads = [
      { idle: 0, total: 0 },
      { idle: 75, total: 100 },
      { idle: 75, total: 100 },
      { idle: 75, total: 200 },
    ];
    const meter = new CpuMeter(() => reads.shift()!);
    expect([meter.sample(), meter.sample(), meter.sample()]).toEqual([25, 25, 100]);
  });

  it('se rafraîchit seule, ne diffuse que les changements et garde le même identifiant', () => {
    const lumy = build();
    const stage = lumy.presentLiveStage({ source: 'kanban' });
    const seen: string[] = [];
    lumy.subscribe((s) => seen.push(JSON.stringify(s.stage)));
    vi.advanceTimersByTime(20_000);
    expect(seen).toHaveLength(0);
    tasks.push({ column: 'done', title: 'B' });
    vi.advanceTimersByTime(5_000);
    expect(seen).toHaveLength(1);
    expect(lumy.getStage()).toMatchObject({ id: stage.id, scene: { subtitle: '2 tâches' } });
  });

  it('aucune interface ouverte, ou scène fermée : plus aucune lecture', () => {
    const watched = vi.fn(() => false);
    const lumy = build({ watched });
    lumy.presentLiveStage({ source: 'kanban' });
    tasks.push({ column: 'done', title: 'B' });
    vi.advanceTimersByTime(5_000);
    expect(lumy.getStage()).toMatchObject({ scene: { subtitle: '1 tâche' } });
    lumy.clearStage();
    watched.mockClear();
    vi.advanceTimersByTime(20_000);
    expect(watched).not.toHaveBeenCalled();
  });

  it('remplacer la scène met fin au direct ; sa légende n’est pas modifiable', () => {
    const lumy = build();
    lumy.presentLiveStage({ source: 'system' });
    expect(() => lumy.updateStage({ caption: 'inventée' })).toThrow('scène en direct');
    const next = lumy.updateStage({ scene: { kind: 'code', code: 'x' } });
    expect(next).toMatchObject({ live: null, actions: [] });
  });
});

describe('Historique des projections', () => {
  const html = (n: number) => ({
    title: `S${n}`,
    scene: { kind: 'html' as const, html: `<p>${n}</p>` },
  });

  it('remet la projection en place au redémarrage, avec un aperçu neuf', () => {
    const before = build().presentStage({
      ...html(1),
      actions: [{ type: 'navigate', label: 'Code', route: 'code' }],
    });
    const after = build().getStage();
    expect(after).toMatchObject({ id: before.id, title: 'S1', actions: before.actions });
    const path = (s: typeof after) => s?.scene.kind === 'html' && s.scene.previewPath;
    expect(path(after)).toBeTruthy();
    expect(path(after)).not.toBe(path(before));
  });

  it('une projection fermée ne revient pas, mais reste dans l’historique', () => {
    const lumy = build();
    const s = lumy.presentStage(html(1));
    lumy.clearStage();
    const next = build();
    expect(next.getStage()).toBeNull();
    expect(next.stageHistory().map((x) => x.id)).toEqual([s.id]);
    expect(next.restoreStage(s.id).title).toBe('S1');
    next.forgetStage(s.id);
    expect(next.getStage()).toBeNull();
    expect(next.stageHistory()).toEqual([]);
    expect(() => next.restoreStage(s.id)).toThrow('historique');
  });

  it('garde 20 projections et une seule par source en direct', () => {
    const lumy = build();
    lumy.presentStage({ ...html(0), pinned: true });
    for (let i = 1; i < 25; i++) {
      vi.advanceTimersByTime(1_000);
      lumy.presentStage(html(i));
    }
    const titles = lumy.stageHistory().map((s) => s.title);
    expect(titles).toHaveLength(20);
    expect(titles[0]).toBe('S24');
    expect(titles).toContain('S0');
    lumy.presentLiveStage({ source: 'kanban' });
    lumy.presentLiveStage({ source: 'kanban' });
    expect(lumy.stageHistory().filter((s) => s.live)).toHaveLength(1);
  });

  it('une ligne illisible n’empêche pas Lumio de démarrer', () => {
    build().presentStage(html(1));
    storage.raw.prepare("UPDATE lumy_stages SET scene_json = '{'").run();
    expect(build().getStage()).toBeNull();
  });
});

describe('Vision : une image choisie par l’utilisateur', () => {
  const image = { mediaType: 'image/jpeg' as const, dataBase64: 'aGk=' };
  const main = (lumy: LumyService) => lumy.ensureMainSession().session.id;
  const requestId = () => {
    const a = actions.findLast((x) => x.type === 'capture.request');
    return a?.type === 'capture.request' ? a.requestId : '';
  };

  it('renvoie l’image choisie, et une seule demande à la fois', async () => {
    const lumy = build();
    const asked = lumy.requestCapture(main(lumy), 'voir l’erreur');
    expect(() => lumy.requestCapture(main(lumy), 'encore')).toThrow('déjà affichée');
    lumy.submitCapture(requestId(), image);
    expect(await asked).toEqual(image);
    expect(actions.at(-1)).toMatchObject({ type: 'capture.closed' });
    expect(() => lumy.submitCapture(requestId(), image)).toThrow('plus d’actualité');
  });

  it('refus, absence de réponse et interface fermée : jamais d’image', async () => {
    const lumy = build();
    const refused = expect(lumy.requestCapture(main(lumy), 'x')).rejects.toThrow('refusé');
    lumy.submitCapture(requestId());
    await refused;
    const ignored = expect(lumy.requestCapture(main(lumy), 'x')).rejects.toThrow('pas répondu');
    vi.advanceTimersByTime(2 * 60_000);
    await ignored;
    const alone = build({ onAction: () => false });
    await expect(alone.requestCapture(main(alone), 'x')).rejects.toThrow('Aucune fenêtre');
  });

  it('tour interrompu : la demande disparaît de l’écran et n’en bloque pas une autre', async () => {
    const lumy = build();
    const id = main(lumy);
    const asked = expect(lumy.requestCapture(id, 'x')).rejects.toThrow('interrompue');
    managers
      .at(-1)!
      .emitSyntheticEvent(id, { type: 'turn.completed', reason: 'interrupted', durationMs: 1 });
    await asked;
    expect(actions.at(-1)).toMatchObject({ type: 'capture.closed' });
  });

  it('une mission de fond ne peut pas demander à voir l’écran', () => {
    const lumy = build();
    main(lumy);
    expect(() => lumy.requestCapture('mission', 'x')).toThrow('mission de fond');
    expect(actions).toEqual([]);
  });
});
