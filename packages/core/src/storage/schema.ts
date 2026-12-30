import type { QueuedMessage } from '@lumio/protocol';
import { index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core';

/** Modèle de données — PLAN §5. Les secrets ne sont JAMAIS stockés ici (voir SecretStore). */
export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  path: text('path').notNull(),
  createdAt: integer('created_at').notNull(),
  /** Charger les réglages Claude Code de l'utilisateur (CLAUDE.md, skills, hooks) : lent, désactivé par défaut. */
  useClaudeSettings: integer('use_claude_settings', { mode: 'boolean' }).notNull().default(false),
  /** Surcharge tri-état (null = hérite du réglage global) : réglages Claude Code de l'utilisateur. */
  useClaudeSettingsOverride: integer('use_claude_settings_override', { mode: 'boolean' }),
  /** Surcharge tri-état (null = hérite) : connecteurs du compte Claude (sinon `strictMcpConfig`). */
  includeConnectorsOverride: integer('include_connectors_override', { mode: 'boolean' }),
  /** Commande de vérification automatique après un tour d'agent Kanban (ex. `pnpm typecheck && pnpm test`). */
  verifyCommand: text('verify_command'),
  /** Parallélisme max de tâches Kanban actives simultanément (1..4). */
  maxConcurrentTasks: integer('max_concurrent_tasks').notNull().default(2),
  /** Mode file autonome (« Overnight Queue ») actif ou en pause. */
  queueActive: integer('queue_active', { mode: 'boolean' }).notNull().default(false),
  /** Webhook GitHub Issue : empreinte SHA-256 (hex) du secret ; le secret en clair n'est jamais stocké. */
  kanbanWebhookDigest: text('kanban_webhook_digest'),
  /** Relecteur des tâches Kanban (autre fournisseur) ; null = pas de relecture. */
  reviewProvider: text('review_provider', {
    enum: ['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek'],
  }),
  reviewModel: text('review_model'),
});

/** Réglages globaux de l'app : clé → valeur JSON. Jamais de secret ici. */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** Projets du Chat (instructions + base de connaissances), distincts des projets de code (dossiers). */
export const chatProjects = sqliteTable('chat_projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  instructions: text('instructions').notNull().default(''),
  starred: integer('starred', { mode: 'boolean' }).notNull().default(false),
  archivedAt: integer('archived_at'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** Base de connaissances d'un projet du Chat : documents texte envoyés par l'interface. */
export const chatProjectDocs = sqliteTable(
  'chat_project_docs',
  {
    id: text('id').primaryKey(),
    chatProjectId: text('chat_project_id')
      .notNull()
      .references(() => chatProjects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    content: text('content').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('chat_project_docs_project_idx').on(t.chatProjectId)],
);

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['chat', 'code'] }).notNull(),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  chatProjectId: text('chat_project_id').references(() => chatProjects.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  provider: text('provider', { enum: ['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek'] })
    .notNull()
    .default('claude'),
  engine: text('engine', {
    enum: ['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek', 'fake'],
  }).notNull(),
  model: text('model'),
  effort: text('effort', { enum: ['low', 'medium', 'high', 'xhigh', 'max'] }),
  toolsEnabled: integer('tools_enabled', { mode: 'boolean' }),
  browserEnabled: integer('browser_enabled', { mode: 'boolean' }),
  memoryEnabled: integer('memory_enabled', { mode: 'boolean' }),
  orchestratorEnabled: integer('orchestrator_enabled', { mode: 'boolean' }),
  lastMemorySeq: integer('last_memory_seq').notNull().default(0),
  /** Résumé de contexte (compaction synthétique / continuation fraîche), interne au cœur. */
  compactedSummary: text('compacted_summary'),
  permissionMode: text('permission_mode', {
    enum: ['default', 'acceptEdits', 'plan', 'auto'],
  }).notNull(),
  cwd: text('cwd').notNull(),
  branch: text('branch'),
  engineSessionId: text('engine_session_id'),
  preview: text('preview'),
  archivedAt: integer('archived_at'),
  worktreePath: text('worktree_path'),
  worktreeBranch: text('worktree_branch'),
  worktreeBaseBranch: text('worktree_base_branch'),
  worktreeMergedAt: integer('worktree_merged_at'),
  status: text('status', { enum: ['idle', 'working', 'waiting', 'error'] }).notNull(),
  /** Messages en attente d'envoi (JSON), dans l'ordre. */
  queue: text('queue', { mode: 'json' }).$type<QueuedMessage[]>().notNull().default([]),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** Agents : IA nommées avec leur conversation (`session_id`), leur contexte et leur planification cron. */
export const agents = sqliteTable(
  'agents',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    role: text('role').notNull().default(''),
    instructions: text('instructions').notNull().default(''),
    mission: text('mission').notNull().default(''),
    context: text('context').notNull().default(''),
    provider: text('provider', {
      enum: ['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek'],
    })
      .notNull()
      .default('claude'),
    model: text('model'),
    effort: text('effort', { enum: ['low', 'medium', 'high', 'xhigh', 'max'] }),
    mcp: integer('mcp', { mode: 'boolean' }).notNull().default(true),
    talk: integer('talk', { mode: 'boolean' }).notNull().default(true),
    memoryMode: text('memory_mode', { enum: ['none', 'read', 'read_write'] })
      .notNull()
      .default('none'),
    /** Agent « code » : projet dans lequel il travaille (null = agent classique, conversation de chat). */
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    schedule: text('schedule'),
    scheduleEnabled: integer('schedule_enabled', { mode: 'boolean' }).notNull().default(false),
    freshSessionOnCron: integer('fresh_session_on_cron', { mode: 'boolean' })
      .notNull()
      .default(false),
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    lastRunAt: integer('last_run_at'),
    lastRunTrigger: text('last_run_trigger', { enum: ['manual', 'schedule', 'agent'] }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('agents_name_idx').on(t.name)],
);

/** Journal append-only : source de vérité pour réafficher une session. */
export const events = sqliteTable(
  'events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    payload: text('payload').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    unique('events_session_seq').on(t.sessionId, t.seq),
    index('events_session_idx').on(t.sessionId, t.seq),
  ],
);

export const mcpServers = sqliteTable(
  'mcp_servers',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    transport: text('transport', { enum: ['stdio', 'http', 'sse'] }).notNull(),
    command: text('command'),
    args: text('args'),
    url: text('url'),
    /** Noms des variables d'environnement seulement ; les valeurs sont dans le SecretStore. */
    envKeys: text('env_keys'),
    /** Noms des en-têtes HTTP seulement ; les valeurs sont dans le SecretStore. */
    headerKeys: text('header_keys'),
    /** Interrupteur maître : faux = jamais injecté, quelle que soit la portée. */
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    /** Vrai = appliqué à tous les projets (sauf liaison projet qui le désactive). */
    enabledGlobal: integer('enabled_global', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    /** Dernier test de connexion (statut conservé après redémarrage). */
    lastTestAt: integer('last_test_at'),
    lastTestOk: integer('last_test_ok', { mode: 'boolean' }),
    lastTestMs: integer('last_test_ms'),
    lastTestTools: text('last_test_tools'),
    lastTestError: text('last_test_error'),
  },
  (t) => [uniqueIndex('mcp_servers_name_unique').on(t.name)],
);

export const mcpBindings = sqliteTable(
  'mcp_bindings',
  {
    mcpServerId: text('mcp_server_id')
      .notNull()
      .references(() => mcpServers.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'cascade' }),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
  },
  (t) => [index('mcp_bindings_server_idx').on(t.mcpServerId)],
);

/** Workflows : déclencheur + étapes (JSON). Jamais de secret ici (en-têtes sensibles refusés par le protocole). */
export const workflows = sqliteTable(
  'workflows',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    triggerJson: text('trigger_json').notNull(),
    stepsJson: text('steps_json').notNull(),
    origin: text('origin', { enum: ['user', 'ai'] })
      .notNull()
      .default('user'),
    lastRunAt: integer('last_run_at'),
    lastStatus: text('last_status', {
      enum: [
        'running',
        'success',
        'error',
        'stopped',
        'waiting_approval',
        'cancelled',
        'timed_out',
      ],
    }),
    /** Webhook : empreinte SHA-256 (hex) du secret ; le secret en clair n'est jamais stocké. */
    webhookDigest: text('webhook_digest'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('workflows_name_idx').on(t.name)],
);

/** Historique d'exécution (50 dernières par workflow). */
export const workflowRuns = sqliteTable(
  'workflow_runs',
  {
    id: text('id').primaryKey(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    trigger: text('trigger', { enum: ['manual', 'schedule', 'ai', 'webhook'] }).notNull(),
    status: text('status', {
      enum: [
        'running',
        'success',
        'error',
        'stopped',
        'waiting_approval',
        'cancelled',
        'timed_out',
      ],
    }).notNull(),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at'),
    resultsJson: text('results_json').notNull().default('[]'),
    error: text('error'),
    /** État de reprise (contexte, pointeur d'étape, étapes figées) tant que le run attend une validation humaine. */
    stateJson: text('state_json'),
    /** Échéance de la validation humaine (ms epoch), pour l'expiration. */
    waitingUntil: integer('waiting_until'),
  },
  (t) => [index('workflow_runs_wf_idx').on(t.workflowId, t.startedAt)],
);

/** Abonnements Web Push (un par navigateur/appareil) : endpoint + clés publiques du navigateur, jamais de secret Lumio. */
export const pushSubscriptions = sqliteTable(
  'push_subscriptions',
  {
    id: text('id').primaryKey(),
    endpoint: text('endpoint').notNull(),
    /** Clé publique ECDH P-256 du navigateur (base64url). */
    p256dh: text('p256dh').notNull(),
    /** Secret d'authentification du navigateur (base64url, 16 octets). */
    auth: text('auth').notNull(),
    deviceLabel: text('device_label').notNull().default(''),
    /** Faux après un refus du service de push (410/404) : plus aucune tentative d'envoi. */
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('push_subscriptions_endpoint_idx').on(t.endpoint)],
);

/** Journal borné des notifications émises (regroupement, repli in-app, erreurs des 24 dernières heures). */
export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    type: text('type', { enum: ['run_finished', 'approval_pending', 'cron_error'] }).notNull(),
    /** Clé de regroupement (type + cible) : une notification identique dans la fenêtre de 60 s est fusionnée. */
    dedupKey: text('dedup_key').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    url: text('url').notNull(),
    count: integer('count').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('notifications_dedup_idx').on(t.dedupKey, t.updatedAt),
    index('notifications_created_idx').on(t.createdAt),
  ],
);

/** Checkpoints Git pris avant chaque tour d'agent pour permettre le retour arrière (rewind). */
export const checkpoints = sqliteTable(
  'checkpoints',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    eventSeq: integer('event_seq').notNull(),
    gitRef: text('git_ref').notNull(),
    label: text('label').notNull().default(''),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('checkpoints_session_idx').on(t.sessionId, t.eventSeq)],
);

/** Tableau Kanban & File autonome (« Overnight Queue ») par projet. */
export const kanbanTasks = sqliteTable(
  'kanban_tasks',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    column: text('column', { enum: ['idea', 'todo', 'in_progress', 'review', 'done'] })
      .notNull()
      .default('todo'),
    priority: text('priority', { enum: ['low', 'medium', 'high'] }).notNull().default('medium'),
    position: integer('position').notNull().default(0),
    provider: text('provider', {
      enum: ['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek'],
    }),
    model: text('model'),
    effort: text('effort', { enum: ['low', 'medium', 'high', 'xhigh', 'max'] }),
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    worktreeBranch: text('worktree_branch'),
    prUrl: text('pr_url'),
    verifyStatus: text('verify_status', { enum: ['none', 'running', 'passed', 'failed'] })
      .notNull()
      .default('none'),
    verifyOutput: text('verify_output'),
    retryCount: integer('retry_count').notNull().default(0),
    maxRetries: integer('max_retries').notNull().default(2),
    source: text('source', { enum: ['manual', 'github_issue'] }).notNull().default('manual'),
    externalRef: text('external_ref'),
    resumeAt: integer('resume_at'),
    relayProvider: text('relay_provider', {
      enum: ['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek'],
    }),
    reviewStatus: text('review_status', {
      enum: ['none', 'running', 'approved', 'changes', 'failed'],
    })
      .notNull()
      .default('none'),
    reviewOutput: text('review_output'),
    reviewCount: integer('review_count').notNull().default(0),
    complexity: text('complexity', { enum: ['small', 'medium', 'large'] }),
    brief: text('brief'),
    lumyNote: text('lumy_note'),
    held: integer('held', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('kanban_tasks_project_col_idx').on(t.projectId, t.column, t.position),
    index('kanban_tasks_session_idx').on(t.sessionId),
  ],
);

/** État persisté du mode Orchestrateur (liste de tâches + comptes rendus de sous-agents) par session Code. */
export const orchestratorStates = sqliteTable('orchestrator_states', {
  sessionId: text('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  tasksJson: text('tasks_json').notNull().default('[]'),
  runsJson: text('runs_json').notNull().default('[]'),
  updatedAt: integer('updated_at').notNull(),
});

/** Lumy : compagnon IA persistant (profil singleton `'default'`). */
export const lumyProfiles = sqliteTable('lumy_profiles', {
  id: text('id').primaryKey(),
  name: text('name').notNull().default('Lumy'),
  handle: text('handle').notNull().default('@lumy'),
  orbStyle: text('orb_style', { enum: ['orb', 'spark', 'prism', 'halo'] })
    .notNull()
    .default('orb'),
  tagline: text('tagline').notNull().default(''),
  personality: text('personality').notNull().default(''),
  instructions: text('instructions').notNull().default(''),
  rulesJson: text('rules_json').notNull().default('[]'),
  autonomy: text('autonomy', { enum: ['supervised', 'balanced', 'autonomous'] })
    .notNull()
    .default('balanced'),
  provider: text('provider', {
    enum: ['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek'],
  })
    .notNull()
    .default('claude'),
  model: text('model'),
  effort: text('effort', { enum: ['low', 'medium', 'high', 'xhigh', 'max'] }),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  memoryMode: text('memory_mode', { enum: ['none', 'read', 'read_write'] })
    .notNull()
    .default('read_write'),
  mcpEnabled: integer('mcp_enabled', { mode: 'boolean' }).notNull().default(true),
  fastMode: integer('fast_mode', { mode: 'boolean' }).notNull().default(true),
  fastModel: text('fast_model'),
  heartbeatEnabled: integer('heartbeat_enabled', { mode: 'boolean' }).notNull().default(false),
  heartbeatCron: text('heartbeat_cron').notNull().default('0 8 * * *'),
  mainSessionId: text('main_session_id').references(() => sessions.id, { onDelete: 'set null' }),
  lastHeartbeatAt: integer('last_heartbeat_at'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** Routines planifiées de Lumy (prompt + cron). */
export const lumyRoutines = sqliteTable('lumy_routines', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  prompt: text('prompt').notNull(),
  schedule: text('schedule').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  freshSession: integer('fresh_session', { mode: 'boolean' }).notNull().default(true),
  requireApproval: integer('require_approval', { mode: 'boolean' }).notNull().default(false),
  sessionId: text('session_id').references(() => sessions.id, { onDelete: 'set null' }),
  lastRunAt: integer('last_run_at'),
  lastStatus: text('last_status', { enum: ['idle', 'running', 'ok', 'error'] })
    .notNull()
    .default('idle'),
  lastError: text('last_error'),
  runCount: integer('run_count').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** Tâches confiées à Lumy (file d'exécution, suivi de progression). */
export const lumyTasks = sqliteTable(
  'lumy_tasks',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    prompt: text('prompt').notNull(),
    status: text('status', {
      enum: ['queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled'],
    })
      .notNull()
      .default('queued'),
    priority: text('priority', { enum: ['low', 'medium', 'high'] }).notNull().default('medium'),
    progress: integer('progress').notNull().default(0),
    statusNote: text('status_note').notNull().default(''),
    result: text('result').notNull().default(''),
    source: text('source', { enum: ['user', 'routine', 'heartbeat', 'lumy'] })
      .notNull()
      .default('user'),
    routineId: text('routine_id').references(() => lumyRoutines.id, { onDelete: 'set null' }),
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
    startedAt: integer('started_at'),
    completedAt: integer('completed_at'),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('lumy_tasks_status_idx').on(t.status, t.updatedAt),
    index('lumy_tasks_session_idx').on(t.sessionId),
  ],
);

/** Demandes d'approbation émises par Lumy avant une action sensible. */
export const lumyApprovals = sqliteTable(
  'lumy_approvals',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    action: text('action').notNull(),
    reason: text('reason').notNull().default(''),
    riskLevel: text('risk_level', { enum: ['low', 'medium', 'high'] })
      .notNull()
      .default('medium'),
    payload: text('payload').notNull().default(''),
    status: text('status', { enum: ['pending', 'approved', 'rejected', 'expired'] })
      .notNull()
      .default('pending'),
    taskId: text('task_id').references(() => lumyTasks.id, { onDelete: 'set null' }),
    routineId: text('routine_id').references(() => lumyRoutines.id, { onDelete: 'set null' }),
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    decisionNote: text('decision_note').notNull().default(''),
    decidedAt: integer('decided_at'),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at'),
  },
  (t) => [index('lumy_approvals_status_idx').on(t.status, t.createdAt)],
);

/** Boîte de réception de Lumy (briefings, comptes rendus, alertes). */
export const lumyInbox = sqliteTable(
  'lumy_inbox',
  {
    id: text('id').primaryKey(),
    kind: text('kind', {
      enum: ['briefing', 'task_done', 'routine_report', 'alert', 'approval', 'insight'],
    }).notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    unread: integer('unread', { mode: 'boolean' }).notNull().default(true),
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
    taskId: text('task_id').references(() => lumyTasks.id, { onDelete: 'set null' }),
    routineId: text('routine_id').references(() => lumyRoutines.id, { onDelete: 'set null' }),
    approvalId: text('approval_id').references(() => lumyApprovals.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('lumy_inbox_created_idx').on(t.archived, t.createdAt)],
);

/** Espaces de travail Lumy (pages de contenu réutilisables, slug unique). */
export const lumySpaces = sqliteTable(
  'lumy_spaces',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    icon: text('icon').notNull().default('sparkles'),
    description: text('description').notNull().default(''),
    content: text('content').notNull().default(''),
    itemsJson: text('items_json').notNull().default('[]'),
    pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('lumy_spaces_slug_idx').on(t.slug)],
);

/** Dernières projections de Lumy ; `current` : celle affichée, remise en place au redémarrage. */
export const lumyStages = sqliteTable('lumy_stages', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  kind: text('kind').notNull(),
  sceneJson: text('scene_json').notNull(),
  liveJson: text('live_json'),
  actionsJson: text('actions_json').notNull().default('[]'),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
  current: integer('current', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** Artéfacts persistants (pages HTML, documents Markdown, images SVG) créés depuis une conversation. */
export const artifacts = sqliteTable(
  'artifacts',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    kind: text('kind', { enum: ['html', 'markdown', 'svg'] }).notNull(),
    content: text('content').notNull(),
    version: integer('version').notNull().default(1),
    /** Jeton du lien public (`/a/<jeton>`) ; null tant que l'artéfact n'est pas partagé. */
    shareToken: text('share_token'),
    sharedAt: integer('shared_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('artifacts_session_idx').on(t.sessionId),
    uniqueIndex('artifacts_share_token_idx').on(t.shareToken),
  ],
);
