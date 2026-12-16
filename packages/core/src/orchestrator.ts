import {
  DEFAULT_ORCHESTRATOR_CONFIG,
  ProtocolError,
  type AgentEventDraft,
  type Engine,
  type OrchestratorConfig,
  type OrchestratorRunInfo,
  type OrchestratorRunToolSummary,
  type OrchestratorSessionState,
  type OrchestratorTaskInfo,
  type OrchestratorTaskStatus,
  type OrchestratorWorker,
  type PermissionMode,
  type Provider,
  type SessionInfo,
} from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import type { AdapterSession, AgentAdapter } from './adapter';
import { silentLogger, type Logger } from './logger';
import type { SettingsService } from './settings';
import type { Repo } from './storage/repo';

const MAX_RUNS_PER_SESSION = 60;
const MAX_REPORT_STORE_CHARS = 30_000;
const MAX_REPORT_INLINE_CHARS = 6_000;
const MAX_TOOLS_PER_RUN = 120;
const DEFAULT_WORKER_TIMEOUT_MS = 10 * 60_000;
const STREAM_THROTTLE_MS = 200;

const COST_TIER_LABELS: Record<OrchestratorWorker['costTier'], string> = {
  free: 'gratuit',
  low: 'économique',
  medium: 'standard',
  high: 'puissant',
};

const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'edit', 'write']);

export interface PlanTaskInput {
  id: string;
  title: string;
  description?: string | undefined;
  workerId?: string | null | undefined;
  status?: OrchestratorTaskStatus | undefined;
  dependsOn?: string[] | undefined;
}

export interface SubagentRequest {
  taskId?: string | undefined;
  title: string;
  prompt: string;
  workerId: string;
  readOnly?: boolean | undefined;
  files?: string[] | undefined;
}

export interface OrchestratorServiceOptions {
  engineFor: (provider: Provider) => Engine;
  adapterFor: (engine: Engine) => AgentAdapter | undefined;
  settings: SettingsService;
  serverMode?: boolean;
  logger?: Logger;
  now?: () => number;
  workerTimeoutMs?: number;
}

interface ActiveRunHandle {
  sessionId: string;
  runId: string;
  cancel: () => Promise<void>;
}

function errMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 24)}\n… [tronqué : ${text.length} car.]`;
}

function extractFilePath(input: Record<string, unknown>): string | null {
  for (const key of ['file_path', 'path', 'notebook_path', 'filePath', 'target_file']) {
    const v = input[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

function summarizeToolInput(name: string, input: Record<string, unknown>): string {
  const fp = extractFilePath(input);
  if (fp) return fp.slice(0, 220);
  if (typeof input['command'] === 'string') return input['command'].split('\n')[0]!.slice(0, 220);
  if (typeof input['pattern'] === 'string') return input['pattern'].slice(0, 220);
  if (typeof input['query'] === 'string') return input['query'].slice(0, 220);
  const first = Object.values(input).find((v) => typeof v === 'string');
  return typeof first === 'string' ? first.split('\n')[0]!.slice(0, 220) : name;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function escapeTag(s: string): string {
  return s.replace(/<\/(lumio_orchestrator|workers)>/gi, '<\\/$1>');
}

/**
 * Moteur d'orchestration multi-modèles pour les sessions Code :
 * - l'agent principal (orchestrateur) découpe le travail en petites tâches et délègue aux modèles ouvriers configurés ;
 * - les sous-agents s'exécutent en parallèle (borné par `maxParallel`) sur les vrais adaptateurs de Lumio ;
 * - chaque sous-agent produit un compte rendu structuré que l'orchestrateur analyse pour itérer et vérifier.
 */
export class OrchestratorService {
  private readonly states = new Map<string, OrchestratorSessionState>();
  private readonly listeners = new Set<(state: OrchestratorSessionState) => void>();
  private readonly activeRuns = new Map<string, ActiveRunHandle>();
  private readonly dirtyTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly workerTimeoutMs: number;

  constructor(
    private readonly repo: Repo,
    private readonly options: OrchestratorServiceOptions,
  ) {
    this.logger = options.logger ?? silentLogger;
    this.now = options.now ?? Date.now;
    this.workerTimeoutMs = options.workerTimeoutMs ?? DEFAULT_WORKER_TIMEOUT_MS;
  }

  subscribe(listener: (state: OrchestratorSessionState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(state: OrchestratorSessionState): void {
    const snap: OrchestratorSessionState = {
      sessionId: state.sessionId,
      tasks: state.tasks.map((t) => ({ ...t, dependsOn: [...t.dependsOn] })),
      runs: state.runs.map((r) => ({
        ...r,
        tools: [...r.tools],
        filesTouched: [...r.filesTouched],
      })),
    };
    for (const l of this.listeners) l(snap);
  }

  // ---------- configuration & pool de modèles ----------

  getConfig(): OrchestratorConfig {
    return this.options.settings.get().orchestrator ?? DEFAULT_ORCHESTRATOR_CONFIG;
  }

  /** Modèles ouvriers actifs et utilisables sur cette machine (respecte `enabled`, fournisseurs activés et `serverMode`). */
  activeWorkers(): OrchestratorWorker[] {
    const appSettings = this.options.settings.get();
    const config = appSettings.orchestrator ?? DEFAULT_ORCHESTRATOR_CONFIG;
    return config.workers.filter((w) => {
      if (!w.enabled) return false;
      if (this.options.serverMode && w.provider === 'ollama') return false;
      if (appSettings.enabledProviders?.[w.provider] === false) return false;
      const engine = this.options.engineFor(w.provider);
      return Boolean(this.options.adapterFor(engine));
    });
  }

  /** Résout un worker par son `id`, son `label`, son `model` ou `provider:model`. */
  resolveWorker(query: string): OrchestratorWorker | undefined {
    const q = query.trim().toLowerCase();
    if (!q) return undefined;
    const workers = this.activeWorkers();
    return (
      workers.find((w) => w.id.toLowerCase() === q) ??
      workers.find((w) => w.label.toLowerCase() === q) ??
      workers.find((w) => `${w.provider}:${w.model}`.toLowerCase() === q) ??
      workers.find((w) => w.model.toLowerCase() === q)
    );
  }

  // ---------- prompt système de l'orchestrateur ----------

  /**
   * Contexte injecté dans une session Code lorsque le mode Orchestrateur est activé.
   * Explique la boucle itérative (planifier → déléguer en parallèle → analyser les comptes rendus → vérifier/corriger).
   */
  contextOf(session: SessionInfo): string | undefined {
    if (session.kind !== 'code' || !session.orchestratorEnabled) return undefined;
    const config = this.getConfig();
    const workers = this.activeWorkers();
    const workersList = workers.length
      ? workers
          .map((w) => {
            const meta = [
              `${w.provider}/${w.model}${w.effort ? ` (effort: ${w.effort})` : ''}`,
              `coût: ${COST_TIER_LABELS[w.costTier]}`,
            ];
            return `- \`${w.id}\` — ${escapeTag(w.label)} [${meta.join(' · ')}]${w.role ? ` : ${escapeTag(w.role)}` : ''}`;
          })
          .join('\n')
      : '(Aucun modèle ouvrier actif pour le moment — préviens l’utilisateur qu’il peut en ajouter ou en activer dans le menu Orchestrateur.)';

    return [
      '<lumio_orchestrator>',
      'Mode Orchestrateur ACTIF dans cette session de code Lumio.',
      'Tu es l’agent principal (orchestrateur) : ton rôle est de concevoir l’architecture, découper les demandes en petites sous-tâches autonomes et bien bornées, déléguer l’exécution aux modèles ouvriers ci-dessous (en privilégiant les modèles gratuits ou économiques pour les tâches routinières, la recherche, les tests et le boilerplate, et les modèles plus puissants pour la logique complexe), puis analyser attentivement chaque compte rendu pour vérifier, corriger ou lancer la vague suivante jusqu’à ce que tout soit irréprochable.',
      '',
      `Parallélisme maximal configuré : ${config.maxParallel} sous-agent(s) en parallèle. Permissions des sous-agents : ${config.workerPermissionMode === 'plan' ? 'lecture seule (plan)' : 'autonome (auto)'}.`,
      '',
      '<workers>',
      workersList,
      '</workers>',
      '',
      'Outils MCP disponibles sur le serveur `lumio_orchestrator` :',
      '1. `list_workers` : relire la liste à jour des modèles ouvriers actifs et le parallélisme.',
      '2. `plan_tasks` : définir ou mettre à jour la liste structurée des sous-tâches (affichée en direct à l’utilisateur).',
      '3. `run_subagents` : lancer 1 ou plusieurs sous-agents en parallèle. Chaque sous-agent travaille dans le dossier du projet avec son propre modèle et te renvoie un compte rendu structuré (résumé, fichiers touchés, outils, durée, tokens, coût).',
      '4. `update_task` : mettre à jour le statut d’une tâche (`pending`, `in_progress`, `review`, `completed`, `failed`) et noter ton verdict de revue après analyse du compte rendu.',
      '5. `get_run_detail` : lire le compte rendu intégral et la trace complète d’un sous-agent si sa sortie a été tronquée.',
      '',
      'Règles d’orchestration efficaces :',
      '- Pour toute tâche non triviale, commence par `plan_tasks` pour découper en petites tâches claires, puis lance les tâches indépendantes en parallèle via un seul appel `run_subagents`.',
      '- Évite les conflits d’édition : n’assigne jamais le même fichier à deux sous-agents modificateurs en parallèle. Utilise `readOnly: true` pour les tâches d’exploration, d’audit ou de revue de code.',
      '- Donne à chaque sous-agent un prompt autonome (contexte, fichiers précis, critère de réussite) afin qu’il n’ait pas à deviner.',
      '- Après chaque vague `run_subagents`, analyse les comptes rendus, vérifie le résultat (tests / typecheck / diff si besoin), marque les tâches validées (`completed`) via `update_task`, et relance des sous-agents ciblés si quelque chose échoue ou reste incomplet.',
      '- Pour une toute petite question directe (1 fichier, 2 lignes), tu peux répondre directement sans sur-orchestrer.',
      '</lumio_orchestrator>',
    ].join('\n');
  }

  // ---------- état par session ----------

  private loadState(sessionId: string): OrchestratorSessionState {
    let state = this.states.get(sessionId);
    if (!state) {
      state = this.repo.getOrchestratorState(sessionId);
      // Au redémarrage, aucun sous-agent n'est plus vivant : on normalise les statuts obsolètes.
      let changed = false;
      const now = this.now();
      for (const run of state.runs) {
        if (run.status === 'queued' || run.status === 'running') {
          run.status = 'cancelled';
          run.endedAt = now;
          run.durationMs = Math.max(0, now - run.startedAt);
          run.error = run.error ?? 'Interrompu au redémarrage de Lumio';
          changed = true;
        }
      }
      this.states.set(sessionId, state);
      if (changed && this.repo.getSession(sessionId)) {
        this.repo.saveOrchestratorState(state);
      }
    }
    return state;
  }

  getState(sessionId: string): OrchestratorSessionState {
    if (!this.repo.getSession(sessionId)) {
      throw new ProtocolError('unknown_session', `Session inconnue : ${sessionId}`);
    }
    const s = this.loadState(sessionId);
    return {
      sessionId: s.sessionId,
      tasks: s.tasks.map((t) => ({ ...t, dependsOn: [...t.dependsOn] })),
      runs: s.runs.map((r) => ({ ...r, tools: [...r.tools], filesTouched: [...r.filesTouched] })),
    };
  }

  private commit(sessionId: string, immediate = true): void {
    const state = this.states.get(sessionId);
    if (!state) return;
    if (immediate) {
      const pending = this.dirtyTimers.get(sessionId);
      if (pending) {
        clearTimeout(pending);
        this.dirtyTimers.delete(sessionId);
      }
      if (this.repo.getSession(sessionId)) this.repo.saveOrchestratorState(state);
      this.notify(state);
      return;
    }
    if (this.dirtyTimers.has(sessionId)) return;
    const t = setTimeout(() => {
      this.dirtyTimers.delete(sessionId);
      const cur = this.states.get(sessionId);
      if (!cur) return;
      if (this.repo.getSession(sessionId)) this.repo.saveOrchestratorState(cur);
      this.notify(cur);
    }, STREAM_THROTTLE_MS);
    t.unref?.();
    this.dirtyTimers.set(sessionId, t);
  }

  // ---------- gestion des tâches ----------

  planTasks(
    sessionId: string,
    tasks: readonly PlanTaskInput[],
    replace = true,
  ): OrchestratorSessionState {
    if (!this.repo.getSession(sessionId)) {
      throw new ProtocolError('unknown_session', `Session inconnue : ${sessionId}`);
    }
    const state = this.loadState(sessionId);
    const now = this.now();
    const existingById = new Map(state.tasks.map((t) => [t.id, t]));
    const nextList: OrchestratorTaskInfo[] = replace ? [] : [...state.tasks];

    for (const input of tasks) {
      const prev = existingById.get(input.id);
      const item: OrchestratorTaskInfo = {
        id: input.id,
        title: input.title.trim(),
        ...(input.description !== undefined
          ? { description: input.description }
          : prev?.description !== undefined
            ? { description: prev.description }
            : {}),
        workerId: input.workerId !== undefined ? input.workerId : (prev?.workerId ?? null),
        status: input.status ?? prev?.status ?? 'pending',
        dependsOn: input.dependsOn ?? prev?.dependsOn ?? [],
        ...(prev?.note !== undefined ? { note: prev.note } : {}),
        latestRunId: prev?.latestRunId ?? null,
        updatedAt: now,
      };
      const idx = nextList.findIndex((t) => t.id === item.id);
      if (idx >= 0) nextList[idx] = item;
      else nextList.push(item);
    }

    state.tasks = nextList;
    this.commit(sessionId, true);
    return this.getState(sessionId);
  }

  updateTask(
    sessionId: string,
    taskId: string,
    patch: {
      status?: OrchestratorTaskStatus | undefined;
      note?: string | undefined;
      workerId?: string | null | undefined;
      title?: string | undefined;
    },
  ): OrchestratorTaskInfo {
    if (!this.repo.getSession(sessionId)) {
      throw new ProtocolError('unknown_session', `Session inconnue : ${sessionId}`);
    }
    const state = this.loadState(sessionId);
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) {
      throw new ProtocolError(
        'invalid_message',
        `Tâche inconnue : « ${taskId} ». Tâches existantes : ${state.tasks.map((t) => t.id).join(', ') || 'aucune'}`,
      );
    }
    if (patch.status !== undefined) task.status = patch.status;
    if (patch.note !== undefined) task.note = patch.note;
    if (patch.workerId !== undefined) task.workerId = patch.workerId;
    if (patch.title !== undefined && patch.title.trim()) task.title = patch.title.trim();
    task.updatedAt = this.now();
    this.commit(sessionId, true);
    return { ...task, dependsOn: [...task.dependsOn] };
  }

  // ---------- exécution parallèle des sous-agents ----------

  async runSubagents(
    sessionId: string,
    requests: readonly SubagentRequest[],
  ): Promise<{ runs: OrchestratorRunInfo[]; reportText: string }> {
    const session = this.repo.getSession(sessionId);
    if (!session) throw new ProtocolError('unknown_session', `Session inconnue : ${sessionId}`);
    if (session.kind !== 'code') {
      throw new ProtocolError(
        'invalid_message',
        'Le mode Orchestrateur est réservé aux sessions Code.',
      );
    }
    if (!requests.length) {
      throw new ProtocolError('invalid_message', 'Au moins une tâche est requise.');
    }

    const config = this.getConfig();
    const active = this.activeWorkers();
    if (active.length === 0) {
      throw new ProtocolError(
        'adapter_error',
        'Aucun modèle ouvrier actif. Configure au moins un modèle dans le menu Orchestrateur.',
      );
    }

    // Résolution et validation de tous les workers avant de lancer quoi que ce soit.
    const resolved = requests.map((req) => {
      const worker = this.resolveWorker(req.workerId);
      if (!worker) {
        const list = active.map((w) => `${w.id} (${w.provider}/${w.model})`).join(', ');
        throw new ProtocolError(
          'invalid_message',
          `Modèle ouvrier inconnu ou désactivé : « ${req.workerId} ». Disponibles : ${list}`,
        );
      }
      return { req, worker };
    });

    const state = this.loadState(sessionId);
    const now = this.now();

    // Enregistrement initial en file d'attente (visible immédiatement dans l'UI).
    const prepared = resolved.map(({ req, worker }) => {
      const runId = `run_${randomUUID().slice(0, 8)}`;
      const taskId = req.taskId?.trim() || null;
      const run: OrchestratorRunInfo = {
        id: runId,
        sessionId,
        taskId,
        title: req.title.trim(),
        prompt: req.prompt,
        workerId: worker.id,
        workerLabel: worker.label,
        provider: worker.provider,
        model: worker.model,
        effort: worker.effort ?? null,
        readOnly: Boolean(req.readOnly) || config.workerPermissionMode === 'plan',
        status: 'queued',
        activity: 'En file d’attente…',
        report: '',
        error: null,
        tools: [],
        filesTouched: [],
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        startedAt: now,
        endedAt: null,
        durationMs: 0,
      };
      state.runs.push(run);
      if (state.runs.length > MAX_RUNS_PER_SESSION) {
        state.runs = state.runs.slice(-MAX_RUNS_PER_SESSION);
      }
      if (taskId) {
        const existing = state.tasks.find((t) => t.id === taskId);
        if (existing) {
          existing.workerId = worker.id;
          existing.latestRunId = runId;
          existing.status = 'in_progress';
          existing.updatedAt = now;
        } else {
          state.tasks.push({
            id: taskId,
            title: req.title.trim(),
            workerId: worker.id,
            status: 'in_progress',
            dependsOn: [],
            latestRunId: runId,
            updatedAt: now,
          });
        }
      }
      return { req, worker, run };
    });
    this.commit(sessionId, true);

    // Exécution concurrente bornée par `config.maxParallel`.
    const concurrency = Math.max(1, Math.min(config.maxParallel, prepared.length));
    let cursor = 0;
    const workerLoop = async (): Promise<void> => {
      while (cursor < prepared.length) {
        const next = prepared[cursor++]!;
        await this.executeSingleRun(session, next.worker, next.req, next.run, config);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => workerLoop()));

    const finishedRuns = prepared.map((p) => ({
      ...p.run,
      tools: [...p.run.tools],
      filesTouched: [...p.run.filesTouched],
    }));

    return {
      runs: finishedRuns,
      reportText: this.formatBatchReport(finishedRuns),
    };
  }

  private async executeSingleRun(
    session: SessionInfo,
    worker: OrchestratorWorker,
    req: SubagentRequest,
    run: OrchestratorRunInfo,
    config: OrchestratorConfig,
  ): Promise<void> {
    const engine = this.options.engineFor(worker.provider);
    const adapter = this.options.adapterFor(engine);
    if (!adapter) {
      run.status = 'failed';
      run.error = `Moteur indisponible pour ${worker.provider} (${engine})`;
      run.endedAt = this.now();
      run.durationMs = Math.max(0, run.endedAt - run.startedAt);
      this.syncTaskAfterRun(session.id, run);
      this.commit(session.id, true);
      return;
    }

    const startTs = this.now();
    run.status = 'running';
    run.startedAt = startTs;
    run.activity = 'Démarrage…';
    this.commit(session.id, true);

    const effectivePerm: PermissionMode = run.readOnly
      ? 'plan'
      : config.workerPermissionMode === 'plan'
        ? 'plan'
        : 'auto';

    const filesHint = req.files?.length
      ? `\nFichiers ciblés en priorité : ${req.files.join(', ')}.`
      : '';
    const workerFrame = [
      `Tu es un sous-agent ouvrier (« ${worker.label} ») délégué par l’orchestrateur principal de Lumio dans le projet \`${session.cwd}\`.`,
      run.readOnly
        ? 'Mode LECTURE SEULE : ne modifie aucun fichier et ne lance aucune commande destructive ; explore, analyse et rédige ton compte rendu.'
        : 'Mode AUTONOME : réalise précisément la sous-tâche demandée sans poser de question à l’utilisateur. Ne modifie que ce qui relève strictement de ta sous-tâche.',
      worker.role ? `Spécialité : ${worker.role}.` : '',
      filesHint,
      'Termine toujours par un compte rendu structuré et concis en français : (1) ce qui a été fait ou découvert, (2) les fichiers modifiés/vérifiés, (3) les vérifications lancées et leur résultat, (4) les éventuels points d’attention ou blocages.',
    ]
      .filter(Boolean)
      .join('\n');

    const supportsSystemPrompt = worker.provider === 'claude' || worker.provider === 'ollama';
    const userPrompt = supportsSystemPrompt
      ? `Tâche : ${req.title}\n\n${req.prompt}`
      : `${workerFrame}\n\n---\n\nTâche : ${req.title}\n\n${req.prompt}`;

    const completedTexts: string[] = [];
    let streamingBuf = '';
    const toolsById = new Map<string, OrchestratorRunToolSummary>();
    const filesSet = new Set<string>();
    let adapterSession: AdapterSession | null = null;
    let settled = false;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    await new Promise<void>((resolve) => {
      const finish = (
        status: 'completed' | 'failed' | 'cancelled',
        errorMessage?: string | null,
      ) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        this.activeRuns.delete(run.id);
        const endTs = this.now();
        run.status = status;
        run.endedAt = endTs;
        run.durationMs = Math.max(0, endTs - run.startedAt);
        run.activity =
          status === 'completed' ? 'Terminé' : status === 'cancelled' ? 'Annulé' : 'Échec';
        if (errorMessage) run.error = errorMessage.slice(0, 4000);
        const finalText = completedTexts.at(-1)?.trim() || streamingBuf.trim();
        if (finalText) run.report = clip(finalText, MAX_REPORT_STORE_CHARS);
        run.filesTouched = [...filesSet].slice(0, 200);
        this.syncTaskAfterRun(session.id, run);
        this.commit(session.id, true);
        resolve();
      };

      const cancel = async () => {
        cancelled = true;
        try {
          await adapterSession?.interrupt();
        } catch {
          /* déjà arrêté */
        }
        try {
          await adapterSession?.close();
        } catch {
          /* déjà fermé */
        }
        finish('cancelled', 'Interrompu par l’utilisateur');
      };

      this.activeRuns.set(run.id, { sessionId: session.id, runId: run.id, cancel });

      timer = setTimeout(() => {
        void (async () => {
          try {
            await adapterSession?.interrupt();
            await adapterSession?.close();
          } catch {
            /* ignore */
          }
          finish(
            'failed',
            `Délai dépassé (${Math.round(this.workerTimeoutMs / 1000)} s) pour le sous-agent « ${worker.label} »`,
          );
        })();
      }, this.workerTimeoutMs);
      timer.unref?.();

      const onEvent = (draft: AgentEventDraft) => {
        if (settled) return;
        switch (draft.type) {
          case 'message.delta':
            streamingBuf += draft.text;
            run.report = clip(streamingBuf, MAX_REPORT_STORE_CHARS);
            run.activity = 'Rédaction…';
            this.commit(session.id, false);
            break;
          case 'message.completed':
            if (draft.text.trim()) {
              completedTexts.push(draft.text);
              run.report = clip(draft.text, MAX_REPORT_STORE_CHARS);
            }
            streamingBuf = '';
            this.commit(session.id, false);
            break;
          case 'tool.call': {
            const summary = summarizeToolInput(draft.name, draft.input);
            const entry: OrchestratorRunToolSummary = {
              name: draft.name.slice(0, 120),
              summary: summary.slice(0, 240),
            };
            toolsById.set(draft.id, entry);
            if (run.tools.length < MAX_TOOLS_PER_RUN) run.tools.push(entry);
            if (EDIT_TOOLS.has(draft.name)) {
              const fp = extractFilePath(draft.input);
              if (fp) filesSet.add(fp);
            }
            run.activity = `${draft.name} ${summary}`.slice(0, 200);
            this.commit(session.id, true);
            break;
          }
          case 'tool.result': {
            const entry = toolsById.get(draft.id);
            if (entry && draft.isError) entry.isError = true;
            this.commit(session.id, false);
            break;
          }
          case 'permission.request': {
            if (!adapterSession) break;
            if (
              effectivePerm === 'auto' &&
              draft.tool !== 'AskUserQuestion' &&
              draft.tool !== 'ExitPlanMode'
            ) {
              adapterSession.respondPermission(draft.requestId, 'allow');
            } else {
              adapterSession.respondPermission(
                draft.requestId,
                'deny',
                effectivePerm === 'plan'
                  ? 'Sous-agent en mode lecture seule : action non autorisée.'
                  : 'Mode sous-agent autonome : ne pose pas de question interactive, prends une décision ou indique le blocage dans ton compte rendu.',
              );
            }
            break;
          }
          case 'turn.completed': {
            if (draft.usage) {
              run.inputTokens += draft.usage.inputTokens;
              run.outputTokens += draft.usage.outputTokens;
            }
            if (draft.costUsd !== undefined) run.costUsd += draft.costUsd;
            if (cancelled || draft.reason === 'interrupted') {
              finish('cancelled', 'Interrompu');
            } else if (draft.reason === 'error') {
              finish('failed', run.error ?? 'Le sous-agent a terminé en erreur');
            } else {
              finish('completed');
            }
            break;
          }
          case 'error': {
            run.error = draft.message.slice(0, 4000);
            this.commit(session.id, false);
            break;
          }
          default:
            break;
        }
      };

      try {
        adapterSession = adapter.start(
          {
            cwd: session.cwd,
            model: worker.model,
            effort: worker.effort ?? null,
            permissionMode: effectivePerm,
            restrictTools: false,
            ...(supportsSystemPrompt ? { systemPromptAppend: workerFrame } : {}),
            // Pas de MCP `lumio_orchestrator` dans les sous-agents : évite toute récursion infinie.
            useClaudeSettings: false,
            includeConnectors: false,
          },
          {
            emit: onEvent,
            setEngineSessionId: () => undefined,
            crash: (error) => {
              this.logger.warn('sous-agent orchestrateur en erreur', {
                sessionId: session.id,
                runId: run.id,
                worker: worker.id,
                error: errMessage(error),
              });
              finish('failed', errMessage(error));
            },
          },
        );
        adapterSession.send(userPrompt);
      } catch (e) {
        finish('failed', errMessage(e));
      }
    });

    if (adapterSession) {
      await (adapterSession as AdapterSession).close().catch(() => undefined);
    }
  }

  private syncTaskAfterRun(sessionId: string, run: OrchestratorRunInfo): void {
    if (!run.taskId) return;
    const state = this.states.get(sessionId);
    const task = state?.tasks.find((t) => t.id === run.taskId);
    if (!task) return;
    task.latestRunId = run.id;
    task.updatedAt = this.now();
    if (run.status === 'completed') task.status = 'review';
    else if (run.status === 'failed') task.status = 'failed';
    else if (run.status === 'cancelled') task.status = 'pending';
  }

  private formatBatchReport(runs: readonly OrchestratorRunInfo[]): string {
    const blocks = runs.map((r) => {
      const icon = r.status === 'completed' ? '✓' : r.status === 'cancelled' ? '⏹' : '✕';
      const statusLabel =
        r.status === 'completed' ? 'Terminé' : r.status === 'cancelled' ? 'Annulé' : 'Échec';
      const meta = [
        `Modèle : ${r.workerLabel} (${r.provider}/${r.model})`,
        `Durée : ${formatDuration(r.durationMs)}`,
        ...(r.inputTokens || r.outputTokens
          ? [`Tokens : ${r.inputTokens} in / ${r.outputTokens} out`]
          : []),
        ...(r.costUsd > 0 ? [`Coût : $${r.costUsd.toFixed(4)}`] : []),
        `Run : ${r.id}`,
      ].join(' · ');

      const toolCounts = new Map<string, number>();
      for (const t of r.tools) toolCounts.set(t.name, (toolCounts.get(t.name) ?? 0) + 1);
      const toolsLine = toolCounts.size
        ? `Outils (${r.tools.length}) : ${[...toolCounts.entries()].map(([n, c]) => `${n}(${c})`).join(', ')}`
        : 'Outils : aucun';
      const filesLine = r.filesTouched.length
        ? `Fichiers modifiés : ${r.filesTouched.join(', ')}`
        : '';

      const truncated = r.report.length > MAX_REPORT_INLINE_CHARS;
      const body = r.report
        ? truncated
          ? `${r.report.slice(0, MAX_REPORT_INLINE_CHARS)}\n… [tronqué — appelle \`get_run_detail\` avec \`runId: "${r.id}"\` pour le rapport complet]`
          : r.report
        : '(aucun texte produit)';

      return [
        `### ${icon} ${r.taskId ? `[${r.taskId}] ` : ''}${r.title} — ${statusLabel}`,
        meta,
        toolsLine,
        ...(filesLine ? [filesLine] : []),
        ...(r.error ? [`Erreur : ${r.error}`] : []),
        '',
        body,
      ].join('\n');
    });

    return [
      `## Comptes rendus des sous-agents (${runs.length})`,
      '',
      ...blocks.flatMap((b) => [b, '---']),
      'Analyse ces comptes rendus, vérifie la cohérence et les tests si nécessaire, mets à jour les tâches via `update_task`, et relance des sous-agents si des corrections ou étapes suivantes sont requises.',
    ].join('\n');
  }

  // ---------- inspection, arrêt et nettoyage ----------

  getRunDetail(sessionId: string, runId: string): OrchestratorRunInfo {
    const state = this.getState(sessionId);
    const found = state.runs.find((r) => r.id === runId);
    if (!found) {
      throw new ProtocolError('invalid_message', `Exécution introuvable : ${runId}`);
    }
    return found;
  }

  async stopRun(sessionId: string, runId: string): Promise<OrchestratorSessionState> {
    if (!this.repo.getSession(sessionId)) {
      throw new ProtocolError('unknown_session', `Session inconnue : ${sessionId}`);
    }
    const active = this.activeRuns.get(runId);
    if (active && active.sessionId === sessionId) {
      await active.cancel();
    } else {
      const state = this.loadState(sessionId);
      const run = state.runs.find((r) => r.id === runId);
      if (run && (run.status === 'queued' || run.status === 'running')) {
        run.status = 'cancelled';
        run.endedAt = this.now();
        run.durationMs = Math.max(0, run.endedAt - run.startedAt);
        run.error = 'Interrompu par l’utilisateur';
        this.syncTaskAfterRun(sessionId, run);
        this.commit(sessionId, true);
      }
    }
    return this.getState(sessionId);
  }

  async stopAllForSession(sessionId: string): Promise<void> {
    const matching = [...this.activeRuns.values()].filter((h) => h.sessionId === sessionId);
    await Promise.all(matching.map((h) => h.cancel().catch(() => undefined)));
  }

  clear(sessionId: string): OrchestratorSessionState {
    if (!this.repo.getSession(sessionId)) {
      throw new ProtocolError('unknown_session', `Session inconnue : ${sessionId}`);
    }
    const activeIds = new Set(
      [...this.activeRuns.values()]
        .filter((h) => h.sessionId === sessionId)
        .map((h) => h.runId),
    );
    const state = this.loadState(sessionId);
    // On conserve les sous-agents encore en cours s'il y en a.
    state.runs = state.runs.filter((r) => activeIds.has(r.id));
    state.tasks = state.tasks.filter(
      (t) => t.latestRunId && activeIds.has(t.latestRunId),
    );
    if (state.tasks.length === 0 && state.runs.length === 0) {
      this.repo.clearOrchestratorState(sessionId);
      this.notify(state);
    } else {
      this.commit(sessionId, true);
    }
    return this.getState(sessionId);
  }

  async dispose(): Promise<void> {
    for (const t of this.dirtyTimers.values()) clearTimeout(t);
    this.dirtyTimers.clear();
    await Promise.all(
      [...this.activeRuns.values()].map((h) => h.cancel().catch(() => undefined)),
    );
  }
}
