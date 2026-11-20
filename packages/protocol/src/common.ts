import { z } from 'zod';

export const SessionKind = z.enum(['chat', 'code']);
export type SessionKind = z.infer<typeof SessionKind>;

/** `fake` n'existe que pour les tests et le CLI de démonstration. */
export const Engine = z.enum(['claude', 'fake']);
export type Engine = z.infer<typeof Engine>;

export const PermissionMode = z.enum(['default', 'acceptEdits', 'plan']);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const SessionStatus = z.enum(['idle', 'working', 'waiting', 'error']);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const PermissionDecision = z.enum(['allow', 'allowAlways', 'deny']);
export type PermissionDecision = z.infer<typeof PermissionDecision>;

export const TurnReason = z.enum(['completed', 'interrupted', 'error']);
export type TurnReason = z.infer<typeof TurnReason>;

export const Id = z.string().min(1).max(200);

export const SessionInfo = z.object({
  id: Id,
  kind: SessionKind,
  projectId: Id.nullable(),
  title: z.string(),
  engine: Engine,
  model: z.string().nullable(),
  permissionMode: PermissionMode,
  cwd: z.string(),
  branch: z.string().nullable(),
  engineSessionId: z.string().nullable(),
  /** Début du dernier message (aperçu dans la liste des conversations). */
  preview: z.string().nullable(),
  /** Session archivée (masquée par défaut dans la liste), sinon null. */
  archivedAt: z.number().int().nullable(),
  status: SessionStatus,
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
  useClaudeSettings: z.boolean(),
  isGit: z.boolean(),
  /** Branche courante (ou commit court en HEAD détaché). */
  branch: z.string().nullable(),
  /** Faux si le dossier a disparu depuis son ajout. */
  available: z.boolean(),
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

export const GitStatus = z.object({
  state: GitState,
  branch: z.string().nullable(),
  detached: z.boolean(),
  files: z.array(GitFile),
  /** Plus de fichiers que la limite : la liste est tronquée. */
  truncated: z.boolean(),
});
export type GitStatus = z.infer<typeof GitStatus>;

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
