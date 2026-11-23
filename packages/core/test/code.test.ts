import { CLAUDE_CAPABILITIES } from '../src/adapter';
import type { AgentEvent } from '@lumio/protocol';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AdapterStartOptions, AgentAdapter } from '../src/adapter';
import { FakeAdapter } from '../src/adapters/fake';
import { ProjectService, type ProjectChange } from '../src/project-service';
import { SessionManager } from '../src/session-manager';
import { SettingsService } from '../src/settings';
import { openStorage, type Storage } from '../src/storage/db';
import { Repo } from '../src/storage/repo';
import { fixture, record, waitFor } from './helpers';

let storage: Storage;
let repo: Repo;
let root: string;
const managers: SessionManager[] = [];

beforeEach(() => {
  storage = openStorage(':memory:');
  repo = new Repo(storage.db);
  root = mkdtempSync(path.join(tmpdir(), 'lumio-code-'));
});
afterEach(async () => {
  await Promise.all(managers.splice(0).map((m) => m.shutdown()));
  storage.close();
  rmSync(root, { recursive: true, force: true });
});

const routes = () => ({
  tool: fixture('fake-code-tool.jsonl'),
  perm: fixture('fake-code-perm.jsonl'),
  bash: fixture('fake-code-bash.jsonl'),
  plan: fixture('fake-code-plan.jsonl'),
  todo: fixture('fake-code-todo.jsonl'),
  edit: fixture('fake-code-edit.jsonl'),
});

function setup(adapter?: AgentAdapter) {
  const a = adapter ?? new FakeAdapter({ fixture: fixture('fake-chat.jsonl'), routes: routes() });
  const settings = new SettingsService(repo);
  const manager = new SessionManager(repo, { fake: a }, undefined, {
    claude: (id) => settings.effective(id ? repo.getProject(id) : undefined),
  });
  managers.push(manager);
  return { manager, projects: new ProjectService(repo, manager, settings) };
}

const mkProject = (name = 'proj') => {
  const p = path.join(root, name);
  mkdirSync(p, { recursive: true });
  return p;
};
const params = { kind: 'code', engine: 'fake', permissionMode: 'default' } as const;
const turns = (ev: AgentEvent[]) => ev.filter((e) => e.type === 'turn.completed').length;
const lastPermission = (ev: AgentEvent[]) =>
  ev
    .filter(
      (e): e is Extract<AgentEvent, { type: 'permission.request' }> =>
        e.type === 'permission.request',
    )
    .at(-1);

describe('projets', () => {
  it('ajoute un projet validé, avec branche git, de façon idempotente', () => {
    const { projects } = setup();
    const dir = mkProject();
    mkdirSync(path.join(dir, '.git'));
    writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    const changes: ProjectChange[] = [];
    projects.subscribe((c) => changes.push(c));

    const p = projects.add(dir);
    expect(p).toMatchObject({
      name: 'proj',
      path: dir,
      isGit: true,
      branch: 'main',
      available: true,
      useClaudeSettings: false,
    });
    expect(projects.add(dir).id).toBe(p.id); // déjà ajouté
    expect(projects.add(`${dir}${path.sep}`).id).toBe(p.id); // slash final
    expect(projects.list()).toHaveLength(1);
    expect(changes).toHaveLength(1);
  });

  it('refuse les chemins invalides avec une erreur typée', () => {
    const { projects } = setup();
    expect(() => projects.add('relatif')).toThrowError(
      expect.objectContaining({ code: 'invalid_path' }),
    );
    expect(() => projects.add(path.join(root, 'absent'))).toThrowError(
      expect.objectContaining({ code: 'invalid_path' }),
    );
    expect(() => projects.add('/')).toThrowError(expect.objectContaining({ code: 'invalid_path' }));
  });

  it('réglage « utiliser mes réglages Claude Code » : désactivé par défaut, transmis à l’adaptateur', () => {
    const started: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const { manager, projects } = setup({
      engine: 'fake',
      capabilities: CLAUDE_CAPABILITIES,
      start: (o, s) => (started.push(o), inner.start(o, s)),
    });
    const p = projects.add(mkProject());
    const s1 = manager.create({ ...params, projectId: p.id });
    manager.start(s1.id);
    expect(started[0]).toMatchObject({
      useClaudeSettings: false,
      restrictTools: false,
      cwd: p.path,
    });

    expect(projects.update(p.id, { useClaudeSettings: true }).useClaudeSettings).toBe(true);
    const s2 = manager.create({ ...params, projectId: p.id });
    manager.start(s2.id);
    expect(started[1]).toMatchObject({ useClaudeSettings: true });
  });

  it('supprime le projet et ses sessions, jamais les fichiers', async () => {
    const { manager, projects } = setup();
    const dir = mkProject();
    writeFileSync(path.join(dir, 'keep.txt'), 'x');
    const p = projects.add(dir);
    manager.create({ ...params, projectId: p.id });
    manager.create({ ...params, projectId: p.id });
    await projects.remove(p.id);
    expect(projects.list()).toEqual([]);
    expect(manager.list()).toEqual([]);
    expect(existsSync(path.join(dir, 'keep.txt'))).toBe(true);
  });
});

describe('sessions de code', () => {
  it('le cwd est le dossier du projet, jamais fourni par le client ; projet inconnu ou disparu refusé', () => {
    const { manager, projects } = setup();
    const dir = mkProject('a');
    const p = projects.add(dir);
    const s = manager.create({ ...params, projectId: p.id, cwd: '/etc' });
    expect(s.cwd).toBe(p.path);
    expect(s.projectId).toBe(p.id);

    expect(() => manager.create({ ...params, projectId: 'inconnu' })).toThrowError(
      expect.objectContaining({ code: 'unknown_project' }),
    );
    rmSync(dir, { recursive: true });
    expect(() => manager.create({ ...params, projectId: p.id })).toThrowError(
      expect.objectContaining({ code: 'invalid_path' }),
    );
  });

  it('archive / désarchive ; refuse d’archiver une session en cours', async () => {
    const { manager, projects } = setup();
    const rec = (() => record(manager))();
    const p = projects.add(mkProject());
    const s = manager.create({ ...params, projectId: p.id });
    manager.send(s.id, '[perm] modifie hello.txt');
    await waitFor(() => lastPermission(rec.of(s.id)), 3000);
    expect(() => manager.archive(s.id)).toThrowError(
      expect.objectContaining({ code: 'session_busy' }),
    );
    manager.respondPermission(s.id, lastPermission(rec.of(s.id))!.requestId, 'allow');
    await waitFor(() => turns(rec.of(s.id)) === 1, 3000);

    manager.archive(s.id);
    expect(manager.get(s.id).session.archivedAt).toBeGreaterThan(0);
    await waitFor(() => !manager.isRunning(s.id), 2000);
    manager.unarchive(s.id);
    expect(manager.get(s.id).session.archivedAt).toBeNull();
  });
});

describe('permissions et modes', () => {
  async function run(prompt: string, mode: 'default' | 'acceptEdits' | 'plan' = 'default') {
    const ctx = setup();
    const rec = record(ctx.manager);
    const p = ctx.projects.add(mkProject());
    const s = ctx.manager.create({ ...params, projectId: p.id, permissionMode: mode });
    ctx.manager.send(s.id, prompt);
    return { ...ctx, rec, s };
  }

  it('autoriser une fois puis refuser : le résultat de l’outil reflète la décision', async () => {
    const { manager, rec, s } = await run('[perm] modifie hello.txt');
    const req = await waitFor(() => lastPermission(rec.of(s.id)), 3000);
    expect(req).toMatchObject({ tool: 'Write', input: { file_path: '/work/hello.txt' } });
    manager.respondPermission(s.id, req.requestId, 'allow');
    await waitFor(() => turns(rec.of(s.id)) === 1, 3000);
    expect(rec.of(s.id).find((e) => e.type === 'tool.result')).toMatchObject({ isError: false });

    manager.send(s.id, '[perm] encore');
    await waitFor(
      () => rec.of(s.id).filter((e) => e.type === 'permission.request').length === 2,
      3000,
    );
    manager.respondPermission(s.id, lastPermission(rec.of(s.id))!.requestId, 'deny');
    await waitFor(() => turns(rec.of(s.id)) === 2, 3000);
    expect(
      rec
        .of(s.id)
        .filter((e) => e.type === 'tool.result')
        .at(-1),
    ).toMatchObject({ isError: true });
  });

  it('« toujours autoriser » ne vaut que pour cet outil et cette session', async () => {
    const { manager, projects, rec, s } = await run('[perm] a');
    const first = await waitFor(() => lastPermission(rec.of(s.id)), 3000);
    manager.respondPermission(s.id, first.requestId, 'allowAlways');
    await waitFor(() => turns(rec.of(s.id)) === 1, 3000);

    // même session, même outil : plus de demande
    manager.send(s.id, '[perm] b');
    await waitFor(() => turns(rec.of(s.id)) === 2, 3000);
    expect(rec.of(s.id).filter((e) => e.type === 'permission.request')).toHaveLength(1);

    // même session, AUTRE outil (Bash) : demandé quand même
    manager.send(s.id, '[bash] lance les tests');
    await waitFor(
      () => rec.of(s.id).filter((e) => e.type === 'permission.request').length === 2,
      3000,
    );
    const bash = lastPermission(rec.of(s.id))!;
    expect(bash.tool).toBe('Bash');
    manager.respondPermission(s.id, bash.requestId, 'deny');
    await waitFor(() => turns(rec.of(s.id)) === 3, 3000);

    // AUTRE session, même outil : demandé quand même
    const p2 = projects.list()[0]!;
    const other = manager.create({ ...params, projectId: p2.id });
    manager.send(other.id, '[perm] c');
    await waitFor(() => lastPermission(rec.of(other.id)), 3000);
    expect(lastPermission(rec.of(other.id))!.tool).toBe('Write');
  });

  it('aucune permission automatique en mode default ; acceptEdits n’accorde que les éditions', async () => {
    const d = await run('[perm] x', 'default');
    await waitFor(() => lastPermission(d.rec.of(d.s.id)), 3000);
    expect(d.rec.of(d.s.id).some((e) => e.type === 'permission.response')).toBe(false); // personne n'a répondu

    const a = await run('[perm] x', 'acceptEdits');
    await waitFor(() => turns(a.rec.of(a.s.id)) === 1, 3000);
    expect(a.rec.of(a.s.id).some((e) => e.type === 'permission.request')).toBe(false);
    a.manager.send(a.s.id, '[bash] tests');
    const bash = await waitFor(() => lastPermission(a.rec.of(a.s.id)), 3000);
    expect(bash.tool).toBe('Bash'); // Bash reste soumis à validation même en acceptEdits
  });

  it('mode plan : les éditions sont bloquées et ExitPlanMode présente le plan complet', async () => {
    const { manager, rec, s } = await run('[plan] fais un plan', 'plan');
    const req = await waitFor(() => lastPermission(rec.of(s.id)), 3000);
    expect(req.tool).toBe('ExitPlanMode');
    expect((req.input as { plan: string }).plan).toContain('Ajouter la fonction `salut`');
    expect(manager.get(s.id).session.permissionMode).toBe('plan');

    manager.respondPermission(s.id, req.requestId, 'allow'); // plan approuvé
    await waitFor(() => turns(rec.of(s.id)) === 1, 3000);
    expect(manager.get(s.id).session.permissionMode).toBe('default'); // on sort du mode plan
    expect(
      rec
        .of(s.id)
        .filter((e) => e.type === 'message.completed')
        .at(-1),
    ).toMatchObject({ text: expect.stringContaining('commence') });
  });

  it('plan refusé : le mode plan est conservé et rien n’est exécuté', async () => {
    const { manager, rec, s } = await run('[plan] fais un plan', 'plan');
    const req = await waitFor(() => lastPermission(rec.of(s.id)), 3000);
    manager.respondPermission(s.id, req.requestId, 'deny');
    await waitFor(() => turns(rec.of(s.id)) === 1, 3000);
    expect(manager.get(s.id).session.permissionMode).toBe('plan');
    expect(
      rec
        .of(s.id)
        .filter((e) => e.type === 'message.completed')
        .at(-1),
    ).toMatchObject({ text: expect.stringContaining('ne fais rien') });
  });

  it('changement de mode en cours de session, y compris vers plan', async () => {
    const { manager, rec, s } = await run('[tool] regarde');
    await waitFor(() => turns(rec.of(s.id)) === 1, 3000);
    await manager.setMode(s.id, 'plan');
    expect(manager.get(s.id).session.permissionMode).toBe('plan');
    await manager.setMode(s.id, 'acceptEdits');
    expect(manager.get(s.id).session.permissionMode).toBe('acceptEdits');
  });
});

describe('pièces jointes et parallélisme', () => {
  it('ajoute les @ manquants au message et refuse une pièce jointe hors projet AVANT de démarrer', async () => {
    const started: AdapterStartOptions[] = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const { manager, projects } = setup({
      engine: 'fake',
      capabilities: CLAUDE_CAPABILITIES,
      start: (o, s) => (started.push(o), inner.start(o, s)),
    });
    const rec = record(manager);
    const dir = mkProject();
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(path.join(dir, 'src', 'a.ts'), 'x');
    const s = manager.create({ ...params, projectId: projects.add(dir).id });

    expect(() => manager.send(s.id, 'lis @../secret', [])).toThrowError(
      expect.objectContaining({ code: 'invalid_attachment' }),
    );
    expect(() => manager.send(s.id, 'lis', ['../x'])).toThrowError(
      expect.objectContaining({ code: 'invalid_attachment' }),
    );
    expect(started).toHaveLength(0); // rien n'a été démarré

    manager.send(s.id, 'explique', ['src/a.ts']);
    await waitFor(() => rec.of(s.id).find((e) => e.type === 'message.user'), 3000);
    expect(rec.of(s.id).find((e) => e.type === 'message.user')).toMatchObject({
      text: 'explique @src/a.ts',
    });
  });

  it('plusieurs sessions actives en parallèle, dans le même projet et dans des projets différents', async () => {
    const { manager, projects } = setup(
      new FakeAdapter({ fixture: fixture('fake-long.jsonl'), delayMs: 5 }),
    );
    const rec = record(manager);
    const p1 = projects.add(mkProject('p1'));
    const p2 = projects.add(mkProject('p2'));
    const sessions = [
      manager.create({ ...params, projectId: p1.id }),
      manager.create({ ...params, projectId: p1.id }),
      manager.create({ ...params, projectId: p2.id }),
    ];
    for (const s of sessions) manager.send(s.id, 'go');
    await waitFor(
      () => sessions.every((s) => manager.get(s.id).session.status === 'working'),
      2000,
    );
    expect(sessions.every((s) => manager.isRunning(s.id))).toBe(true);
    await waitFor(() => sessions.every((s) => turns(rec.of(s.id)) === 1), 8000);
    expect(new Set(sessions.map((s) => manager.get(s.id).session.cwd)).size).toBe(2);
    for (const s of sessions) expect(manager.get(s.id).session.status).toBe('idle');
  });
});
