import { z } from 'zod';
import { MediaRef } from './media';
import { DEFAULT_ORCHESTRATOR_CONFIG, OrchestratorConfig } from './orchestrator';
import { DEFAULT_PUSH_PREFERENCES, PushPreferences } from './push';
import {
  VoiceElevenLabsModel,
  VoiceEngine,
  VoiceId,
  VoiceInputMode,
  VoiceLanguage,
  VoiceOpenAiModel,
  WhisperModelId,
} from './voice';

export const SessionKind = z.enum(['chat', 'code']);
export type SessionKind = z.infer<typeof SessionKind>;

/**
 * Fournisseur d'agent choisi par l'utilisateur (Claude, ChatGPT, Gemini, Ollama local, OpenCode, ou DeepSeek).
 * DeepSeek est piloté par OpenCode (même binaire) avec une clé API DeepSeek rangée dans le SecretStore.
 */
export const Provider = z.enum(['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek']);
export type Provider = z.infer<typeof Provider>;

/** `fake` n'existe que pour les tests et le CLI de démonstration. */
export const Engine = z.enum(['claude', 'codex', 'agy', 'ollama', 'opencode', 'deepseek', 'fake']);
export type Engine = z.infer<typeof Engine>;

/** Capacités déclarées par chaque adaptateur ; le cœur et l'UI s'y adaptent sans rien simuler en silence. */
export const AdapterCapabilities = z.object({
  /** Approbation interactive outil par outil (ex. `canUseTool`). */
  dynamicPermissions: z.boolean(),
  /** Règles/modes statiques uniquement (sandbox, `--mode`, `permissions.allow`). */
  staticPermissionsOnly: z.boolean(),
  /** Interruption d'un tour en cours. */
  interrupt: z.boolean(),
  /** Reprise d'une session existante par identifiant moteur. */
  resume: z.boolean(),
  /** Injection de serveurs MCP depuis le registre Lumio. */
  mcpInjection: z.boolean(),
  /** Flux d'entrée en streaming persistant (sinon un processus par tour). */
  streamingInput: z.boolean(),
  /** Liste des modèles obtenue dynamiquement via une commande CLI (sinon statique/configurable). */
  dynamicModels: z.boolean(),
  /** Le mode Chat peut désactiver 100 % des outils natifs (sinon limité au mode le plus restrictif). */
  chatNoTools: z.boolean(),
  /** Changement de modèle possible entre deux tours d'une même session. */
  switchModelMidSession: z.boolean(),
  /** Compaction de la conversation à la demande (`/compact`). */
  compact: z.boolean(),
});
export type AdapterCapabilities = z.infer<typeof AdapterCapabilities>;

/** Niveau d'effort de réflexion, du plus rapide au plus poussé. */
export const Effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
export type Effort = z.infer<typeof Effort>;
export const EFFORT_ORDER: readonly Effort[] = Effort.options;

/** Catégorie d'origine d'un modèle OpenCode (abonnement Go, gratuit, API payante, autre compte). */
export const ModelTier = z.enum(['go', 'free', 'api', 'other']);
export type ModelTier = z.infer<typeof ModelTier>;

export const ProviderModelInfo = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  /** Niveaux d'effort réglables sur ce modèle (absent : pas de réglage, ou variantes séparées comme chez Gemini). */
  efforts: z.array(Effort).optional(),
  /** Groupe d'affichage dans le sélecteur (ex. « OpenCode Go », « Modèles gratuits »). */
  group: z.string().min(1).max(60).optional(),
  /** Badge court affiché en regard du modèle (ex. « Go », « Gratuit », « API »). */
  badge: z.string().min(1).max(32).optional(),
  /** Catégorie source OpenCode (filtrage instantané dans l'interface et les réglages). */
  tier: ModelTier.optional(),
});
export type ProviderModelInfo = z.infer<typeof ProviderModelInfo>;

export const ProviderAuthState = z.enum(['ok', 'not_logged_in', 'not_found', 'error']);
export type ProviderAuthState = z.infer<typeof ProviderAuthState>;

export const ProviderStatus = z.object({
  provider: Provider,
  state: ProviderAuthState,
  version: z.string().optional(),
  message: z.string().optional(),
  loginCommand: z.string(),
  capabilities: AdapterCapabilities,
  models: z.array(ProviderModelInfo),
  /** Lumio sait télécharger et installer ce fournisseur sur la machine du cœur (local ou serveur distant). */
  canInstall: z.boolean().optional(),
  /** Le fournisseur se connecte avec une clé API saisie dans Lumio (rangée dans le SecretStore du cœur). */
  needsKey: z.boolean().optional(),
  /** Une clé API est enregistrée (jamais sa valeur). */
  hasKey: z.boolean().optional(),
});
export type ProviderStatus = z.infer<typeof ProviderStatus>;

/** Progression d'une installation de fournisseur (`providers.install`), poussée au fil de l'eau. */
export const ProviderSetupProgress = z.object({
  provider: Provider,
  phase: z.enum(['start', 'download', 'verify', 'extract', 'done', 'error']),
  message: z.string(),
  /** Avancement 0..1 du téléchargement quand il est connu. */
  ratio: z.number().min(0).max(1).optional(),
});
export type ProviderSetupProgress = z.infer<typeof ProviderSetupProgress>;

export const DEFAULT_MODELS_BY_PROVIDER: Record<Provider, readonly ProviderModelInfo[]> = {
  claude: [
    { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', efforts: ['low', 'medium', 'high'] },
    { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['low', 'medium', 'high'] },
    { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  ],
  codex: [
    { id: 'gpt-5.4', label: 'GPT-5.4', efforts: ['low', 'medium', 'high'] },
    { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini', efforts: ['low', 'medium', 'high'] },
    { id: 'o3', label: 'o3', efforts: ['low', 'medium', 'high'] },
  ],
  agy: [
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
    { id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
    { id: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
    { id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' },
  ],
  ollama: [
    { id: 'llama3.2', label: 'Llama 3.2' },
    { id: 'qwen2.5-coder:7b', label: 'Qwen 2.5 Coder (7B)' },
    { id: 'mistral', label: 'Mistral' },
  ],
  opencode: [
    {
      id: 'opencode/big-pickle',
      label: 'Big Pickle',
      group: 'Modèles gratuits',
      badge: 'Gratuit',
      tier: 'free',
    },
    {
      id: 'opencode/deepseek-v4.1-flash-free',
      label: 'DeepSeek V4.1 Flash',
      efforts: ['low', 'high', 'max'],
      group: 'Modèles gratuits',
      badge: 'Gratuit',
      tier: 'free',
    },
  ],
  deepseek: [
    { id: 'deepseek/deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
    { id: 'deepseek/deepseek-flash', label: 'DeepSeek Flash' },
  ],
};

/** Liste saisie par l'utilisateur ; l'ancienne liste Claude par défaut ne compte pas (la détection prime). */
export function customModelsFor(
  provider: keyof typeof DEFAULT_MODELS_BY_PROVIDER,
  settings?: { customModels?: Partial<Record<string, readonly string[]>> | undefined },
): readonly string[] | undefined {
  const custom = settings?.customModels?.[provider];
  if (!custom?.length) return undefined;
  if (provider === 'claude') {
    const defaults = DEFAULT_MODELS_BY_PROVIDER.claude.map((m) => m.id);
    if (custom.length === defaults.length && defaults.every((id) => custom.includes(id)))
      return undefined;
  }
  return custom;
}

export const PermissionMode = z.enum(['default', 'acceptEdits', 'plan', 'auto']);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const SessionStatus = z.enum(['idle', 'working', 'waiting', 'error']);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const PermissionDecision = z.enum(['allow', 'allowAlways', 'deny']);
export type PermissionDecision = z.infer<typeof PermissionDecision>;

export const TurnReason = z.enum(['completed', 'interrupted', 'error']);
export type TurnReason = z.infer<typeof TurnReason>;

export const Id = z.string().min(1).max(200);

/** Taille maximale de la file d'une session, et de chaque message en attente. */
export const QUEUE_MAX_MESSAGES = 20;
export const QUEUE_TEXT_MAX_CHARS = 50_000;

/** Message écrit pendant un tour : le cœur l'envoie dès que le tour se termine normalement. */
export const QueuedMessage = z.object({
  id: Id,
  text: z.string(),
  /** Fichiers du projet joints via `@` (chemins relatifs). */
  attachments: z.array(z.string()),
  media: z.array(MediaRef),
  createdAt: z.number().int(),
  /** Dernier envoi refusé (ex. fichier supprimé entre-temps) : le message reste dans la file. */
  error: z.string().optional(),
});
export type QueuedMessage = z.infer<typeof QueuedMessage>;

export const SessionInfo = z.object({
  id: Id,
  kind: SessionKind,
  projectId: Id.nullable(),
  /** Chat rangé dans un projet du Chat (instructions + connaissances), sinon null. */
  chatProjectId: Id.nullable().default(null),
  title: z.string(),
  provider: Provider,
  engine: Engine,
  model: z.string().nullable(),
  /** Effort de réflexion choisi ; null = défaut du modèle. */
  effort: Effort.nullable().default(null),
  /** Surcharge par session des outils MCP (null/absent = hérite du réglage global). */
  toolsEnabled: z.boolean().nullable().optional(),
  /** Surcharge par session du navigateur intégré (null/absent = hérite du réglage global). */
  browserEnabled: z.boolean().nullable().optional(),
  /** Surcharge par session de la mémoire persistante (null/absent = hérite ; false = mode privé sans mémoire). */
  memoryEnabled: z.boolean().nullable().optional(),
  /** Mode Orchestrateur (sessions Code) : l'agent principal planifie et délègue aux modèles ouvriers configurés. */
  orchestratorEnabled: z.boolean().nullable().optional(),
  permissionMode: PermissionMode,
  cwd: z.string(),
  branch: z.string().nullable(),
  engineSessionId: z.string().nullable(),
  /** Début du dernier message (aperçu dans la liste des conversations). */
  preview: z.string().nullable(),
  /** Session archivée (masquée par défaut dans la liste), sinon null. */
  archivedAt: z.number().int().nullable(),
  /** Worktree Git isolé (chemin du dossier, branche dédiée, branche de base, horodatage de fusion). */
  worktreePath: z.string().nullable().optional(),
  worktreeBranch: z.string().nullable().optional(),
  worktreeBaseBranch: z.string().nullable().optional(),
  worktreeMergedAt: z.number().int().nullable().optional(),
  status: SessionStatus,
  /** Messages en attente, dans l'ordre d'envoi. Session au repos avec une file non vide = file en pause. */
  queue: z.array(QueuedMessage).optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type SessionInfo = z.infer<typeof SessionInfo>;

/** Projet = dossier local ; chaque session de code s'y rattache (PLAN §5). */
export const ProjectInfo = z.object({
  id: Id,
  name: z.string(),
  /** Chemin absolu validé par le core (jamais par le renderer). */
  path: z.string(),
  createdAt: z.number().int(),
  /** Charger les réglages Claude Code de l'utilisateur (CLAUDE.md, skills, hooks) : lent, désactivé par défaut. */
  /** Valeur EFFECTIVE (surcharge du projet, sinon réglage global). */
  useClaudeSettings: z.boolean(),
  /** Surcharges du projet : `inherit` = réglage global. */
  claudeSettings: z.enum(['inherit', 'on', 'off']),
  connectors: z.enum(['inherit', 'on', 'off']),
  /** Valeur EFFECTIVE : connecteurs du compte Claude chargés (sinon sessions hermétiques, `strictMcpConfig`). */
  includeConnectors: z.boolean(),
  isGit: z.boolean(),
  /** Branche courante (ou commit court en HEAD détaché). */
  branch: z.string().nullable(),
  /** Faux si le dossier a disparu depuis son ajout. */
  available: z.boolean(),
  /** Commande de vérification automatique (Kanban / file autonome), ex. `pnpm typecheck && pnpm test`. */
  verifyCommand: z.string().nullable().optional(),
  /** Parallélisme max d'agents dans la file autonome du projet (1..4). */
  maxConcurrentTasks: z.number().int().min(1).max(4).optional(),
  /** File autonome (« Overnight Queue ») active ou en pause. */
  queueActive: z.boolean().optional(),
  /** Webhook GitHub Issue configuré sur ce projet (le secret n'est jamais renvoyé). */
  kanbanWebhookConfigured: z.boolean().optional(),
});
export type ProjectInfo = z.infer<typeof ProjectInfo>;

/** Statut Git d'un fichier (PLAN §7 Phase 5). `index`/`worktree` : lettres Git brutes (`M`, `A`, `D`, `?`…). */
export const GitFileStatus = z.enum([
  'modified',
  'added',
  'deleted',
  'renamed',
  'untracked',
  'conflicted',
]);
export type GitFileStatus = z.infer<typeof GitFileStatus>;

export const GitFile = z.object({
  /** Chemin relatif au projet, séparateur `/`. */
  path: z.string(),
  /** Ancien chemin pour un renommage. */
  oldPath: z.string().optional(),
  status: GitFileStatus,
  /** Au moins une modification est indexée. */
  staged: z.boolean(),
  /** Une modification n'est pas indexée (ou fichier non suivi). */
  unstaged: z.boolean(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  binary: z.boolean(),
});
export type GitFile = z.infer<typeof GitFile>;

/** `not_repo` : proposer `git.init` ; `nested` : le dossier est dans un dépôt parent (opérations refusées). */
export const GitState = z.enum(['repo', 'not_repo', 'nested']);

/** Opération Git en cours (après un conflit) : à terminer (`git.continue`) ou à abandonner (`git.abort`). */
export const GitOperation = z.enum(['merge', 'rebase', 'cherry-pick', 'revert']);
export type GitOperation = z.infer<typeof GitOperation>;

export const GitStatus = z.object({
  state: GitState,
  branch: z.string().nullable(),
  detached: z.boolean(),
  files: z.array(GitFile),
  /** Plus de fichiers que la limite : la liste est tronquée. */
  truncated: z.boolean(),
  /** Branche distante suivie (`origin/main`), `null` si aucune. */
  upstream: z.string().nullable().optional(),
  /** Commits locaux pas encore poussés / commits distants pas encore tirés (dernier `fetch`). */
  ahead: z.number().int().nonnegative().optional(),
  behind: z.number().int().nonnegative().optional(),
  operation: GitOperation.nullable().optional(),
});
export type GitStatus = z.infer<typeof GitStatus>;

/** Nom de branche ou référence fourni par le client (revalidé par le cœur : `validateBranchName`). */
export const GitRefName = z.string().min(1).max(250);
/** Identifiant de commit (hexadécimal, abrégé ou complet). */
export const GitHash = z.string().regex(/^[0-9a-f]{4,64}$/i, 'Identifiant de commit invalide');

export const GitBranch = z.object({
  /** Nom court : `main`, ou `origin/main` pour une branche distante. */
  name: z.string(),
  remote: z.boolean(),
  current: z.boolean(),
  commit: z.string(),
  subject: z.string(),
  /** Date du dernier commit (ms epoch). */
  date: z.number().int().nonnegative(),
  upstream: z.string().nullable(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  /** La branche suivie n'existe plus sur le serveur. */
  gone: z.boolean(),
});
export type GitBranch = z.infer<typeof GitBranch>;

export const GitRemote = z.object({
  name: z.string(),
  /** Adresse de récupération, sans identifiants (`https://jeton@…` est masqué). */
  url: z.string(),
});
export type GitRemote = z.infer<typeof GitRemote>;

export const GitBranches = z.object({
  branches: z.array(GitBranch),
  remotes: z.array(GitRemote),
});
export type GitBranches = z.infer<typeof GitBranches>;

export const GitCommit = z.object({
  hash: z.string(),
  short: z.string(),
  parents: z.array(z.string()),
  author: z.string(),
  email: z.string(),
  /** Date d'auteur (ms epoch). */
  date: z.number().int().nonnegative(),
  /** Références qui pointent sur ce commit (`HEAD -> main`, `origin/main`, `tag: v1`). */
  refs: z.array(z.string()),
  subject: z.string(),
});
export type GitCommit = z.infer<typeof GitCommit>;

export const GitCommitFile = z.object({
  path: z.string(),
  oldPath: z.string().optional(),
  status: z.enum(['modified', 'added', 'deleted', 'renamed']),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  binary: z.boolean(),
});
export type GitCommitFile = z.infer<typeof GitCommitFile>;

export const GitCommitDetail = GitCommit.extend({
  /** Message complet (sujet + corps). */
  message: z.string(),
  files: z.array(GitCommitFile),
  /** Diff du commit (par rapport à son premier parent). */
  diff: z.object({ text: z.string(), binary: z.boolean(), tooLarge: z.boolean() }),
});
export type GitCommitDetail = z.infer<typeof GitCommitDetail>;

export const GitStash = z.object({
  /** Position dans la pile (`stash@{index}`). */
  index: z.number().int().nonnegative(),
  message: z.string(),
  date: z.number().int().nonnegative(),
});
export type GitStash = z.infer<typeof GitStash>;

export const GitDiff = z.object({
  path: z.string().optional(),
  /** Diff unifié (format `git diff`) ; vide si `binary` ou `tooLarge`. */
  text: z.string(),
  binary: z.boolean(),
  /** « Diff trop volumineux » : le texte n'est pas envoyé. */
  tooLarge: z.boolean(),
});
export type GitDiff = z.infer<typeof GitDiff>;

export const TerminalInfo = z.object({
  id: Id,
  projectId: Id,
  title: z.string(),
  /** Historique récent (tampon borné) pour rejouer l'écran après un rechargement. */
  history: z.string(),
  exited: z.boolean(),
  exitCode: z.number().int().nullable(),
});
export type TerminalInfo = z.infer<typeof TerminalInfo>;

// ───────────────────────── MCP (Phase 6) ─────────────────────────

export const McpTransport = z.enum(['stdio', 'http', 'sse']);
export type McpTransport = z.infer<typeof McpTransport>;

/** Nom d'un serveur : devient le préfixe des outils (`mcp__<nom>__<outil>`), donc restreint. */
export const McpName = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,40}$/, 'Lettres, chiffres, _ et - (40 max)');
export const McpEnvName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/, 'Nom de variable invalide');
export const McpHeaderName = z
  .string()
  .regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/, "Nom d'en-tête invalide");
/** Valeur sensible (variable ou en-tête) : jamais relue ni renvoyée par le core. */
export const McpSecretValue = z
  .string()
  .min(1, 'Valeur vide')
  .max(8192)
  .refine((v) => !/[\0\r\n]/.test(v), 'Saut de ligne ou octet nul interdit');

export const McpToolInfo = z.object({ name: z.string(), description: z.string() });
export type McpToolInfo = z.infer<typeof McpToolInfo>;

export const McpTestResult = z.object({
  ok: z.boolean(),
  /** Durée de la connexion + listage des outils (ms). */
  ms: z.number().int().nonnegative(),
  tools: z.array(McpToolInfo),
  /** Message clair et actionnable (déjà expurgé des secrets). */
  error: z.string().optional(),
  at: z.number().int(),
});
export type McpTestResult = z.infer<typeof McpTestResult>;

/** Fiche d'un serveur envoyée au renderer : noms de variables/en-têtes seulement, JAMAIS de valeurs. */
export const McpServerInfo = z.object({
  id: Id,
  name: z.string(),
  description: z.string(),
  transport: McpTransport,
  command: z.string().nullable(),
  args: z.array(z.string()),
  url: z.string().nullable(),
  envKeys: z.array(z.string()),
  headerKeys: z.array(z.string()),
  enabled: z.boolean(),
  enabledGlobal: z.boolean(),
  bindings: z.array(z.object({ projectId: Id, enabled: z.boolean() })),
  createdAt: z.number().int(),
  lastTest: McpTestResult.nullable(),
});
export type McpServerInfo = z.infer<typeof McpServerInfo>;

/** Entrée d'un aperçu d'import : noms seulement ; les valeurs restent dans le core. */
export const McpImportItem = z.object({
  name: z.string(),
  transport: McpTransport,
  command: z.string().nullable(),
  args: z.array(z.string()),
  url: z.string().nullable(),
  envKeys: z.array(z.string()),
  headerKeys: z.array(z.string()),
  /** `name` : un serveur du même nom existe ; `identical` : même configuration ; null : nouveau. */
  duplicate: z.enum(['name', 'identical']).nullable(),
  /** Entrée inutilisable (type inconnu, commande absente…). */
  invalid: z.string().nullable(),
});
export type McpImportItem = z.infer<typeof McpImportItem>;

export const McpServerStatusName = z.enum([
  'connected',
  'failed',
  'needs-auth',
  'pending',
  'disabled',
  'skipped',
]);

// ───────────────────────── Réglages et état de connexion (Phase 7) ─────────────────────────

export const EnabledProviders = z.object({
  claude: z.boolean(),
  codex: z.boolean(),
  agy: z.boolean(),
  ollama: z.boolean().default(true),
  opencode: z.boolean().default(true),
  deepseek: z.boolean().default(true),
});

export const CustomModelsByProvider = z.object({
  claude: z.array(z.string().min(1).max(120)).max(50),
  codex: z.array(z.string().min(1).max(120)).max(50),
  agy: z.array(z.string().min(1).max(120)).max(50),
  ollama: z.array(z.string().min(1).max(120)).max(50).default([]),
  opencode: z.array(z.string().min(1).max(120)).max(50).default([]),
  deepseek: z.array(z.string().min(1).max(120)).max(50).default([]),
});

/** Catégories de modèles OpenCode affichées dans les sélecteurs (Go et gratuits par défaut). */
export const OpencodeModelFilter = z.object({
  /** Modèles inclus dans l'abonnement OpenCode Go (`opencode-go/*`). */
  go: z.boolean().default(true),
  /** Modèles gratuits sans facturation au jeton (`cost = 0`). */
  free: z.boolean().default(true),
  /** Modèles payants à l'usage de l'API OpenCode Console (`opencode/*`, coût > 0). */
  api: z.boolean().default(false),
  /** Modèles d'autres fournisseurs connectés dans OpenCode (`anthropic/*`, `openai/*`, `openrouter/*`…). */
  other: z.boolean().default(false),
});
export type OpencodeModelFilter = z.infer<typeof OpencodeModelFilter>;

export const OllamaUrl = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL Ollama http(s) invalide');

export const ThemeId = z.enum([
  'system',
  'neon',
  'mocha',
  'cyber',
  'aurora',
  'forest',
  'ocean',
  'sunset',
  'monochrome',
  'retro',
  'contrast-dark',
  'editorial',
  'paper',
  'pastel',
  'matcha',
  'contrast-light',
]);
export type ThemeId = z.infer<typeof ThemeId>;

/** Importance d'une annonce vocale de Lumy : `high` = validation ou échec, `low` = simple information. */
export const LumySpeechImportance = z.enum(['low', 'medium', 'high']);
export type LumySpeechImportance = z.infer<typeof LumySpeechImportance>;

const ClockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Heure attendue au format HH:MM');
export const LumyPresenceSettings = z.object({
  /** Orbe flottante sur tous les écrans (toujours visible tant que la voix est active). */
  floatingOrb: z.boolean(),
  /** Lumy prend la parole d'elle-même. */
  speech: z.boolean(),
  /** Importance minimale pour parler. */
  minImportance: LumySpeechImportance,
  /** Heures de silence (heure locale du cœur, peuvent passer minuit) : aucune annonce vocale. */
  quietHours: z.boolean(),
  quietStart: ClockTime,
  quietEnd: ClockTime,
  /** Événements de Lumio auxquels Lumy réagit (absents des réglages enregistrés avant leur ajout). */
  watchSessions: z.boolean().default(true),
  watchCi: z.boolean().default(true),
  watchQuota: z.boolean().default(true),
  /** Ouvre le micro quelques secondes après une question de Lumy, même hors conversation vocale. */
  autoListen: z.boolean().default(false),
});
export type LumyPresenceSettings = z.infer<typeof LumyPresenceSettings>;
export const DEFAULT_LUMY_PRESENCE: LumyPresenceSettings = {
  floatingOrb: true,
  speech: true,
  minImportance: 'medium',
  quietHours: true,
  quietStart: '22:00',
  quietEnd: '08:00',
  watchSessions: true,
  watchCi: true,
  watchQuota: true,
  autoListen: false,
};

/** Réglages du superviseur (globaux, dans `AppSettings.lumyKanban`). */
export const LumyKanbanSettings = z.object({
  /** Lumy cadre les idées et lance les tâches d'elle-même. */
  enabled: z.boolean(),
  /** Abonnements que Lumy peut utiliser : le code du projet leur est envoyé. */
  providers: z.array(Provider).max(6),
  /** Quota hebdomadaire (ou mensuel) gardé pour l'utilisateur, en % : à ce niveau, plus rien de nouveau. */
  weeklyReserve: z.number().int().min(0).max(90),
  /** Même garde-fou sur la fenêtre de 5 heures. */
  sessionReserve: z.number().int().min(0).max(90),
  /** Utiliser jusqu'à 100 % des quotas disponibles (aucune réserve ni marge par taille). */
  useAllQuota: z.boolean().default(false),
  /** Agents lancés en même temps, tous projets confondus. */
  maxParallel: z.number().int().min(1).max(4),
  /** Lumy décide seule et fusionne les tâches contrôlées dans la branche de base ; sinon elles attendent dans « À relire ». */
  autoMerge: z.boolean(),
  /** Champ libre : Lumy agit comme l'utilisateur (tranche même les grosses tâches, approuve plans/permissions, relance plus et fusionne). */
  fullAutonomy: z.boolean().default(false),
  /** Instructions libres données par l'utilisateur à Lumy (cadrage, agents et relecture). */
  instructions: z.string().max(4_000).default(''),
  /** Projets où Lumy ne lance rien. */
  pausedProjects: z.array(Id).max(500),
});
export type LumyKanbanSettings = z.infer<typeof LumyKanbanSettings>;
export const DEFAULT_LUMY_KANBAN: LumyKanbanSettings = {
  enabled: false,
  providers: ['claude', 'codex', 'agy'],
  weeklyReserve: 20,
  sessionReserve: 15,
  useAllQuota: false,
  maxParallel: 2,
  autoMerge: false,
  fullAutonomy: false,
  instructions: '',
  pausedProjects: [],
};

export const AppSettings = z.object({
  defaultModel: z.string(),
  defaultPermissionMode: PermissionMode,
  /** Défaut global : charger les réglages Claude Code de l'utilisateur (CLAUDE.md, skills, hooks). */
  useClaudeSettings: z.boolean(),
  /** Défaut global : inclure les connecteurs du compte Claude (sinon seuls les serveurs du registre Lumio). */
  includeAccountConnectors: z.boolean(),
  /** Fournisseur et modèle par défaut pour les nouvelles conversations Chat. */
  defaultChatProvider: Provider,
  defaultChatModel: z.string(),
  /** Effort par défaut des nouvelles conversations Chat (null = défaut du modèle). */
  defaultChatEffort: Effort.nullable().default(null),
  /** Fournisseur et modèle par défaut pour les nouvelles sessions Code. */
  defaultCodeProvider: Provider,
  defaultCodeModel: z.string(),
  /** Effort par défaut des nouvelles sessions Code (null = défaut du modèle). */
  defaultCodeEffort: Effort.nullable().default(null),
  /** Fournisseurs activés dans l'interface. */
  enabledProviders: EnabledProviders,
  /**
   * Relais automatique de la file Kanban quand un abonnement est épuisé, dans l'ordre d'essai. Vide (défaut) : la
   * tâche attend la remise à zéro. Choix explicite, car le code du projet est alors envoyé à un autre fournisseur.
   */
  quotaRelayProviders: z.array(Provider).max(6).default([]),
  /** Listes de modèles configurables par fournisseur (utilisées quand la liste est statique). */
  customModels: CustomModelsByProvider,
  /** Catégories de modèles visibles pour OpenCode (Go et gratuits par défaut ; API payante masquée). */
  opencodeModels: OpencodeModelFilter.default({
    go: true,
    free: true,
    api: false,
    other: false,
  }),
  /** Adresse du serveur Ollama local (uniquement sur ce PC, ignoré en mode --server). */
  ollamaUrl: OllamaUrl,
  /** Navigateur intégré proposé à l'agent (MCP `lumio_browser`) dans les sessions de code. */
  browserForAgent: z.boolean(),
  /** Le Chat a accès aux serveurs MCP activés (portée globale) et au navigateur intégré. */
  chatTools: z.boolean(),
  /**
   * Économie de tokens : seuls les skills cochés dans la page Skills sont proposés à l'agent (la liste complète
   * des skills de Claude Code coûte ~2 400 tokens au premier tour de chaque session de code).
   */
  skillFilter: z.boolean(),
  /**
   * Compaction automatique lorsque le contexte d'une session atteint cette part de la fenêtre (0 = désactivée ;
   * ex. 0.7 = 70 %). Fonctionne sur tous les fournisseurs (natif sur Claude, synthétique sur les autres).
   */
  autoCompactRatio: z.number().min(0).max(0.95).default(0),
  /**
   * Mémoire persistante : faits durables (préférences, décisions) retenus d'une conversation à l'autre et
   * injectés dynamiquement au démarrage d'une session ; l'IA les gère via le MCP `lumio_memory`.
   */
  memoryEnabled: z.boolean().default(true),
  /** Extraction automatique transparente (façon ChatGPT) des faits durables en fin de session / compaction. */
  memoryAutoExtract: z.boolean().default(true),
  /** Embeddings locaux multilingues (Model2Vec int8, ~55 Mo RAM) pour la recherche sémantique FR/EN. */
  memoryLocalEmbeddings: z.boolean().default(true),
  /** Budget maximal du bloc mémoire injecté au démarrage d'une session (en caractères, ≈ 600 tokens par défaut). */
  memoryContextBudgetChars: z.number().int().min(600).max(6000).default(2400),
  /** Thème visuel de l'interface (`system` suit la préférence clair/sombre du système). */
  theme: ThemeId,
  /** Voix sélectionnée pour Lumio (ex. `supertonic:F1`, `fr_FR-siwis-medium` ou `system:...`). */
  voiceId: VoiceId.default('supertonic:F1'),
  /** Moteur de synthèse vocale. */
  voiceEngine: VoiceEngine.default('supertonic'),
  /** Nombre d'étapes de débruitage Supertonic (2 à 16). */
  voiceSupertonicSteps: z.number().int().min(2).max(16).default(5),
  /** Modèle OpenAI TTS. */
  voiceOpenAiModel: VoiceOpenAiModel.default('gpt-4o-mini-tts'),
  /** Instructions de style pour OpenAI TTS. */
  voiceOpenAiInstructions: z
    .string()
    .max(400)
    .default('Parle en français naturel, chaleureux, fluide et conversationnel, avec un rythme posé.'),
  /** Modèle ElevenLabs TTS. */
  voiceElevenLabsModel: VoiceElevenLabsModel.default('eleven_flash_v2_5'),
  /** Identifiant de voix ElevenLabs personnalisé. */
  voiceElevenLabsCustomId: z.string().max(120).default(''),
  /** URL de base du serveur TTS compatible OpenAI. */
  voiceCompatUrl: z.string().max(300).default('http://127.0.0.1:8880/v1'),
  /** Modèle du serveur TTS compatible OpenAI. */
  voiceCompatModel: z.string().max(120).default('kokoro'),
  /** Voix du serveur TTS compatible OpenAI. */
  voiceCompatVoice: z.string().max(120).default('ff_siwis'),
  /** Vitesse de lecture de la voix (0.6 à 1.6 ; 1 = normale). */
  voiceSpeed: z.number().min(0.6).max(1.6).default(1),
  /** Lire automatiquement les réponses dans le Chat texte. */
  voiceAutoSpeak: z.boolean().default(false),
  /** Mode micro du Chat vocal : Appuyer pour parler (`ptt`) ou Mains-libres (`vad`). */
  voiceInputMode: VoiceInputMode.default('vad'),
  /** Langue de reconnaissance vocale (`auto`, `fr`, `en`). */
  voiceLanguage: VoiceLanguage.default('fr'),
  /** Modèle whisper.cpp local utilisé pour transcrire la voix. */
  voiceSttModel: WhisperModelId.default('small'),
  /** Identifiant du microphone préféré (chaîne vide = micro par défaut du système). */
  voiceMicDeviceId: z.string().max(200).default(''),
  /** En mode Chat vocal, demander des réponses concises et adaptées à l'oral. */
  voiceConcisePrompt: z.boolean().default(true),
  /** Notifications (push et in-app) : interrupteur par type d'événement. */
  notifications: PushPreferences.default(DEFAULT_PUSH_PREFERENCES),
  /** Présence de Lumy hors de son onglet : orbe flottante et prise de parole spontanée. */
  lumyPresence: LumyPresenceSettings.default(DEFAULT_LUMY_PRESENCE),
  /** Lumy peut agir sur le PC Windows où tourne le cœur (applications, son, fenêtres…), selon son autonomie. */
  lumyPcControl: z.boolean().default(true),
  /** Supervision du Kanban par Lumy : quotas gardés en réserve, abonnements utilisables, fusion automatique. */
  lumyKanban: LumyKanbanSettings.default(DEFAULT_LUMY_KANBAN),
  /** Mode Orchestrateur : pool de modèles ouvriers, parallélisme et permissions des sous-agents. */
  orchestrator: OrchestratorConfig.default(DEFAULT_ORCHESTRATOR_CONFIG),
});
export type AppSettings = z.infer<typeof AppSettings>;

type SettingsPatchShape = {
  [K in keyof typeof AppSettings.shape]: z.ZodOptional<
    (typeof AppSettings.shape)[K] extends z.ZodDefault<infer Inner>
      ? Inner
      : (typeof AppSettings.shape)[K]
  >;
};
/**
 * Modification partielle des réglages. Les valeurs par défaut sont retirées : avec un simple `partial()`, zod
 * remplirait les champs absents et chaque modification réinitialiserait les autres réglages.
 */
export const AppSettingsPatch = z
  .object(
    Object.fromEntries(
      Object.entries(AppSettings.shape).map(([key, field]) => [
        key,
        (field instanceof z.ZodDefault ? (field.unwrap() as z.ZodType) : field).optional(),
      ]),
    ) as unknown as SettingsPatchShape,
  )
  .strict();

export const DEFAULT_SETTINGS: AppSettings = {
  defaultModel: 'claude-sonnet-5-5',
  defaultPermissionMode: 'default',
  useClaudeSettings: false,
  includeAccountConnectors: false,
  defaultChatProvider: 'claude',
  defaultChatModel: 'claude-sonnet-5-5',
  defaultChatEffort: null,
  defaultCodeProvider: 'claude',
  defaultCodeModel: 'claude-sonnet-5-5',
  defaultCodeEffort: null,
  enabledProviders: {
    claude: true,
    codex: true,
    agy: true,
    ollama: true,
    opencode: true,
    deepseek: true,
  },
  quotaRelayProviders: [],
  customModels: {
    claude: DEFAULT_MODELS_BY_PROVIDER.claude.map((m) => m.id),
    codex: DEFAULT_MODELS_BY_PROVIDER.codex.map((m) => m.id),
    agy: DEFAULT_MODELS_BY_PROVIDER.agy.map((m) => m.id),
    ollama: [],
    opencode: [],
    deepseek: [],
  },
  opencodeModels: {
    go: true,
    free: true,
    api: false,
    other: false,
  },
  ollamaUrl: 'http://127.0.0.1:11434',
  browserForAgent: true,
  chatTools: true,
  skillFilter: true,
  autoCompactRatio: 0,
  memoryEnabled: true,
  memoryAutoExtract: true,
  memoryLocalEmbeddings: true,
  memoryContextBudgetChars: 2400,
  theme: 'neon',
  voiceId: 'supertonic:F1',
  voiceEngine: 'supertonic',
  voiceSupertonicSteps: 5,
  voiceOpenAiModel: 'gpt-4o-mini-tts',
  voiceOpenAiInstructions:
    'Parle en français naturel, chaleureux, fluide et conversationnel, avec un rythme posé.',
  voiceElevenLabsModel: 'eleven_flash_v2_5',
  voiceElevenLabsCustomId: '',
  voiceCompatUrl: 'http://127.0.0.1:8880/v1',
  voiceCompatModel: 'kokoro',
  voiceCompatVoice: 'ff_siwis',
  voiceSpeed: 1,
  voiceAutoSpeak: false,
  voiceInputMode: 'vad',
  voiceLanguage: 'fr',
  voiceSttModel: 'small',
  voiceMicDeviceId: '',
  voiceConcisePrompt: true,
  notifications: DEFAULT_PUSH_PREFERENCES,
  lumyPresence: DEFAULT_LUMY_PRESENCE,
  lumyPcControl: true,
  lumyKanban: DEFAULT_LUMY_KANBAN,
  orchestrator: DEFAULT_ORCHESTRATOR_CONFIG,
};

/** Constaté en lançant le binaire officiel de Claude Code ; Lumio ne lit ni ne garde aucun identifiant. */
export const ClaudeCheck = z.object({
  state: z.enum(['ok', 'not_logged_in', 'not_found', 'error']),
  version: z.string().optional(),
  message: z.string().optional(),
});
export type ClaudeCheck = z.infer<typeof ClaudeCheck>;

export const CoreInfo = z.object({
  version: z.string(),
  protocol: z.number().int(),
  engine: z.string(),
  node: z.string(),
  platform: z.string(),
  sessions: z.number().int().nonnegative(),
  projects: z.number().int().nonnegative(),
  mcpServers: z.number().int().nonnegative(),
});
export type CoreInfo = z.infer<typeof CoreInfo>;

/** Terminal « accueil » : dossier personnel choisi par le core (jamais par le client). */
export const HOME_TERMINAL_ID = '__home__';

/** État de la mise à jour automatique, diffusé par le processus principal à l'interface (jamais via le core). */
export type UpdateState =
  | { state: 'unsupported' }
  | { state: 'idle'; checkedAt?: number }
  | { state: 'checking' }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string; checkedAt?: number };

/** Snapshot Git léger pris avant un tour d'agent pour permettre le retour arrière (rewind). */
export const CheckpointInfo = z.object({
  id: Id,
  sessionId: Id,
  projectId: Id.nullable(),
  /** Dernier `seq` d'événement avant ce tour (`-1` avant le tout premier message `seq = 0`). */
  eventSeq: z.number().int().min(-1),
  gitRef: z.string().min(1),
  label: z.string(),
  createdAt: z.number().int(),
});
export type CheckpointInfo = z.infer<typeof CheckpointInfo>;

/** État d'une branche de worktree associée à une session de code. */
export const WorktreeBranchStatus = z.object({
  sessionId: Id,
  sessionTitle: z.string(),
  branch: z.string(),
  baseBranch: z.string(),
  worktreePath: z.string(),
  aheadCount: z.number().int().nonnegative(),
  dirtyCount: z.number().int().nonnegative(),
  status: SessionStatus,
});
export type WorktreeBranchStatus = z.infer<typeof WorktreeBranchStatus>;

/** Demande de fusion groupée proposée quand le dernier agent actif sur un projet a terminé. */
export const WorktreeMergePrompt = z.object({
  projectId: Id,
  projectName: z.string(),
  targetBranch: z.string(),
  branches: z.array(WorktreeBranchStatus),
});
export type WorktreeMergePrompt = z.infer<typeof WorktreeMergePrompt>;

/** Résultat d'une fusion groupée des branches de worktrees vers la branche cible. */
export const WorktreeMergeResult = z.object({
  projectId: Id,
  targetBranch: z.string(),
  merged: z.array(
    z.object({
      sessionId: Id,
      branch: z.string(),
      commits: z.number().int().nonnegative(),
    }),
  ),
  conflicts: z.array(
    z.object({
      sessionId: Id,
      branch: z.string(),
      message: z.string(),
    }),
  ),
  skipped: z.array(
    z.object({
      sessionId: Id,
      branch: z.string(),
      reason: z.string(),
    }),
  ),
});
export type WorktreeMergeResult = z.infer<typeof WorktreeMergeResult>;
