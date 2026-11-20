import { z } from 'zod';
import { Engine, Id, PermissionDecision, PermissionMode, SessionKind } from './common';

/** Une commande = `{ id, type, ...params }` ; `id` sert à corréler la réponse. */
function cmd<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.object({ id: Id, type: z.literal(type), ...shape }).strict();
}

const sessionId = { sessionId: Id };
const projectRef = { projectId: Id };
/** Chemin relatif au projet (validé de nouveau par le core : pas de `..`, pas d'absolu, pas de lien sortant). */
const RelPath = z.string().min(1).max(4096);
const McpTransport = z.enum(['stdio', 'http']);
const McpServerInput = z.object({
  name: z.string().min(1),
  transport: McpTransport,
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  url: z.string().optional(),
  /** Noms des variables seulement : les valeurs vivent dans le SecretStore, jamais en base. */
  envKeys: z.array(z.string()).optional(),
  enabledGlobal: z.boolean().optional(),
});

/** Commandes client → core (PLAN §6). `mcp.*` est validée mais pas encore implémentée (Phase 6). */
export const clientCommands = [
  cmd('session.create', {
    kind: SessionKind,
    engine: Engine.default('claude'),
    /** Obligatoire pour `code` ; pour `chat`, le core crée un dossier de travail isolé. */
    cwd: z.string().min(1).optional(),
    title: z.string().optional(),
    projectId: Id.optional(),
    model: z.string().optional(),
    permissionMode: PermissionMode.default('default'),
  }),
  cmd('session.send', {
    ...sessionId,
    text: z.string().min(1),
    /** Fichiers du projet (chemins relatifs) joints via `@` ; validés par le core. */
    attachments: z.array(z.string().min(1)).max(20).optional(),
  }),
  cmd('session.interrupt', sessionId),
  cmd('session.setMode', { ...sessionId, mode: PermissionMode }),
  cmd('session.setModel', { ...sessionId, model: z.string().min(1) }),
  cmd('permission.respond', {
    ...sessionId,
    requestId: Id,
    decision: PermissionDecision,
    message: z.string().optional(),
  }),
  cmd('session.list', {}),
  cmd('session.get', { ...sessionId, afterSeq: z.number().int().nonnegative().optional() }),
  cmd('session.rename', { ...sessionId, title: z.string().min(1) }),
  cmd('session.delete', sessionId),
  /** Ajouts Phase 2 (cycle de vie, voir docs) : reprise explicite et fermeture de l'adaptateur. */
  cmd('session.resume', sessionId),
  cmd('session.close', sessionId),
  cmd('session.archive', sessionId),
  cmd('session.unarchive', sessionId),
  cmd('project.add', { path: z.string().min(1), name: z.string().min(1).optional() }),
  cmd('project.list', {}),
  cmd('project.update', {
    projectId: Id,
    name: z.string().min(1).optional(),
    useClaudeSettings: z.boolean().optional(),
  }),
  /** Supprime le projet ET ses sessions (les fichiers du dossier ne sont jamais touchés). */
  cmd('project.remove', { projectId: Id }),
  /** Auto-complétion des chemins pour `@` : fichiers du projet filtrés par `query`. */
  cmd('project.files', {
    projectId: Id,
    query: z.string().max(200).default(''),
    limit: z.number().int().min(1).max(100).default(30),
  }),
  /** Git (Phase 5) : exécuté par le core dans le dossier du projet, jamais par le renderer. Aucune commande destructive. */
  cmd('git.status', projectRef),
  cmd('git.diff', { ...projectRef, path: RelPath.optional() }),
  cmd('git.stage', { ...projectRef, paths: z.array(RelPath).min(1).max(500) }),
  cmd('git.unstage', { ...projectRef, paths: z.array(RelPath).min(1).max(500) }),
  cmd('git.commit', { ...projectRef, message: z.string().max(20_000) }),
  /** Jamais déclenché automatiquement : seulement sur demande explicite de l'utilisateur. */
  cmd('git.init', projectRef),
  cmd('git.suggestMessage', projectRef),
  /** Terminal (Phase 5) : ni cwd ni shell dans les messages — le core impose le dossier du projet. */
  cmd('terminal.open', {
    ...projectRef,
    cols: z.number().int().min(1).max(1000),
    rows: z.number().int().min(1).max(1000),
  }),
  cmd('terminal.write', { terminalId: Id, data: z.string().max(1_000_000) }),
  cmd('terminal.resize', {
    terminalId: Id,
    cols: z.number().int().min(1).max(1000),
    rows: z.number().int().min(1).max(1000),
  }),
  cmd('terminal.close', { terminalId: Id }),
  cmd('terminal.list', projectRef),
  cmd('mcp.list', {}),
  cmd('mcp.add', { server: McpServerInput }),
  cmd('mcp.update', { serverId: Id, server: McpServerInput.partial() }),
  cmd('mcp.remove', { serverId: Id }),
  cmd('mcp.test', { serverId: Id }),
  cmd('mcp.bind', {
    serverId: Id,
    projectId: Id.optional(),
    sessionId: Id.optional(),
    enabled: z.boolean(),
  }),
] as const;

export const ClientMessageSchema = z.discriminatedUnion('type', [...clientCommands]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;
export type CommandType = ClientMessage['type'];
export type CommandOf<T extends CommandType> = Extract<ClientMessage, { type: T }>;
