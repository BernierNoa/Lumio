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
import {
  OVERLOADED_RETRY_MS,
  QUOTA_RESET_MARGIN_MS,
  QUOTA_UNKNOWN_RETRY_MS,
  quotaFailureOf,
  turnUnfinished,
  type QuotaFailure,
} from './quota-relay';
import { killProcessTree, lowerPriority } from './process-utils';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { simpleGit } from 'simple-git';
import type { AgentAdapter } from './adapter';
import { suggestPrSummary } from './commit-message';
import { ProjectGit } from './git';
import { WorktreeGit } from './git-worktree';
import { reviewChanges, type ReviewResult } from './kanban-review';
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
/** Relectures par lancement : au-delà, les remarques restantes sont pour l'utilisateur (pas de boucle entre IA). */
const MAX_REVIEWS = 2;
/** Essais sans heure de remise à zéro connue avant de rendre la main (message mal compris, compte bloqué…). */
const MAX_UNKNOWN_QUOTA_PAUSES = 8;
/** Au-delà, `setTimeout` déborde et se déclenche aussitôt. */
const MAX_TIMER_MS = 24 * 3600_000;

const PROVIDER_LABEL: Record<Provider, string> = {
  claude: 'Claude',
  codex: 'ChatGPT',
  agy: 'Gemini',
  ollama: 'Ollama',
  opencode: 'OpenCode',
  deepseek: 'DeepSeek',
};
export const providerLabel = (p: Provider): string => PROVIDER_LABEL[p];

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

/** Fournisseur, modèle et effort choisis par Lumy pour un lancement. */
export interface KanbanTarget {
  provider: Provider;
  model: string | null;
  effort: Effort | null;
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
  /** Fournisseur utilisable pour un relais (activé, installé, connecté). Absent : aucun relais. */
  relayAvailable?: (provider: Provider) => boolean;
  /** Veto supplémentaire sur un relais automatique (réserve de quota tenue par Lumy). */
  relayAllowed?: (provider: Provider) => boolean;
  /** Lumy supervise : elle seule lance les tâches, la file par projet est ignorée. */
  supervised?: () => boolean;
  /** Relecteur choisi par Lumy pour une tâche que ni test ni relecteur du projet ne contrôle. */
  pickReviewer?: (task: KanbanTaskInfo) => { provider: Provider; model: string | null } | null;
  /** Modèle à utiliser chez le fournisseur qui prend le relais. */
  relayModel?: (provider: Provider) => string | undefined;
  /** Dernière remise à zéro annoncée pour un fournisseur à sa limite (hors du tour échoué). */
  quotaResetAt?: (provider: Provider) => number | null;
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
  /** Tour terminé pendant que le précédent est encore traité : repris juste après, sinon la carte resterait bloquée. */
  private readonly pendingTurns = new Map<string, { sessionId: string; reason: string }>();
  /** Contrôleurs d'annulation des commandes de vérification actives. */
  private readonly verifyAborts = new Map<string, AbortController>();
  /** Dépilage en cours par projet. */
  private readonly pumpingProjects = new Set<string>();
  /** Fournisseur + modèle à leur limite → heure du prochain essai. */
  private readonly blocked = new Map<string, number>();
  /** Pauses consécutives sans heure de remise à zéro connue, par tâche. */
  private readonly unknownPauses = new Map<string, number>();
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;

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
      reviewProvider: project.reviewProvider ?? null,
      reviewModel: project.reviewModel ?? null,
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
      resumeAt: null,
      relayProvider: null,
      reviewStatus: 'none',
      reviewOutput: null,
      reviewCount: 0,
      complexity: null,
      brief: null,
      lumyNote: null,
      held: false,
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
    if (patch.provider !== undefined) {
      set.provider = patch.provider;
      // Nouveau choix explicite : il l'emporte sur le relais en place.
      if (patch.provider !== cur.provider) set.relayProvider = null;
    }
    if (patch.model !== undefined) set.model = patch.model;
    if (patch.effort !== undefined) set.effort = patch.effort;
    if (patch.maxRetries !== undefined) set.maxRetries = patch.maxRetries;
    if (patch.prUrl !== undefined) set.prUrl = patch.prUrl;
    if (patch.externalRef !== undefined) set.externalRef = patch.externalRef;
    const requestChanged =
      (set.title !== undefined && set.title !== cur.title) ||
      (set.description !== undefined && set.description !== cur.description);
    if (requestChanged && !cur.sessionId && (cur.column === 'idea' || cur.column === 'todo')) {
      // La demande a changé : l'ancien cadrage ne vaut plus, et c'est la réponse à une éventuelle question de Lumy.
      set.complexity = null;
      set.brief = null;
      if (cur.lumyNote !== null) set.held = false;
      set.lumyNote = null;
    }
    if (patch.held !== undefined) {
      set.held = patch.held;
      if (!patch.held) set.lumyNote = null;
    }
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
        this.repo.updateKanbanTask(t.id, {
          column: targetColumn,
          position: pos,
          ...(targetColumn === task.column
            ? {}
            : {
                resumeAt: null,
                lumyNote: null,
                // Carte ramenée en arrière à la main : Lumy ne doit pas la relancer aussitôt.
                held:
                  targetColumn === 'idea' || (targetColumn === 'todo' && task.column !== 'idea'),
              }),
          updatedAt: now,
        });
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
      reviewProvider?: Provider | null | undefined;
      reviewModel?: string | null | undefined;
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
    if (patch.reviewProvider !== undefined) {
      set.reviewProvider = patch.reviewProvider;
      // Le modèle appartient à son fournisseur : il ne survit pas à un changement.
      if (patch.reviewProvider !== existing.reviewProvider) set.reviewModel = null;
    }
    if (patch.reviewModel !== undefined) set.reviewModel = patch.reviewModel;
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

  /**
   * `auto` (file autonome) : passe par le relais si le fournisseur est à sa limite. Un lancement manuel essaie
   * toujours le fournisseur demandé.
   */
  async startTask(
    taskId: string,
    opts: {
      auto?: boolean;
      target?: KanbanTarget;
      instructions?: string;
      fullAutonomy?: boolean;
    } = {},
  ): Promise<{ task: KanbanTaskInfo; session: SessionInfo }> {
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
      const wanted: { provider: Provider; model: string | null } =
        opts.target ?? this.targetOf(task);
      const relay =
        opts.auto && this.blockedUntil(wanted.provider, wanted.model) !== null
          ? this.pickRelay(wanted.provider)
          : null;
      const provider: Provider = relay ?? wanted.provider;
      const engine = this.options.engineFor(provider);
      const model = relay ? this.options.relayModel?.(relay) : (wanted.model ?? undefined);
      const effort: Effort | undefined = relay
        ? undefined
        : (task.effort ?? (opts.target ? opts.target.effort : globalSettings.defaultCodeEffort) ?? undefined);

      let session: SessionInfo | undefined;
      let worktreeBranch = task.worktreeBranch;

      // Si une session worktree active existe déjà pour cette carte (ex. reprise après arrêt), on la réutilise.
      const prev = this.reusableSession(task);
      if (prev) {
        // Travail déjà commencé, à poursuivre chez un autre fournisseur (relais, ou choix modifié sur la carte).
        if (prev.provider !== provider && this.repo.getLastEventSeq(prev.id) > 0) {
          const relayed = await this.relaySession(
            task,
            prev,
            provider,
            relay ? undefined : (opts.target?.model ?? task.model ?? undefined),
            relay ?? (opts.target && task.provider !== provider ? provider : null),
          );
          if (!relayed)
            throw new ProtocolError('session_busy', 'La tâche a changé pendant le relais.');
          return { task: this.requireTask(taskId), session: relayed };
        }
        if (prev.provider === provider) {
          session = prev;
          worktreeBranch = prev.worktreeBranch ?? worktreeBranch;
        }
      }
      const resuming = task.resumeAt !== null && session !== undefined;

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
        reviewStatus: 'none',
        reviewOutput: null,
        reviewCount: 0,
        resumeAt: null,
        held: false,
        lumyNote: null,
        relayProvider: session.id === prev?.id ? task.relayProvider : relay,
        updatedAt: this.now(),
      });
      this.emit(project.id);

      const guidance = [
        opts.fullAutonomy
          ? 'Droits accordés par l’utilisateur : tu as champ libre, comme si tu agissais à sa place. Tranche toutes les décisions techniques et produit sans attendre de validation, exécute les commandes et modifications nécessaires et mène la tâche jusqu’au bout proprement.'
          : '',
        opts.instructions?.trim()
          ? `Consignes de l’utilisateur pour cette supervision :\n${opts.instructions.trim().slice(0, 4_000)}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');
      const request = [
        task.title,
        task.description.trim(),
        task.brief
          ? `Cadrage proposé après lecture du projet (en cas de contradiction, la demande ci-dessus prime) :\n${task.brief}`
          : '',
        guidance,
      ]
        .filter(Boolean)
        .join('\n\n');
      const leftover =
        task.verifyStatus === 'failed'
          ? task.verifyOutput
          : task.reviewStatus === 'changes'
            ? task.reviewOutput
            : null;
      const prompt = resuming
        ? [
            leftover
              ? 'Ton travail sur cette tâche n’a pas encore passé les contrôles.'
              : 'Ton travail sur cette tâche a été interrompu.',
            ' Regarde l’état du dossier (`git status`, `git diff`), puis termine sans repartir de zéro.',
            leftover ? `\n\nCe qui reste à corriger :\n${leftover}` : '',
            `\n\nTâche :\n${request}`,
          ].join('')
        : request;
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
      resumeAt: null,
      held: true,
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
    if (this.disposed || this.options.supervised?.() || this.pumpingProjects.has(projectId)) return 0;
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
          .filter(
            (t) =>
              t.column === 'todo' &&
              !t.held &&
              !this.startingTasks.has(t.id) &&
              this.launchable(t),
          )
          .sort(
            (a, b) =>
              PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
              a.position - b.position ||
              a.createdAt - b.createdAt,
          )[0];
        if (!next) break;

        try {
          await this.startTask(next.id, { auto: true });
          started++;
        } catch (e) {
          if (this.disposed) break;
          this.logger.warn('file kanban : impossible de démarrer la tâche', {
            taskId: next.id,
            error: errMessage(e),
          });
          // Évite une boucle infinie sur une tâche impossible à démarrer : on note l'erreur et on passe en revue.
          this.startFailed(next, e);
        }
      }
    } finally {
      this.pumpingProjects.delete(projectId);
    }
    return started;
  }

  /** Lancement impossible : la carte passe « À relire » avec la raison, au lieu d'être retentée en boucle. */
  startFailed(task: KanbanTaskInfo, e: unknown): void {
    this.repo.updateKanbanTask(task.id, {
      column: 'review',
      verifyStatus: 'failed',
      verifyOutput: `Impossible de démarrer la tâche : ${errMessage(e)}`,
      updatedAt: this.now(),
    });
    this.emit(task.projectId);
  }

  // ---------- Supervision par Lumy ----------

  /** Tous les tableaux, dans l'ordre des projets. */
  boards(): Array<{ tasks: KanbanTaskInfo[]; queue: KanbanQueueConfig }> {
    return this.repo.listProjects().map((p) => this.list(p.id));
  }

  /** Écrit les champs tenus par Lumy ; ne diffuse rien si rien ne change. */
  annotate(
    taskId: string,
    set: Partial<Pick<KanbanTaskInfo, 'complexity' | 'brief' | 'lumyNote' | 'held' | 'column'>>,
  ): void {
    const cur = this.repo.getKanbanTask(taskId);
    if (!cur) return;
    const keys = Object.keys(set) as Array<keyof typeof set>;
    if (keys.every((k) => cur[k] === set[k])) return;
    const patch: Partial<Omit<KanbanTaskInfo, 'id' | 'projectId'>> = { ...set };
    if (set.column && set.column !== cur.column) {
      const last = this.repo
        .listKanbanTasks(cur.projectId)
        .filter((t) => t.column === set.column)
        .map((t) => t.position);
      patch.position = last.length ? Math.max(...last) + 1 : 0;
    }
    this.repo.updateKanbanTask(taskId, { ...patch, updatedAt: this.now() });
    this.emit(cur.projectId);
  }

  /** Rejoue vérification et relecture d'une carte « À relire », comme à la fin d'un tour. */
  recheck(taskId: string): void {
    const task = this.requireTask(taskId);
    const session = this.reusableSession(task);
    if (task.column !== 'review' || !session) return;
    this.repo.updateKanbanTask(taskId, {
      column: 'in_progress',
      lumyNote: null,
      updatedAt: this.now(),
    });
    this.emit(task.projectId);
    this.handleTurnCompleted(session, 'completed');
  }

  /** Remet en file une carte « À relire » dont les contrôles ont échoué ; l'agent reprend avec ce qui reste à corriger. */
  requeue(taskId: string): void {
    const task = this.requireTask(taskId);
    if (task.column !== 'review') return;
    this.pause(task, this.now(), task);
  }

  /** Session déjà commencée que la carte poursuivrait. */
  resumableSession(task: KanbanTaskInfo): SessionInfo | undefined {
    return this.reusableSession(task);
  }

  isStarting(taskId: string): boolean {
    return this.startingTasks.has(taskId);
  }

  /** Limite refusée par le fournisseur, quel que soit le modèle : elle touche souvent tout l'abonnement. */
  providerBlockedUntil(provider: Provider): number | null {
    const untils = [...this.blocked]
      .filter(([key, until]) => key.startsWith(`${provider}\0`) && until > this.now())
      .map(([, until]) => until);
    return untils.length ? Math.max(...untils) : null;
  }

  /**
   * Ce qui empêche une fusion sans l'utilisateur, ou `null`. `retry` : l'obstacle peut disparaître seul (dépôt
   * occupé) ; sinon la carte attend une décision.
   */
  async mergeObstacle(taskId: string): Promise<{ text: string; retry: boolean } | null> {
    const task = this.requireTask(taskId);
    const project = this.requireProject(task.projectId);
    const session = this.reusableSession(task);
    if (!session?.worktreePath)
      return { text: 'Pas de worktree à fusionner pour cette tâche.', retry: false };
    const git = new WorktreeGit(project.path);
    const target = session.worktreeBaseBranch || (await git.defaultBaseBranch());
    if (!(await new WorktreeGit(session.worktreePath).diffSince(target)).trim())
      return {
        text: 'L’agent n’a rien modifié : lis sa réponse avant de classer la tâche.',
        retry: false,
      };
    const st = await new ProjectGit(project.path).status();
    if (st.state !== 'repo') return { text: 'Le projet n’est pas un dépôt Git.', retry: false };
    if (st.operation || st.files.length > 0)
      return {
        text: `Prête à fusionner dans ${target} ; j’attends que le dossier du projet n’ait plus de modification en cours.`,
        retry: true,
      };
    if (st.branch !== target)
      return {
        text: `Prête à fusionner ; j’attends que le dossier du projet revienne sur ${target}.`,
        retry: true,
      };
    return null;
  }

  // ---------- Limites d'usage : relais & reprise ----------

  /** Session de la carte dont le worktree est encore là, donc à poursuivre plutôt qu'à recommencer. */
  private reusableSession(task: KanbanTaskInfo): SessionInfo | undefined {
    const s = task.sessionId ? this.repo.getSession(task.sessionId) : undefined;
    return s?.worktreePath && !s.worktreeMergedAt && existsSync(s.worktreePath) ? s : undefined;
  }

  /** Fournisseur et modèle que la carte utilisera à son prochain lancement (hors relais automatique). */
  private targetOf(task: KanbanTaskInfo): { provider: Provider; model: string | null } {
    const prev = this.reusableSession(task);
    if (prev && (task.relayProvider || !task.provider || task.provider === prev.provider))
      return { provider: prev.provider, model: prev.model };
    const s = this.options.settings.get();
    const provider = task.provider ?? s.defaultCodeProvider ?? 'claude';
    return {
      provider,
      model:
        task.model ?? (provider === s.defaultCodeProvider ? (s.defaultCodeModel ?? null) : null),
    };
  }

  private blockedUntil(provider: Provider, model: string | null): number | null {
    const until = this.blocked.get(`${provider}\0${model ?? ''}`);
    return until !== undefined && until > this.now() ? until : null;
  }

  private block(provider: Provider, model: string | null, until: number): void {
    this.blocked.set(`${provider}\0${model ?? ''}`, until);
    this.scheduleWake();
  }

  /** Premier fournisseur de la chaîne de relais qui n'est pas lui-même à sa limite. */
  private pickRelay(from: Provider): Provider | null {
    const available = this.options.relayAvailable;
    if (!available) return null;
    return (
      this.options.settings
        .get()
        .quotaRelayProviders.find(
          (p) =>
            p !== from &&
            available(p) &&
            (this.options.relayAllowed?.(p) ?? true) &&
            // Un seul modèle refusé suffit : la limite touche souvent tout l'abonnement.
            ![...this.blocked].some(
              ([key, until]) => key.startsWith(`${p}\0`) && until > this.now(),
            ),
        ) ?? null
    );
  }

  private launchable(task: KanbanTaskInfo): boolean {
    const t = this.targetOf(task);
    return this.blockedUntil(t.provider, t.model) === null || this.pickRelay(t.provider) !== null;
  }

  private scheduleWake(): void {
    if (this.wakeTimer) clearTimeout(this.wakeTimer);
    this.wakeTimer = null;
    if (this.disposed || this.blocked.size === 0) return;
    const delay = Math.min(...this.blocked.values()) - this.now();
    this.wakeTimer = setTimeout(() => void this.wake(), Math.min(MAX_TIMER_MS, Math.max(0, delay)));
    this.wakeTimer.unref?.();
  }

  /** Remise à zéro atteinte : les files actives repartent. */
  async wake(): Promise<void> {
    if (this.disposed) return;
    for (const [key, until] of this.blocked) if (until <= this.now()) this.blocked.delete(key);
    this.scheduleWake();
    await Promise.all(
      this.repo
        .listProjects()
        .filter((p) => p.queueActive)
        .map((p) => this.pumpQueue(p.id)),
    );
  }

  /**
   * Au démarrage du cœur : retrouve les limites en cours et remet en file les cartes coupées en plein travail, qui
   * sinon resteraient « En cours » sans agent en occupant une place.
   */
  async recover(): Promise<void> {
    const now = this.now();
    for (const project of this.repo.listProjects()) {
      for (const task of this.repo.listKanbanTasks(project.id)) {
        const session = task.sessionId ? this.repo.getSession(task.sessionId) : undefined;
        if (!session) continue;
        if (task.column === 'todo' && task.resumeAt !== null && task.resumeAt > now)
          this.block(session.provider, session.model, task.resumeAt);
        if (task.column !== 'in_progress' || this.manager.isRunning(session.id)) continue;
        if (turnUnfinished(this.repo.replay(session.id))) this.pause(task, now);
        else if (task.verifyStatus === 'running' || task.reviewStatus === 'running')
          this.handleTurnCompleted(session, 'completed');
      }
    }
    await this.wake();
  }

  /** Remet la carte en tête de « À faire » en gardant sa session et son worktree. */
  private pause(
    task: KanbanTaskInfo,
    resumeAt: number,
    verify: Pick<KanbanTaskInfo, 'verifyStatus' | 'verifyOutput'> = {
      verifyStatus: 'none',
      verifyOutput: null,
    },
  ): void {
    const todo = this.repo
      .listKanbanTasks(task.projectId)
      .filter((t) => t.column === 'todo' && t.id !== task.id);
    this.repo.updateKanbanTask(task.id, {
      column: 'todo',
      position: todo.length ? Math.min(...todo.map((t) => t.position)) - 1 : 0,
      verifyStatus: verify.verifyStatus,
      verifyOutput: verify.verifyOutput,
      resumeAt,
      updatedAt: this.now(),
    });
    this.emit(task.projectId);
  }

  /** Limite d'usage atteinte pendant une tâche : relais vers un autre abonnement, sinon attente. */
  private async handleQuota(
    task: KanbanTaskInfo,
    session: SessionInfo,
    failure: QuotaFailure,
  ): Promise<void> {
    const now = this.now();
    const reset =
      failure.resetsAt ??
      (failure.transient ? null : (this.options.quotaResetAt?.(session.provider) ?? null));
    const until = reset
      ? reset + QUOTA_RESET_MARGIN_MS
      : now + (failure.transient ? OVERLOADED_RETRY_MS : QUOTA_UNKNOWN_RETRY_MS);
    this.block(session.provider, session.model, until);

    const relay = failure.transient ? null : this.pickRelay(session.provider);
    if (relay) {
      this.startingTasks.add(task.id);
      try {
        await this.relaySession(task, session, relay, undefined, relay);
        return; // `null` : carte arrêtée ou déplacée entre-temps : décision de l'utilisateur
      } catch (e) {
        this.logger.warn('relais kanban impossible', { taskId: task.id, error: errMessage(e) });
      } finally {
        this.startingTasks.delete(task.id);
      }
    }

    const latest = this.repo.getKanbanTask(task.id);
    if (!latest || latest.column !== 'in_progress') return;
    const label = PROVIDER_LABEL[session.provider];
    if (!reset) {
      const pauses = (this.unknownPauses.get(task.id) ?? 0) + 1;
      this.unknownPauses.set(task.id, pauses);
      if (pauses > MAX_UNKNOWN_QUOTA_PAUSES) {
        this.unknownPauses.delete(task.id);
        this.moveToReview(
          latest,
          'failed',
          `${label} refuse toujours la tâche pour limite d’usage après ${MAX_UNKNOWN_QUOTA_PAUSES} essais.`,
          'Limite d’usage persistante — à vérifier',
        );
        return;
      }
    }
    this.pause(latest, until);
    const at = new Date(until).toLocaleString('fr-FR', {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    this.options.notify?.({
      type: 'run_finished',
      title: `Limite ${label} atteinte`,
      body: `« ${latest.title} » est en pause ; reprise possible ${at}.`,
      url: '#/kanban',
      dedupKey: `kanban_quota:${session.provider}`,
    });
  }

  /**
   * Poursuit la tâche chez `provider`, dans le même worktree. Renvoie `null` si la carte a été arrêtée ou déplacée
   * pendant le résumé : rien n'est alors lancé.
   */
  private async relaySession(
    task: KanbanTaskInfo,
    from: SessionInfo,
    provider: Provider,
    model: string | undefined,
    relayProvider: Provider | null,
  ): Promise<SessionInfo | null> {
    const engine = this.options.engineFor(provider);
    const unchanged = (sessionId: string, column: KanbanColumn) => {
      const t = this.repo.getKanbanTask(task.id);
      return !this.disposed && t?.column === column && t.sessionId === sessionId;
    };
    const summary = await this.manager.relaySummary(from.id, engine);
    await this.manager.close(from.id);
    if (!unchanged(from.id, task.column)) return null;
    const next = this.manager.createRelay(
      from.id,
      {
        provider,
        engine,
        model: model ?? this.options.relayModel?.(provider),
        label: PROVIDER_LABEL[provider],
      },
      summary,
    );
    this.repo.updateKanbanTask(task.id, {
      column: 'in_progress',
      sessionId: next.session.id,
      relayProvider,
      resumeAt: null,
      verifyStatus: 'none',
      verifyOutput: null,
      updatedAt: this.now(),
    });
    this.emit(task.projectId);
    await Promise.all([
      this.manager.prepareMcp(next.session.id),
      this.manager.prepareMemory(next.session.id, next.prompt),
    ]);
    if (!unchanged(next.session.id, 'in_progress')) return null;
    this.manager.send(next.session.id, next.prompt, [], next.mediaIds);
    return this.repo.getSession(next.session.id) ?? next.session;
  }

  /** Relais demandé depuis la session d'une carte. `null` si la session n'appartient à aucune carte. */
  async relayFromSession(sessionId: string, provider: Provider): Promise<SessionInfo | null> {
    const task = this.repo.getKanbanTaskBySession(sessionId);
    const session = this.repo.getSession(sessionId);
    if (!task || !session) return null;
    if (this.startingTasks.has(task.id))
      throw new ProtocolError('session_busy', 'Cette tâche est déjà en cours de démarrage.');
    this.startingTasks.add(task.id);
    try {
      const next = await this.relaySession(task, session, provider, undefined, provider);
      if (!next) throw new ProtocolError('session_busy', 'La tâche a changé pendant le relais.');
      return next;
    } finally {
      this.startingTasks.delete(task.id);
    }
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
    if (this.verifyingTasks.has(task.id)) {
      this.pendingTurns.set(task.id, { sessionId: session.id, reason });
      return true;
    }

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
        const pending = this.pendingTurns.get(task.id);
        this.pendingTurns.delete(task.id);
        const next = pending && !this.disposed ? this.repo.getSession(pending.sessionId) : undefined;
        if (next && next.status !== 'working' && next.status !== 'waiting')
          this.handleTurnCompleted(next, pending!.reason);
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
      const quota = quotaFailureOf(this.repo.replay(session.id), this.now());
      if (quota) {
        await this.handleQuota(task, session, quota);
        await this.pumpQueue(task.projectId);
        return;
      }
      this.moveToReview(
        task,
        'failed',
        'Le tour de l’agent s’est terminé en erreur.',
        'Agent en erreur — à vérifier',
      );
      await this.pumpQueue(task.projectId);
      return;
    }

    this.unknownPauses.delete(taskId);

    if (!verifyCommand) {
      await this.reviewAndAdvance(task, session, 'none', null, 'Agent terminé — prêt à relire');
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
      await this.reviewAndAdvance(
        latest,
        session,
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

  /**
   * Relecture par un autre modèle avant de rendre la main. Remarques bloquantes : renvoyées à l'agent, puis nouvelle
   * vérification et nouvelle relecture. Une relecture impossible ne bloque jamais la carte, mais se voit.
   */
  private async reviewAndAdvance(
    task: KanbanTaskInfo,
    session: SessionInfo,
    verifyStatus: KanbanTaskInfo['verifyStatus'],
    verifyOutput: string | null,
    pushBody: string,
  ): Promise<void> {
    const project = this.repo.getProject(task.projectId);
    // Sans test réussi ni relecteur de projet, Lumy peut en désigner un (une PR est contrôlée par sa CI).
    const uncontrolled = !project?.reviewProvider && verifyStatus !== 'passed' && !task.prUrl;
    const picked = uncontrolled ? this.options.pickReviewer?.(task) : null;
    const reviewer = project?.reviewProvider ?? picked?.provider;
    if (!project || !reviewer || !session.worktreePath) {
      // L'agent a repris depuis le dernier avis : il ne vaut plus.
      if (uncontrolled && task.reviewStatus !== 'none')
        this.repo.updateKanbanTask(task.id, { reviewStatus: 'none' });
      return this.moveToReview(task, verifyStatus, verifyOutput, pushBody);
    }

    this.repo.updateKanbanTask(task.id, {
      verifyStatus,
      verifyOutput,
      reviewStatus: 'running',
      updatedAt: this.now(),
    });
    this.emit(task.projectId);
    const ac = new AbortController();
    this.verifyAborts.set(task.id, ac);
    let result: ReviewResult | null = null;
    let failure = '';
    try {
      const git = new WorktreeGit(session.worktreePath);
      const diff = await git.diffSince(
        session.worktreeBaseBranch || (await new WorktreeGit(project.path).defaultBaseBranch()),
      );
      if (!diff.trim()) failure = 'Aucune modification à relire.';
      else {
        if (this.options.relayAvailable?.(reviewer) === false)
          throw new Error(`${PROVIDER_LABEL[reviewer]} n’est pas disponible.`);
        const adapter = this.options.adapterFor?.(this.options.engineFor(reviewer));
        if (!adapter) throw new Error('Moteur de relecture indisponible.');
        const lumyInstructions = this.options.supervised?.()
          ? this.options.settings.get().lumyKanban.instructions.trim() || undefined
          : undefined;
        result = await reviewChanges(adapter, {
          cwd: session.worktreePath,
          model:
            (picked ? picked.model : project.reviewModel) ?? this.options.relayModel?.(reviewer),
          title: task.title,
          description: task.description,
          diff,
          previous: task.reviewOutput,
          ...(lumyInstructions ? { instructions: lumyInstructions } : {}),
          signal: ac.signal,
        });
      }
    } catch (e) {
      failure = `Relecture non effectuée : ${errMessage(e)}`;
      if (!ac.signal.aborted)
        this.logger.warn('relecture kanban', { taskId: task.id, error: errMessage(e) });
    } finally {
      if (this.verifyAborts.get(task.id) === ac) this.verifyAborts.delete(task.id);
    }

    if (this.disposed) return; // cœur arrêté : `recover` relancera la relecture
    const latest = this.repo.getKanbanTask(task.id);
    if (!latest) return;
    if (ac.signal.aborted || latest.column !== 'in_progress' || latest.sessionId !== session.id) {
      if (latest.reviewStatus === 'running') {
        this.repo.updateKanbanTask(task.id, { reviewStatus: 'none', updatedAt: this.now() });
        this.emit(task.projectId);
      }
      return;
    }
    const reviewCount = latest.reviewCount + (result ? 1 : 0);
    this.repo.updateKanbanTask(task.id, {
      reviewStatus: result ? (result.approved ? 'approved' : 'changes') : 'failed',
      reviewOutput: result?.text ?? failure,
      reviewCount,
      updatedAt: this.now(),
    });
    const label = PROVIDER_LABEL[reviewer];
    if (result && !result.approved && reviewCount < MAX_REVIEWS) {
      this.emit(task.projectId);
      const prompt = `Un autre modèle (${label}) a relu ton travail. Corrige les points « À corriger » qui sont fondés ; si l’un d’eux est faux, explique brièvement pourquoi au lieu de le suivre.\n\n${result.text}`;
      try {
        await Promise.all([
          this.manager.prepareMcp(session.id),
          this.manager.prepareMemory(session.id, prompt),
        ]);
        const current = this.repo.getKanbanTask(task.id);
        if (current?.column !== 'in_progress' || current.sessionId !== session.id) return;
        this.manager.send(session.id, prompt);
        return;
      } catch (e) {
        this.logger.warn('remarques de relecture non transmises', { error: errMessage(e) });
      }
    }
    const note = result
      ? result.approved
        ? `relu par ${label} ✓`
        : `remarques de ${label} à examiner`
      : 'relecture non effectuée';
    this.moveToReview(latest, verifyStatus, verifyOutput, `${pushBody} · ${note}`);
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
      url: '#/kanban',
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
      reviewStatus: 'none',
      reviewOutput: null,
      reviewCount: 0,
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
    if (this.wakeTimer) clearTimeout(this.wakeTimer);
    for (const ac of this.verifyAborts.values()) ac.abort();
    this.verifyAborts.clear();
  }
}
