import {
  ProtocolError,
  type Effort,
  type Engine,
  type KanbanCiCheck,
  type KanbanCiResult,
  type KanbanCiStatus,
  type KanbanColumn,
  type KanbanPriority,
  type KanbanQueueConfig,
  type KanbanTaskInfo,
  type KanbanTaskPatch,
  type KanbanTaskSource,
  type ProjectInfo,
  type Provider,
  type SessionInfo,
} from '@lumio/protocol';
import { execFile, spawn } from 'node:child_process';
import { killProcessTree, lowerPriority } from './process-utils';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { simpleGit } from 'simple-git';
import type { AgentAdapter } from './adapter';
import { suggestPrSummary } from './commit-message';
import { WorktreeGit } from './git-worktree';
import { silentLogger, type Logger } from './logger';
import type { ProjectService } from './project-service';
import type { PushEvent } from './push';
import type { SessionManager } from './session-manager';
import type { SettingsService } from './settings';
import type { ProjectRow, Repo } from './storage/repo';

const execFileAsync = promisify(execFile);

const VERIFY_TIMEOUT_MS = 5 * 60_000;
const VERIFY_OUTPUT_MAX_CHARS = 12_000;
const CI_LOG_MAX_CHARS = 12_000;
const CLI_TIMEOUT_MS = 120_000;

const PRIORITY_RANK: Record<KanbanPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export interface VerifyCommandResult {
  ok: boolean;
  exitCode: number | null;
  output: string;
  timedOut?: boolean;
}

export interface ExecToolResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface KanbanBoardChange {
  projectId: string;
  tasks: KanbanTaskInfo[];
  queue: KanbanQueueConfig;
}

export interface KanbanCreateInput {
  projectId: string;
  title: string;
  description?: string | undefined;
  column?: KanbanColumn | undefined;
  priority?: KanbanPriority | undefined;
  provider?: Provider | null | undefined;
  model?: string | null | undefined;
  effort?: Effort | null | undefined;
  maxRetries?: number | undefined;
  source?: KanbanTaskSource | undefined;
  externalRef?: string | null | undefined;
}

export interface KanbanServiceOptions {
  worktreesDir: string;
  engineFor: (provider: Provider) => Engine;
  adapterFor?: (engine: Engine) => AgentAdapter | undefined;
  settings: SettingsService;
  projects: ProjectService;
  notify?: (event: PushEvent) => void;
  logger?: Logger;
  now?: () => number;
  /** Exécuteur de commande de vérification injectable (tests). */
  runVerify?: (
    command: string,
    cwd: string,
    signal: AbortSignal,
  ) => Promise<VerifyCommandResult>;
  /** Exécuteur CLI (`git`, `gh`) injectable (tests). */
  execTool?: (file: string, args: string[], cwd: string) => Promise<ExecToolResult>;
}

function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Borne une sortie longue en conservant le début et surtout la fin (où figurent les erreurs). */
export function boundOutput(text: string, maxChars = VERIFY_OUTPUT_MAX_CHARS): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  const head = Math.floor(maxChars * 0.25);
  const tail = maxChars - head - 48;
  return `${clean.slice(0, head)}\n… [sortie tronquée : ${clean.length - head - tail} caractères omis] …\n${clean.slice(-tail)}`;
}

function defaultRunVerify(
  command: string,
  cwd: string,
  signal: AbortSignal,
): Promise<VerifyCommandResult> {
  return new Promise((resolve) => {
    const chunks: string[] = [];
    let totalLen = 0;
    const MAX_BUFFER = 512 * 1024;
    let timedOut = false;
    let settled = false;

    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CI: '1', FORCE_COLOR: '0' },
    });
    lowerPriority(child.pid, 15);

    const append = (buf: Buffer) => {
      const str = buf.toString('utf8');
      totalLen += str.length;
      if (totalLen <= MAX_BUFFER) {
        chunks.push(str);
      } else {
        // Garde la fenêtre la plus récente pour ne pas dépasser la mémoire.
        const joined = chunks.join('') + str;
        chunks.length = 0;
        chunks.push(joined.slice(-MAX_BUFFER));
      }
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    const killChild = () => {
      killProcessTree(child, 'SIGTERM', 2_000);
    };

    const onAbort = () => killChild();
    signal.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, VERIFY_TIMEOUT_MS);
    timer.unref?.();

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      const raw = chunks.join('');
      const prefix = timedOut ? `[Délai dépassé : ${VERIFY_TIMEOUT_MS / 1000} s]\n` : '';
      resolve({
        ok: !timedOut && !signal.aborted && exitCode === 0,
        exitCode,
        output: boundOutput(`${prefix}${raw}`),
        timedOut,
      });
    };

    child.on('error', (err) => {
      chunks.push(`\n${err.message}`);
      finish(1);
    });
    child.on('close', (code) => finish(code));
  });
}

async function defaultExecTool(
  file: string,
  args: string[],
  cwd: string,
): Promise<ExecToolResult> {
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      cwd,
      timeout: CLI_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    });
    return { exitCode: 0, stdout: String(stdout), stderr: String(stderr) };
  } catch (e: unknown) {
    const err = e as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    if (err.code === 'ENOENT') {
      throw new ProtocolError(
        'not_implemented',
        `Commande introuvable : « ${file} ». Installe-la puis réessaie.`,
      );
    }
    return {
      exitCode: typeof err.code === 'number' ? err.code : 1,
      stdout: typeof err.stdout === 'string' ? err.stdout : '',
      stderr: typeof err.stderr === 'string' ? err.stderr : (err.message ?? String(e)),
    };
  }
}

function summarizeCi(checks: KanbanCiCheck[]): { status: KanbanCiStatus; summary: string } {
  if (checks.length === 0) {
    return { status: 'none', summary: 'Aucun check CI détecté' };
  }
  const classify = (c: KanbanCiCheck): 'pass' | 'fail' | 'pending' => {
    const b = c.bucket?.toLowerCase();
    if (b === 'fail' || b === 'cancel') return 'fail';
    if (b === 'pending') return 'pending';
    if (b === 'pass' || b === 'skipping') return 'pass';
    const st = c.state.toUpperCase();
    if (/FAIL|ERROR|CANCEL|TIMED_OUT|ACTION_REQUIRED/.test(st)) return 'fail';
    if (/PEND|QUEUED|IN_PROGRESS|WAIT|REQUESTED/.test(st)) return 'pending';
    return 'pass';
  };
  let failed = 0;
  let pending = 0;
  let passed = 0;
  for (const c of checks) {
    const k = classify(c);
    if (k === 'fail') failed++;
    else if (k === 'pending') pending++;
    else passed++;
  }
  if (failed > 0) {
    return {
      status: 'failed',
      summary: `${failed} check${failed > 1 ? 's' : ''} en échec sur ${checks.length}`,
    };
  }
  if (pending > 0) {
    return {
      status: 'pending',
      summary: `${pending} check${pending > 1 ? 's' : ''} en cours (${passed}/${checks.length} OK)`,
    };
  }
  return {
    status: 'passed',
    summary: `${passed}/${checks.length} check${checks.length > 1 ? 's' : ''} OK`,
  };
}

/**
 * Orchestrateur Kanban & File autonome (« Overnight Queue ») par projet :
 * - CRUD et ordre des cartes,
 * - exécution isolée dans un worktree Git (`lumio/task-<shortId>`, mode `auto`),
 * - file concurrente bornée (`1..4`) triée par priorité puis position,
 * - boucle de vérification automatique avec auto-fix jusqu'à `max_retries`,
 * - fusion sur la branche cible, création de PR (`fastCommitModel` + `gh pr create`),
 * - lecture et réparation automatique de la CI (`gh pr checks` / `gh run view --log-failed`).
 */
export class KanbanService {
  private readonly listeners = new Set<(change: KanbanBoardChange) => void>();
  private readonly logger: Logger;
  private disposed = false;
  private readonly now: () => number;
  private readonly runVerify: (
    command: string,
    cwd: string,
    signal: AbortSignal,
  ) => Promise<VerifyCommandResult>;
  private readonly execTool: (file: string, args: string[], cwd: string) => Promise<ExecToolResult>;

  /** Tâches en cours de démarrage (empêche les doubles lancements concurrents dans la file). */
  private readonly startingTasks = new Set<string>();
  /** Tâches en cours de vérification (empêche la ré-entrance). */
  private readonly verifyingTasks = new Set<string>();
  /** Contrôleurs d'annulation des commandes de vérification actives. */
  private readonly verifyAborts = new Map<string, AbortController>();
  /** Dépilage en cours par projet. */
  private readonly pumpingProjects = new Set<string>();

  constructor(
    private readonly repo: Repo,
    private readonly manager: SessionManager,
    private readonly options: KanbanServiceOptions,
  ) {
    this.logger = options.logger ?? silentLogger;
    this.now = options.now ?? Date.now;
    this.runVerify = options.runVerify ?? defaultRunVerify;
    this.execTool = options.execTool ?? defaultExecTool;
  }

  subscribe(listener: (change: KanbanBoardChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(projectId: string): void {
    const project = this.repo.getProject(projectId);
    if (!project) return;
    const payload: KanbanBoardChange = {
      projectId,
      tasks: this.repo.listKanbanTasks(projectId),
      queue: this.queueConfigOf(project),
    };
    for (const l of this.listeners) {
      try {
        l(payload);
      } catch (e) {
        this.logger.warn('listener kanban', { error: errMessage(e) });
      }
    }
  }

  private requireProject(projectId: string): ProjectRow {
    const p = this.repo.getProject(projectId);
    if (!p) throw new ProtocolError('unknown_project', `Projet inconnu : ${projectId}`);
    return p;
  }

  private requireTask(taskId: string): KanbanTaskInfo {
    const t = this.repo.getKanbanTask(taskId);
    if (!t) throw new ProtocolError('unknown_kanban_task', `Tâche Kanban inconnue : ${taskId}`);
    return t;
  }

  private queueConfigOf(project: ProjectRow): KanbanQueueConfig {
    return {
      projectId: project.id,
      verifyCommand: project.verifyCommand ?? null,
      maxConcurrentTasks: Math.min(4, Math.max(1, project.maxConcurrentTasks ?? 2)),
      queueActive: Boolean(project.queueActive),
      webhookConfigured: Boolean(project.kanbanWebhookDigest),
    };
  }

  // ---------- Lecture & CRUD ----------

  list(projectId: string): { tasks: KanbanTaskInfo[]; queue: KanbanQueueConfig } {
    const project = this.requireProject(projectId);
    return {
      tasks: this.repo.listKanbanTasks(projectId),
      queue: this.queueConfigOf(project),
    };
  }

  getTask(taskId: string): KanbanTaskInfo {
    return this.requireTask(taskId);
  }

  create(input: KanbanCreateInput): KanbanTaskInfo {
    const project = this.requireProject(input.projectId);
    const column = input.column ?? 'todo';
    const existing = this.repo
      .listKanbanTasks(project.id)
      .filter((t) => t.column === column);
    const position = existing.length ? Math.max(...existing.map((t) => t.position)) + 1 : 0;
    const now = this.now();
    const task: KanbanTaskInfo = {
      id: randomUUID(),
      projectId: project.id,
      title: input.title.trim(),
      description: input.description ?? '',
      column,
      priority: input.priority ?? 'medium',
      position,
      provider: input.provider ?? null,
      model: input.model ?? null,
      effort: input.effort ?? null,
      sessionId: null,
      worktreeBranch: null,
      prUrl: null,
      verifyStatus: 'none',
      verifyOutput: null,
      retryCount: 0,
      maxRetries: input.maxRetries ?? 2,
      source: input.source ?? 'manual',
      externalRef: input.externalRef ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.repo.insertKanbanTask(task);
    this.emit(project.id);
    if (column === 'todo' && project.queueActive) {
      void this.pumpQueue(project.id);
    }
    return task;
  }

  update(taskId: string, patch: KanbanTaskPatch): KanbanTaskInfo {
    const cur = this.requireTask(taskId);
    const set: Partial<Omit<KanbanTaskInfo, 'id' | 'projectId'>> = {};
    if (patch.title !== undefined) set.title = patch.title.trim();
    if (patch.description !== undefined) set.description = patch.description;
    if (patch.priority !== undefined) set.priority = patch.priority;
    if (patch.provider !== undefined) set.provider = patch.provider;
    if (patch.model !== undefined) set.model = patch.model;
    if (patch.effort !== undefined) set.effort = patch.effort;
    if (patch.maxRetries !== undefined) set.maxRetries = patch.maxRetries;
    if (patch.prUrl !== undefined) set.prUrl = patch.prUrl;
    if (patch.externalRef !== undefined) set.externalRef = patch.externalRef;
    if (Object.keys(set).length) {
      this.repo.updateKanbanTask(taskId, { ...set, updatedAt: this.now() });
    }
    const updated = this.requireTask(taskId);
    this.emit(cur.projectId);
    return updated;
  }

  move(taskId: string, targetColumn: KanbanColumn, targetPosition?: number): KanbanTaskInfo {
    const task = this.requireTask(taskId);
    const all = this.repo.listKanbanTasks(task.projectId);
    const now = this.now();

    const sourceList = all.filter((t) => t.column === task.column && t.id !== task.id);
    const targetList =
      targetColumn === task.column
        ? sourceList
        : all.filter((t) => t.column === targetColumn && t.id !== task.id);

    const idx =
      targetPosition === undefined
        ? targetList.length
        : Math.max(0, Math.min(targetPosition, targetList.length));

    const nextTarget = [...targetList.slice(0, idx), task, ...targetList.slice(idx)];

    if (targetColumn !== task.column) {
      sourceList.forEach((t, pos) => {
        if (t.position !== pos) {
          this.repo.updateKanbanTask(t.id, { position: pos, updatedAt: now });
        }
      });
    }
    nextTarget.forEach((t, pos) => {
      if (t.id === task.id) {
        this.repo.updateKanbanTask(t.id, { column: targetColumn, position: pos, updatedAt: now });
      } else if (t.position !== pos) {
        this.repo.updateKanbanTask(t.id, { position: pos, updatedAt: now });
      }
    });

    const updated = this.requireTask(taskId);
    this.emit(task.projectId);
    return updated;
  }

  async remove(taskId: string): Promise<void> {
    const task = this.requireTask(taskId);
    const abort = this.verifyAborts.get(taskId);
    if (abort) {
      abort.abort();
      this.verifyAborts.delete(taskId);
    }
    if (task.sessionId && this.manager.isRunning(task.sessionId)) {
      await this.manager.close(task.sessionId).catch(() => undefined);
    }
    this.repo.deleteKanbanTask(taskId);
    this.emit(task.projectId);
  }

  // ---------- Configuration file autonome & Webhook ----------

  setQueue(
    projectId: string,
    patch: {
      queueActive?: boolean | undefined;
      verifyCommand?: string | null | undefined;
      maxConcurrentTasks?: number | undefined;
      rotateWebhookSecret?: boolean | undefined;
    },
  ): { queue: KanbanQueueConfig; project: ProjectInfo; webhookSecret?: string } {
    const existing = this.requireProject(projectId);
    const set: Partial<Omit<ProjectRow, 'id'>> = {};
    if (patch.queueActive !== undefined) set.queueActive = patch.queueActive;
    if (patch.verifyCommand !== undefined) {
      const trimmed = patch.verifyCommand?.trim() ?? '';
      set.verifyCommand = trimmed || null;
    }
    if (patch.maxConcurrentTasks !== undefined) {
      set.maxConcurrentTasks = Math.min(4, Math.max(1, Math.round(patch.maxConcurrentTasks)));
    }
    let webhookSecret: string | undefined;
    if (patch.rotateWebhookSecret) {
      webhookSecret = randomBytes(24).toString('base64url');
      set.kanbanWebhookDigest = sha256Hex(webhookSecret);
    }
    if (Object.keys(set).length) {
      this.repo.updateProject(projectId, set);
    }
    const updatedRow = this.requireProject(projectId);
    const queue = this.queueConfigOf(updatedRow);
    const project = this.options.projects.toInfo(updatedRow);
    // Diffuse la mise à jour du projet et du tableau Kanban.
    this.options.projects.refreshAll();
    this.emit(projectId);

    const becameActive = !existing.queueActive && updatedRow.queueActive;
    const capacityIncreased =
      updatedRow.queueActive &&
      updatedRow.maxConcurrentTasks > (existing.maxConcurrentTasks ?? 2);
    if (becameActive || capacityIncreased || updatedRow.queueActive) {
      void this.pumpQueue(projectId);
    }
    return {
      queue,
      project,
      ...(webhookSecret ? { webhookSecret } : {}),
    };
  }

  /** Vérifie le secret webhook en temps constant (même modèle que `workflows.ts`). */
  verifyWebhookSecret(projectId: string, secret: string): 'unknown' | 'invalid' | 'ok' {
    const project = this.repo.getProject(projectId);
    if (!project || !project.kanbanWebhookDigest) return 'unknown';
    if (!secret) return 'invalid';
    const expected = Buffer.from(project.kanbanWebhookDigest, 'hex');
    const actual = createHash('sha256').update(secret).digest();
    if (expected.length !== actual.length) return 'invalid';
    return timingSafeEqual(expected, actual) ? 'ok' : 'invalid';
  }

  /** Crée une carte depuis une issue GitHub (dédupliquée par `#numéro`). */
  ingestGitHubIssue(
    projectId: string,
    issue: {
      number: number;
      title: string;
      body?: string | null;
      url?: string | null;
      labels?: string[];
    },
  ): { created: boolean; task: KanbanTaskInfo } {
    this.requireProject(projectId);
    const externalRef = `#${issue.number}`;
    const existing = this.repo.getKanbanTaskByExternalRef(projectId, externalRef);
    if (existing) {
      return { created: false, task: existing };
    }
    const lowerLabels = (issue.labels ?? []).map((l) => l.toLowerCase());
    const priority: KanbanPriority = lowerLabels.some((l) =>
      /(high|urgent|critical|p0|p1|blocker)/.test(l),
    )
      ? 'high'
      : lowerLabels.some((l) => /(low|minor|p3|nice-to-have)/.test(l))
        ? 'low'
        : 'medium';
    const descParts = [
      issue.body?.trim() || '',
      issue.url ? `Source GitHub : ${issue.url}` : '',
    ].filter(Boolean);
    const task = this.create({
      projectId,
      title: issue.title.trim() || `Issue ${externalRef}`,
      description: descParts.join('\n\n'),
      column: 'todo',
      priority,
      source: 'github_issue',
      externalRef,
    });
    return { created: true, task };
  }

  // ---------- Exécution isolée & File autonome ----------

  async startTask(taskId: string): Promise<{ task: KanbanTaskInfo; session: SessionInfo }> {
    const task = this.requireTask(taskId);
    if (this.startingTasks.has(taskId)) {
      throw new ProtocolError('session_busy', 'Cette tâche est déjà en cours de démarrage.');
    }
    const project = this.requireProject(task.projectId);
    if (!existsSync(project.path)) {
      throw new ProtocolError('invalid_path', `Dossier introuvable : ${project.path}`);
    }

    if (task.sessionId) {
      const existingSession = this.repo.getSession(task.sessionId);
      if (
        existingSession &&
        (existingSession.status === 'working' || existingSession.status === 'waiting')
      ) {
        throw new ProtocolError('session_busy', 'Un agent travaille déjà sur cette tâche.');
      }
    }

    this.startingTasks.add(taskId);
    try {
      const globalSettings = this.options.settings.get();
      const provider: Provider = task.provider ?? globalSettings.defaultCodeProvider ?? 'claude';
      const engine = this.options.engineFor(provider);
      const model =
        task.model ??
        (provider === globalSettings.defaultCodeProvider
          ? (globalSettings.defaultCodeModel ?? undefined)
          : undefined);
      const effort: Effort | undefined =
        task.effort ?? globalSettings.defaultCodeEffort ?? undefined;

      let session: SessionInfo | undefined;
      let worktreeBranch = task.worktreeBranch;

      // Si une session worktree active existe déjà pour cette carte (ex. reprise après arrêt), on la réutilise.
      if (task.sessionId) {
        const prev = this.repo.getSession(task.sessionId);
        if (prev && prev.worktreePath && !prev.worktreeMergedAt && existsSync(prev.worktreePath)) {
          session = prev;
          worktreeBranch = prev.worktreeBranch ?? worktreeBranch;
        }
      }

      if (!session) {
        const wtGit = new WorktreeGit(project.path);
        const shortId = task.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || randomUUID().slice(0, 8);
        let branchName = `lumio/task-${shortId}`;
        let wtPath = join(this.options.worktreesDir, project.id, `task-${shortId}`);

        let worktree: { worktreePath: string; branch: string; baseBranch: string };
        try {
          worktree = await wtGit.createWorktree(wtPath, branchName);
        } catch (firstErr) {
          // Si la branche existe déjà (ex. relance après suppression), on tente avec un suffixe court.
          const msg = errMessage(firstErr);
          if (/already exists/i.test(msg)) {
            const suffix = randomUUID().slice(0, 4);
            branchName = `lumio/task-${shortId}-${suffix}`;
            wtPath = join(this.options.worktreesDir, project.id, `task-${shortId}-${suffix}`);
            worktree = await wtGit.createWorktree(wtPath, branchName);
          } else {
            throw firstErr;
          }
        }
        worktreeBranch = worktree.branch;
        session = this.manager.create({
          kind: 'code',
          provider,
          engine,
          projectId: project.id,
          title: task.title.slice(0, 80),
          model,
          effort,
          worktree,
          permissionMode: 'auto',
        });
      }

      this.repo.updateKanbanTask(taskId, {
        column: 'in_progress',
        sessionId: session.id,
        worktreeBranch: worktreeBranch ?? null,
        verifyStatus: 'none',
        verifyOutput: null,
        retryCount: 0,
        updatedAt: this.now(),
      });
      this.emit(project.id);

      const prompt = task.description.trim()
        ? `${task.title}\n\n${task.description.trim()}`
        : task.title;
      await Promise.all([
        this.manager.prepareMcp(session.id),
        this.manager.prepareMemory(session.id, prompt),
      ]);
      this.manager.send(session.id, prompt);

      const updatedTask = this.requireTask(taskId);
      const updatedSession = this.repo.getSession(session.id) ?? session;
      return { task: updatedTask, session: updatedSession };
    } finally {
      this.startingTasks.delete(taskId);
    }
  }

  async stopTask(taskId: string): Promise<KanbanTaskInfo> {
    const task = this.requireTask(taskId);
    const abort = this.verifyAborts.get(taskId);
    if (abort) {
      abort.abort();
      this.verifyAborts.delete(taskId);
    }
    // Repasse la carte en `todo` AVANT d'interrompre la session pour que `onTurnCompleted` ignore l'arrêt.
    this.repo.updateKanbanTask(taskId, {
      column: 'todo',
      verifyStatus: 'none',
      updatedAt: this.now(),
    });
    if (task.sessionId && this.manager.isRunning(task.sessionId)) {
      try {
        await this.manager.interrupt(task.sessionId);
      } catch {
        await this.manager.close(task.sessionId).catch(() => undefined);
      }
    }
    const updated = this.requireTask(taskId);
    this.emit(task.projectId);
    return updated;
  }

  /** Dépile automatiquement les tâches `todo` jusqu'à `maxConcurrentTasks` quand `queueActive` est vrai. */
  async pumpQueue(projectId: string): Promise<number> {
    if (this.disposed || this.pumpingProjects.has(projectId)) return 0;
    this.pumpingProjects.add(projectId);
    let started = 0;
    try {
      for (;;) {
        if (this.disposed) break;
        const project = this.repo.getProject(projectId);
        if (!project || !project.queueActive) break;
        const limit = Math.min(4, Math.max(1, project.maxConcurrentTasks ?? 2));
        const tasks = this.repo.listKanbanTasks(projectId);
        const activeCount = tasks.filter((t) => t.column === 'in_progress').length;
        if (activeCount >= limit) break;

        const next = tasks
          .filter((t) => t.column === 'todo' && !this.startingTasks.has(t.id))
          .sort(
            (a, b) =>
              PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
              a.position - b.position ||
              a.createdAt - b.createdAt,
          )[0];
        if (!next) break;

        try {
          await this.startTask(next.id);
          started++;
        } catch (e) {
          if (this.disposed) break;
          this.logger.warn('file kanban : impossible de démarrer la tâche', {
            taskId: next.id,
            error: errMessage(e),
          });
          // Évite une boucle infinie sur une tâche impossible à démarrer : on note l'erreur et on passe en revue.
          this.repo.updateKanbanTask(next.id, {
            column: 'review',
            verifyStatus: 'failed',
            verifyOutput: `Impossible de démarrer la tâche : ${errMessage(e)}`,
            updatedAt: this.now(),
          });
          this.emit(projectId);
        }
      }
    } finally {
      this.pumpingProjects.delete(projectId);
    }
    return started;
  }

  // ---------- Boucle de vérification automatique ----------

  /**
   * Appelé par `server.ts` sur `onTurnCompleted`.
   * Renvoie `true` si la session appartient à une carte Kanban (le cycle de vie est pris en charge ici).
   */
  handleTurnCompleted(session: SessionInfo, reason: string): boolean {
    const task = this.repo.getKanbanTaskBySession(session.id);
    if (!task) return false;
    if (task.column !== 'in_progress') return true;
    if (reason === 'interrupted') return true;
    if (this.verifyingTasks.has(task.id)) return true;

    this.verifyingTasks.add(task.id);
    void this.verifyAndAdvance(task.id, session, reason)
      .catch((e) => {
        this.logger.warn('vérification kanban en erreur', {
          taskId: task.id,
          error: errMessage(e),
        });
      })
      .finally(() => {
        this.verifyingTasks.delete(task.id);
      });
    return true;
  }

  private async verifyAndAdvance(
    taskId: string,
    session: SessionInfo,
    reason: string,
  ): Promise<void> {
    const task = this.repo.getKanbanTask(taskId);
    if (!task || task.column !== 'in_progress') return;
    const project = this.repo.getProject(task.projectId);
    if (!project) return;

    const verifyCommand = project.verifyCommand?.trim() || null;

    if (reason === 'error') {
      this.moveToReview(
        task,
        'failed',
        'Le tour de l’agent s’est terminé en erreur.',
        'Agent en erreur — à vérifier',
      );
      await this.pumpQueue(task.projectId);
      return;
    }

    if (!verifyCommand) {
      this.moveToReview(task, 'none', null, 'Agent terminé — prêt à relire');
      await this.pumpQueue(task.projectId);
      return;
    }

    // Exécution de la commande de vérification dans le worktree.
    this.repo.updateKanbanTask(taskId, {
      verifyStatus: 'running',
      verifyOutput: null,
      updatedAt: this.now(),
    });
    this.emit(task.projectId);

    const ac = new AbortController();
    this.verifyAborts.set(taskId, ac);
    let result: VerifyCommandResult;
    try {
      const cwd = existsSync(session.cwd) ? session.cwd : project.path;
      result = await this.runVerify(verifyCommand, cwd, ac.signal);
    } finally {
      this.verifyAborts.delete(taskId);
    }

    // Revérifie que la tâche n'a pas été interrompue ou supprimée pendant la commande.
    const latest = this.repo.getKanbanTask(taskId);
    if (!latest || latest.column !== 'in_progress' || ac.signal.aborted) return;

    if (result.ok) {
      this.moveToReview(
        latest,
        'passed',
        result.output || 'Vérification réussie.',
        'Vérification réussie ✓',
      );
      await this.pumpQueue(latest.projectId);
      return;
    }

    // Échec : retry auto-fix si retryCount < maxRetries.
    if (latest.retryCount < latest.maxRetries) {
      const nextRetry = latest.retryCount + 1;
      this.repo.updateKanbanTask(taskId, {
        verifyStatus: 'failed',
        verifyOutput: result.output || `Code de sortie : ${result.exitCode ?? 'inconnu'}`,
        retryCount: nextRetry,
        updatedAt: this.now(),
      });
      this.emit(latest.projectId);

      const fixPrompt = [
        `La commande de vérification \`${verifyCommand}\` a échoué (tentative ${nextRetry}/${latest.maxRetries}).`,
        'Corrige les erreurs ci-dessous puis vérifie que tout passe :',
        '',
        '```',
        result.output || `Échec (code ${result.exitCode ?? 'inconnu'})`,
        '```',
      ].join('\n');

      try {
        await Promise.all([
          this.manager.prepareMcp(session.id),
          this.manager.prepareMemory(session.id, fixPrompt),
        ]);
        this.manager.send(session.id, fixPrompt);
        return;
      } catch (e) {
        this.logger.warn('renvoi auto-fix impossible', {
          taskId,
          error: errMessage(e),
        });
        const refreshed = this.repo.getKanbanTask(taskId);
        if (refreshed) {
          this.moveToReview(
            refreshed,
            'failed',
            `${refreshed.verifyOutput ?? ''}\n\nRenvoi auto-fix impossible : ${errMessage(e)}`.trim(),
            'Vérification en échec (renvoi impossible)',
          );
          await this.pumpQueue(refreshed.projectId);
        }
        return;
      }
    }

    // Nombre max de tentatives atteint : passage en revue + push + tâche suivante.
    this.moveToReview(
      latest,
      'failed',
      result.output || `Échec (code ${result.exitCode ?? 'inconnu'})`,
      `Vérification en échec (${latest.retryCount}/${latest.maxRetries})`,
    );
    await this.pumpQueue(latest.projectId);
  }

  private moveToReview(
    task: KanbanTaskInfo,
    verifyStatus: KanbanTaskInfo['verifyStatus'],
    verifyOutput: string | null,
    pushBody: string,
  ): void {
    const existingReview = this.repo
      .listKanbanTasks(task.projectId)
      .filter((t) => t.column === 'review' && t.id !== task.id);
    const position = existingReview.length
      ? Math.max(...existingReview.map((t) => t.position)) + 1
      : 0;
    this.repo.updateKanbanTask(task.id, {
      column: 'review',
      position,
      verifyStatus,
      verifyOutput,
      updatedAt: this.now(),
    });
    this.emit(task.projectId);
    this.options.notify?.({
      type: 'run_finished',
      title: `Prêt à relire : ${task.title}`,
      body: pushBody,
      url: '#/code',
      dedupKey: `kanban_review:${task.id}`,
    });
  }

  // ---------- Fusion, PR GitHub & CI ----------

  async mergeTask(
    taskId: string,
    targetBranch?: string,
  ): Promise<{ task: KanbanTaskInfo; targetBranch: string; commits: number }> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    const session = task.sessionId ? this.repo.getSession(task.sessionId) : undefined;
    const branch = session?.worktreeBranch ?? task.worktreeBranch;
    const worktreePath = session?.worktreePath;
    if (!session || !branch || !worktreePath) {
      throw new ProtocolError(
        'git_error',
        'Cette tâche ne possède pas de worktree Git actif à fusionner.',
      );
    }
    if (session.status === 'working' || session.status === 'waiting') {
      throw new ProtocolError(
        'session_busy',
        'Interromps l’agent avant de fusionner sa branche.',
      );
    }

    const wtGit = new WorktreeGit(project.path);
    const target = targetBranch ?? session.worktreeBaseBranch ?? (await wtGit.defaultBaseBranch());
    const res = await wtGit.mergeWorktreeBranches(
      [
        {
          sessionId: session.id,
          sessionTitle: task.title,
          branch,
          worktreePath,
        },
      ],
      target,
      true,
    );

    if (res.conflicts.length > 0) {
      throw new ProtocolError(
        'git_error',
        `Conflit lors de la fusion de ${branch} : ${res.conflicts[0]!.message}`,
      );
    }

    this.manager.markWorktreeMerged(session.id, project.path, target);
    const commits = res.merged[0]?.commits ?? 0;

    const existingDone = this.repo
      .listKanbanTasks(task.projectId)
      .filter((t) => t.column === 'done' && t.id !== task.id);
    const position = existingDone.length
      ? Math.max(...existingDone.map((t) => t.position)) + 1
      : 0;
    this.repo.updateKanbanTask(taskId, {
      column: 'done',
      position,
      updatedAt: this.now(),
    });
    const updated = this.requireTask(taskId);
    this.emit(task.projectId);
    return { task: updated, targetBranch: target, commits };
  }

  /** Commite automatiquement les modifications non commitées du worktree avant de pousser une PR. */
  private async ensureWorktreeCommitted(worktreePath: string, title: string): Promise<void> {
    if (!existsSync(worktreePath)) return;
    const wtGit = simpleGit({ baseDir: worktreePath }).env({
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      LC_ALL: 'C',
      GIT_AUTHOR_NAME: process.env['GIT_AUTHOR_NAME'] || 'Lumio',
      GIT_AUTHOR_EMAIL: process.env['GIT_AUTHOR_EMAIL'] || 'lumio@local',
      GIT_COMMITTER_NAME: process.env['GIT_COMMITTER_NAME'] || 'Lumio',
      GIT_COMMITTER_EMAIL: process.env['GIT_COMMITTER_EMAIL'] || 'lumio@local',
    });
    const st = await wtGit.raw(['status', '--porcelain=v1', '-z']).catch(() => '');
    if (st.split('\0').filter(Boolean).length > 0) {
      await wtGit.raw(['add', '-A']);
      const safeTitle = title.replace(/[\0\r\n"]+/g, ' ').trim() || 'tâche Kanban';
      await wtGit.raw(['commit', '-m', `feat(lumio): ${safeTitle}`]);
    }
  }

  async createPr(
    taskId: string,
    opts?: { draft?: boolean | undefined; baseBranch?: string | undefined },
  ): Promise<{ task: KanbanTaskInfo; prUrl: string; title: string }> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    const session = task.sessionId ? this.repo.getSession(task.sessionId) : undefined;
    const branch = session?.worktreeBranch ?? task.worktreeBranch;
    if (!branch) {
      throw new ProtocolError('git_error', 'Aucune branche de worktree associée à cette tâche.');
    }
    const worktreePath =
      session?.worktreePath && existsSync(session.worktreePath)
        ? session.worktreePath
        : project.path;

    await this.ensureWorktreeCommitted(worktreePath, task.title);

    const wtGit = new WorktreeGit(project.path);
    const baseBranch =
      opts?.baseBranch ?? session?.worktreeBaseBranch ?? (await wtGit.defaultBaseBranch());

    // Diff entre la branche de base et la branche de la tâche pour générer titre + description.
    let diffText = '';
    try {
      const diffRes = await this.execTool('git', ['diff', `${baseBranch}...${branch}`], worktreePath);
      diffText = diffRes.stdout;
    } catch {
      /* diff optionnel */
    }

    let prTitle = task.title.slice(0, 120);
    let prBody =
      task.description.trim() || `Modifications automatiques pour la tâche : ${task.title}`;
    if (task.externalRef && /^#\d+$/.test(task.externalRef)) {
      prBody = `${prBody}\n\nCloses ${task.externalRef}`.trim();
    }

    const engine = session?.engine ?? this.options.engineFor(task.provider ?? 'claude');
    const adapter = this.options.adapterFor?.(engine);
    if (adapter && diffText.trim()) {
      try {
        const generated = await suggestPrSummary(
          adapter,
          worktreePath,
          diffText,
          task.title,
          task.description,
        );
        prTitle = generated.title;
        prBody =
          task.externalRef && /^#\d+$/.test(task.externalRef) && !generated.body.includes(task.externalRef)
            ? `${generated.body}\n\nCloses ${task.externalRef}`
            : generated.body;
      } catch (e) {
        this.logger.warn('génération titre/description PR ignorée (repli titre tâche)', {
          error: errMessage(e),
        });
      }
    }

    // Push de la branche vers origin.
    const pushRes = await this.execTool('git', ['push', '-u', 'origin', branch], worktreePath);
    if (pushRes.exitCode !== 0) {
      throw new ProtocolError(
        'git_error',
        `Échec du git push : ${(pushRes.stderr || pushRes.stdout).trim()}`,
      );
    }

    // Création de la PR via GitHub CLI (`gh pr create`).
    const ghArgs = [
      'pr',
      'create',
      '--head',
      branch,
      '--base',
      baseBranch,
      '--title',
      prTitle,
      '--body',
      prBody,
      ...(opts?.draft ? ['--draft'] : []),
    ];
    const ghRes = await this.execTool('gh', ghArgs, worktreePath);
    if (ghRes.exitCode !== 0) {
      throw new ProtocolError(
        'git_error',
        `Échec de gh pr create : ${(ghRes.stderr || ghRes.stdout).trim()}`,
      );
    }

    const urlMatch = /https?:\/\/\S+/.exec(ghRes.stdout) ?? /https?:\/\/\S+/.exec(ghRes.stderr);
    const prUrl = urlMatch?.[0] ?? ghRes.stdout.trim();
    if (!prUrl) {
      throw new ProtocolError('git_error', 'gh pr create n’a renvoyé aucune URL de Pull Request.');
    }

    this.repo.updateKanbanTask(taskId, {
      prUrl,
      updatedAt: this.now(),
    });
    const updated = this.requireTask(taskId);
    this.emit(task.projectId);
    return { task: updated, prUrl, title: prTitle };
  }

  async checkCi(taskId: string): Promise<KanbanCiResult> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    const target = task.prUrl ?? task.worktreeBranch;
    if (!target) {
      throw new ProtocolError(
        'invalid_message',
        'Crée d’abord une Pull Request (ou une branche) pour vérifier la CI.',
      );
    }
    const session = task.sessionId ? this.repo.getSession(task.sessionId) : undefined;
    const cwd =
      session?.worktreePath && existsSync(session.worktreePath)
        ? session.worktreePath
        : project.path;

    const res = await this.execTool(
      'gh',
      ['pr', 'checks', target, '--json', 'name,state,bucket,link'],
      cwd,
    );
    const raw = res.stdout.trim();
    let checks: KanbanCiCheck[] = [];
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw) as Array<{
          name?: string;
          state?: string;
          bucket?: string;
          link?: string;
        }>;
        checks = parsed.map((c) => {
          const bucket =
            c.bucket === 'pass' ||
            c.bucket === 'fail' ||
            c.bucket === 'pending' ||
            c.bucket === 'skipping' ||
            c.bucket === 'cancel'
              ? c.bucket
              : undefined;
          return {
            name: String(c.name ?? 'check'),
            state: String(c.state ?? ''),
            ...(bucket ? { bucket } : {}),
            ...(typeof c.link === 'string' && c.link ? { link: c.link } : {}),
          };
        });
      } catch (e) {
        throw new ProtocolError('git_error', `Impossible de lire les checks CI : ${errMessage(e)}`);
      }
    } else if (res.exitCode !== 0) {
      const msg = (res.stderr || res.stdout).trim();
      if (/no checks reported/i.test(msg)) {
        checks = [];
      } else {
        throw new ProtocolError('git_error', `Échec de gh pr checks : ${msg}`);
      }
    }

    const { status, summary } = summarizeCi(checks);
    return {
      taskId: task.id,
      prUrl: task.prUrl ?? target,
      status,
      summary,
      checks,
    };
  }

  async fixCi(taskId: string): Promise<{ task: KanbanTaskInfo; ci: KanbanCiResult }> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    if (!task.sessionId || !this.repo.getSession(task.sessionId)) {
      throw new ProtocolError(
        'unknown_session',
        'Aucune session active liée à cette carte pour corriger la CI.',
      );
    }
    const session = this.repo.getSession(task.sessionId)!;
    if (session.status === 'working' || session.status === 'waiting') {
      throw new ProtocolError('session_busy', 'Un tour est déjà en cours sur cette session.');
    }

    const ci = await this.checkCi(taskId);
    if (ci.status !== 'failed') {
      throw new ProtocolError(
        'invalid_message',
        `La CI n’est pas en échec (${ci.summary}).`,
      );
    }

    const cwd =
      session.worktreePath && existsSync(session.worktreePath)
        ? session.worktreePath
        : project.path;

    // Extrait les identifiants de runs GitHub Actions en échec depuis les liens ou via `gh run list`.
    const runIds = new Set<string>();
    for (const c of ci.checks) {
      const failed =
        c.bucket === 'fail' ||
        c.bucket === 'cancel' ||
        /FAIL|ERROR|CANCEL/i.test(c.state);
      if (!failed || !c.link) continue;
      const m = /\/actions\/runs\/(\d+)/.exec(c.link);
      if (m?.[1]) runIds.add(m[1]);
    }
    if (runIds.size === 0 && task.worktreeBranch) {
      const listRes = await this.execTool(
        'gh',
        [
          'run',
          'list',
          '--branch',
          task.worktreeBranch,
          '--status',
          'failure',
          '--json',
          'databaseId',
          '--limit',
          '3',
        ],
        cwd,
      );
      if (listRes.stdout.trim().startsWith('[')) {
        try {
          const runs = JSON.parse(listRes.stdout) as Array<{ databaseId?: number }>;
          for (const r of runs) {
            if (r.databaseId) runIds.add(String(r.databaseId));
          }
        } catch {
          /* ignore */
        }
      }
    }

    const logs: string[] = [];
    for (const runId of [...runIds].slice(0, 3)) {
      const viewRes = await this.execTool('gh', ['run', 'view', runId, '--log-failed'], cwd);
      const out = (viewRes.stdout || viewRes.stderr).trim();
      if (out) logs.push(`=== Run #${runId} ===\n${out}`);
    }

    const failedList = ci.checks
      .filter(
        (c) =>
          c.bucket === 'fail' ||
          c.bucket === 'cancel' ||
          /FAIL|ERROR|CANCEL/i.test(c.state),
      )
      .map((c) => `- ${c.name} (${c.state})${c.link ? ` : ${c.link}` : ''}`)
      .join('\n');

    const prompt = [
      `La CI GitHub est en échec sur la PR (${ci.prUrl}).`,
      failedList ? `\nChecks en échec :\n${failedList}` : '',
      logs.length
        ? `\nLogs des jobs en échec :\n\`\`\`\n${boundOutput(logs.join('\n\n'), CI_LOG_MAX_CHARS)}\n\`\`\``
        : '\n(Aucun log détaillé récupéré via `gh run view --log-failed`.)',
      '\nAnalyse les erreurs, corrige le code, vérifie localement puis pousse les corrections sur la branche.',
    ]
      .filter(Boolean)
      .join('\n');

    this.repo.updateKanbanTask(taskId, {
      column: 'in_progress',
      verifyStatus: 'none',
      verifyOutput: null,
      retryCount: 0,
      updatedAt: this.now(),
    });
    this.emit(task.projectId);

    await Promise.all([
      this.manager.prepareMcp(session.id),
      this.manager.prepareMemory(session.id, prompt),
    ]);
    this.manager.send(session.id, prompt);

    return { task: this.requireTask(taskId), ci };
  }

  dispose(): void {
    this.disposed = true;
    for (const ac of this.verifyAborts.values()) ac.abort();
    this.verifyAborts.clear();
  }
}
