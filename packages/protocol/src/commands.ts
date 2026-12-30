import { z } from 'zod';
import {
  Effort,
  Engine,
  GitHash,
  GitRefName,
  Id,
  McpEnvName,
  McpHeaderName,
  McpName,
  McpSecretValue,
  AppSettingsPatch,
  PermissionDecision,
  PermissionMode,
  Provider,
  QUEUE_TEXT_MAX_CHARS,
  SessionKind,
} from './common';
import { BrowserUrl } from './browser';
import { RemoteHostInput, RemoteHostPatch } from './remote';
import { SkillDraft, SkillName } from './skills';
import { AgentDraft, AgentPatch } from './agents';
import { KanbanColumn, KanbanPriority, KanbanTaskPatch, KanbanTaskSource } from './kanban';
import { CronExpr } from './agents';
import {
  LumyCaptureImage,
  LumyProfilePatch,
  LumyRoutineDraft,
  LumyRoutinePatch,
  LumySpaceDraft,
  LumyStageLive,
  LumyTaskDraft,
} from './lumy';
import { WorkflowDraft, WorkflowPatch } from './workflows';
import {
  MEMORY_IMPORT_MAX,
  MemoryCategory,
  MemoryContent,
  MemoryImportItem,
  MemoryPatch,
  MemoryScope,
} from './memory';
import {
  ChatProjectDescription,
  ChatProjectDocContent,
  ChatProjectDocName,
  ChatProjectName,
  ChatProjectPatch,
} from './chat-projects';
import { MEDIA_BASE64_SCHEMA, MEDIA_MAX_PER_MESSAGE, MediaId, MediaName, MediaType } from './media';
import {
  VOICE_AUDIO_BASE64_MAX_CHARS,
  VOICE_TTS_MAX_CHARS,
  VoiceApiKeyProvider,
  VoiceDownloadTarget,
  VoiceEngine,
  VoiceId,
  VoiceLanguage,
  VoiceRemoveTarget,
  WhisperModelId,
} from './voice';

/** Une commande = `{ id, type, ...params }` ; `id` sert à corréler la réponse. */
function cmd<T extends string, S extends z.ZodRawShape>(type: T, shape: S) {
  return z.object({ id: Id, type: z.literal(type), ...shape }).strict();
}

const sessionId = { sessionId: Id };
const projectRef = { projectId: Id };
/** Chemin relatif au projet (validé de nouveau par le core : pas de `..`, pas d'absolu, pas de lien sortant). */
const RelPath = z.string().min(1).max(4096);

const mcpBase = {
  name: McpName,
  description: z.string().max(500).default(''),
  enabled: z.boolean().default(true),
  enabledGlobal: z.boolean().default(false),
};
const noLineBreak = (v: string) => !/[\0\r\n]/.test(v);
const McpUrl = z
  .string()
  .max(2048)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL http(s) invalide');
const McpCommand = z.string().min(1).max(1024).refine(noLineBreak, 'Commande invalide');
const McpArgs = z
  .array(
    z
      .string()
      .max(4096)
      .refine((v) => !v.includes('\0')),
  )
  .max(100);

/** Valeurs d'env / en-têtes : transmises UNE fois, rangées dans le SecretStore, jamais renvoyées. */
export const McpServerInput = z.discriminatedUnion('transport', [
  z
    .object({
      ...mcpBase,
      transport: z.literal('stdio'),
      command: McpCommand,
      args: McpArgs.default([]),
      env: z.record(McpEnvName, McpSecretValue).default({}),
    })
    .strict(),
  z
    .object({
      ...mcpBase,
      transport: z.literal('http'),
      url: McpUrl,
      headers: z.record(McpHeaderName, McpSecretValue).default({}),
    })
    .strict(),
  z
    .object({
      ...mcpBase,
      transport: z.literal('sse'),
      url: McpUrl,
      headers: z.record(McpHeaderName, McpSecretValue).default({}),
    })
    .strict(),
]);
export type McpServerInput = z.infer<typeof McpServerInput>;

/** Modification partielle (le transport ne change pas : supprimer puis recréer). */
export const McpServerPatch = z
  .object({
    name: McpName.optional(),
    description: z.string().max(500).optional(),
    enabled: z.boolean().optional(),
    enabledGlobal: z.boolean().optional(),
    command: McpCommand.optional(),
    args: McpArgs.optional(),
    url: McpUrl.optional(),
    env: z.record(McpEnvName, McpSecretValue).optional(),
    unsetEnv: z.array(McpEnvName).max(100).optional(),
    headers: z.record(McpHeaderName, McpSecretValue).optional(),
    unsetHeaders: z.array(McpHeaderName).max(100).optional(),
  })
  .strict();
export type McpServerPatch = z.infer<typeof McpServerPatch>;

/** Commandes client → core (PLAN §6). `mcp.*` : registre des serveurs MCP (Phase 6). */
export const clientCommands = [
  cmd('session.create', {
    kind: SessionKind,
    provider: Provider.optional(),
    engine: Engine.default('claude'),
    /** Obligatoire pour `code` ; pour `chat`, le core crée un dossier de travail isolé. */
    cwd: z.string().min(1).optional(),
    title: z.string().optional(),
    projectId: Id.optional(),
    /** Chat seulement : projet du Chat (instructions + connaissances) auquel rattacher la conversation. */
    chatProjectId: Id.optional(),
    model: z.string().optional(),
    effort: Effort.optional(),
    toolsEnabled: z.boolean().nullable().optional(),
    browserEnabled: z.boolean().nullable().optional(),
    memoryEnabled: z.boolean().nullable().optional(),
    orchestratorEnabled: z.boolean().nullable().optional(),
    /** Code seulement : crée un git worktree isolé et sa branche dédiée pour éviter les conflits entre agents. */
    useWorktree: z.boolean().optional(),
    permissionMode: PermissionMode.default('default'),
  }),
  cmd('session.send', {
    ...sessionId,
    text: z.string(),
    /** Fichiers du projet (chemins relatifs) joints via `@` ; validés par le core. */
    attachments: z.array(z.string().min(1)).max(20).optional(),
    /** Images ou PDF déjà déposés auprès du cœur via `media.upload`. */
    media: z.array(MediaId).max(MEDIA_MAX_PER_MESSAGE).optional(),
    /** Indique que le message provient du Chat vocal (permet d'adapter le style de réponse). */
    voiceMode: z.boolean().optional(),
  }),
  /** File de messages : ajoutés pendant un tour, envoyés par le cœur l'un après l'autre. */
  cmd('session.queue.add', {
    ...sessionId,
    text: z.string().max(QUEUE_TEXT_MAX_CHARS),
    attachments: z.array(z.string().min(1)).max(20).optional(),
    media: z.array(MediaId).max(MEDIA_MAX_PER_MESSAGE).optional(),
  }),
  cmd('session.queue.update', {
    ...sessionId,
    messageId: Id,
    text: z.string().max(QUEUE_TEXT_MAX_CHARS),
  }),
  cmd('session.queue.remove', { ...sessionId, messageId: Id }),
  /** Retient un message pendant sa modification, pour que l'ancien texte ne parte pas entre-temps. */
  cmd('session.queue.hold', { ...sessionId, messageId: Id, held: z.boolean() }),
  /** Relance une file en pause (tour interrompu, erreur, redémarrage du cœur). */
  cmd('session.queue.run', sessionId),
  cmd('session.interrupt', sessionId),
  cmd('session.setMode', { ...sessionId, mode: PermissionMode }),
  cmd('session.setModel', { ...sessionId, model: z.string().min(1) }),
  cmd('session.setEffort', { ...sessionId, effort: Effort.nullable() }),
  /** Surcharge par session des outils MCP, du navigateur intégré, de la mémoire et du mode Orchestrateur (`null` = hérite). */
  cmd('session.setTools', {
    ...sessionId,
    toolsEnabled: z.boolean().nullable().optional(),
    browserEnabled: z.boolean().nullable().optional(),
    memoryEnabled: z.boolean().nullable().optional(),
    orchestratorEnabled: z.boolean().nullable().optional(),
  }),
  /** Crée une nouvelle session fraîche pré-remplie avec un résumé concis de la session courante. */
  cmd('session.continueFresh', sessionId),
  /** Continue le travail chez un autre fournisseur (limite d'usage atteinte) : résumé + dernière demande renvoyée. */
  cmd('session.relay', { ...sessionId, provider: Provider }),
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
    claudeSettings: z.enum(['inherit', 'on', 'off']).optional(),
    connectors: z.enum(['inherit', 'on', 'off']).optional(),
  }),
  /** Supprime le projet ET ses sessions (les fichiers du dossier ne sont jamais touchés). */
  cmd('project.remove', { projectId: Id }),
  /** Auto-complétion des chemins pour `@` : fichiers du projet filtrés par `query`. */
  cmd('project.files', {
    projectId: Id,
    query: z.string().max(200).default(''),
    limit: z.number().int().min(1).max(100).default(30),
  }),
  /**
   * Git : exécuté par le core dans le dossier du projet, jamais par le renderer. Les commandes qui perdent
   * des modifications (`git.discard`, `git.stashDrop`, `git.deleteBranch`, `git.push` forcé) ne partent
   * qu'après une confirmation explicite dans l'interface.
   */
  cmd('git.status', projectRef),
  cmd('git.diff', { ...projectRef, path: RelPath.optional() }),
  cmd('git.stage', { ...projectRef, paths: z.array(RelPath).min(1).max(500) }),
  cmd('git.unstage', { ...projectRef, paths: z.array(RelPath).min(1).max(500) }),
  cmd('git.commit', {
    ...projectRef,
    message: z.string().max(20_000),
    /** Remplace le dernier commit (message + fichiers indexés). */
    amend: z.boolean().optional(),
  }),
  /** Abandonne les modifications de fichiers (retour à HEAD ; un fichier nouveau est supprimé). */
  cmd('git.discard', { ...projectRef, paths: z.array(RelPath).min(1).max(500) }),
  cmd('git.branches', projectRef),
  cmd('git.log', {
    ...projectRef,
    /** Branche ou référence (défaut : HEAD). */
    ref: GitRefName.optional(),
    limit: z.number().int().min(1).max(500).default(100),
    skip: z.number().int().min(0).max(1_000_000).default(0),
  }),
  cmd('git.show', { ...projectRef, commit: GitHash }),
  /** Bascule sur une branche ; une branche distante (`origin/x`) crée la branche locale qui la suit. */
  cmd('git.checkout', { ...projectRef, branch: GitRefName }),
  cmd('git.createBranch', {
    ...projectRef,
    name: GitRefName,
    /** Point de départ (défaut : HEAD). */
    from: GitRefName.optional(),
    checkout: z.boolean().default(true),
  }),
  /** `git branch -d` : refuse une branche non fusionnée (sauf `force`, après confirmation). */
  cmd('git.deleteBranch', { ...projectRef, name: GitRefName, force: z.boolean().default(false) }),
  /** Fusionne une branche dans la branche courante. */
  cmd('git.merge', { ...projectRef, branch: GitRefName }),
  cmd('git.fetch', projectRef),
  cmd('git.pull', {
    ...projectRef,
    strategy: z.enum(['ff-only', 'merge', 'rebase']).default('ff-only'),
  }),
  /** Pousse la branche courante (crée sa branche distante au premier envoi). */
  cmd('git.push', { ...projectRef, forceWithLease: z.boolean().default(false) }),
  /** Termine une fusion / un rebase après résolution des conflits. */
  cmd('git.continue', projectRef),
  /** Abandonne la fusion / le rebase en cours (retour à l'état d'avant). */
  cmd('git.abort', projectRef),
  cmd('git.stashList', projectRef),
  cmd('git.stash', {
    ...projectRef,
    message: z.string().max(500).optional(),
    includeUntracked: z.boolean().default(true),
  }),
  cmd('git.stashApply', {
    ...projectRef,
    index: z.number().int().min(0).max(10_000),
    /** Retire aussi la remise de la pile (`stash pop`). */
    pop: z.boolean().default(false),
  }),
  cmd('git.stashDrop', { ...projectRef, index: z.number().int().min(0).max(10_000) }),
  /** Jamais déclenché automatiquement : seulement sur demande explicite de l'utilisateur. */
  cmd('git.init', projectRef),
  cmd('git.suggestMessage', projectRef),
  /** Terminal (Phase 5) : ni cwd ni shell dans les messages — le core impose le dossier du projet. */
  cmd('terminal.open', {
    /** Absent : terminal « accueil » dans le dossier personnel (ex. `claude login`), toujours choisi par le core. */
    projectId: Id.optional(),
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
  /** Navigateur intégré (Phase 9) : exécuté par le processus principal, relayé par le core. */
  cmd('browser.state', {}),
  cmd('browser.navigate', { url: BrowserUrl }),
  cmd('browser.back', {}),
  cmd('browser.forward', {}),
  cmd('browser.reload', {}),
  cmd('browser.stop', {}),
  /** Efface cookies, stockage et cache du profil du navigateur intégré. */
  cmd('browser.clearData', {}),
  /**
   * Serveurs distants (Phase 10) : gérés par le cœur LOCAL (connexion SSH, installation, tunnel).
   * `trustFingerprint` confirme une clé d'hôte inconnue (première connexion), après accord de l'utilisateur.
   */
  cmd('remote.list', {}),
  cmd('remote.add', { remote: RemoteHostInput }),
  cmd('remote.update', { remoteId: Id, patch: RemoteHostPatch }),
  cmd('remote.remove', { remoteId: Id }),
  cmd('remote.connect', { remoteId: Id, trustFingerprint: z.string().max(200).optional() }),
  cmd('remote.disconnect', { remoteId: Id }),
  /** Arrête le cœur distant (les sessions en cours sur le serveur s'arrêtent). */
  cmd('remote.stopServer', { remoteId: Id }),
  /** Dossiers d'un répertoire de la machine du cœur (absent : dossier personnel). */
  cmd('fs.listDirs', { path: z.string().max(4096).optional() }),
  /** Compacte la conversation (résumé) pour réduire le contexte envoyé à chaque tour. */
  cmd('session.compact', { sessionId: Id }),
  /** Skills : ceux de Lumio (modifiables) et ceux découverts dans Claude Code (à cocher). */
  cmd('skills.list', {}),
  cmd('skills.get', { name: SkillName }),
  /** Crée ou met à jour un skill Lumio ; `previousName` pour le renommer. */
  cmd('skills.save', { skill: SkillDraft, previousName: SkillName.optional() }),
  cmd('skills.remove', { name: SkillName }),
  cmd('skills.setEnabled', { skillId: z.string().min(1).max(200), enabled: z.boolean() }),
  /** Lecture SEULE de `~/.claude/skills` (skills de l'utilisateur) avant import. */
  cmd('skills.importPreview', {}),
  cmd('skills.import', { names: z.array(SkillName).min(1).max(200) }),
  /** Mémoire persistante (faits durables injectés dynamiquement ; gérée par l'IA via `lumio_memory` et extraction auto). */
  cmd('memory.list', {
    includeArchived: z.boolean().optional(),
  }),
  cmd('memory.add', {
    content: MemoryContent,
    scope: MemoryScope.default('global'),
    scopeId: z.string().max(200).optional(),
    category: MemoryCategory.optional(),
    tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    entities: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    importance: z.number().int().min(1).max(5).optional(),
    pinned: z.boolean().optional(),
    expiresAt: z.number().int().positive().nullable().optional(),
  }),
  cmd('memory.update', { memoryId: Id, patch: MemoryPatch }),
  cmd('memory.pin', { memoryId: Id, pinned: z.boolean() }),
  cmd('memory.remove', { memoryId: Id }),
  cmd('memory.restore', { memoryId: Id }),
  cmd('memory.purge', { memoryId: Id }),
  cmd('memory.bulkRemove', { memoryIds: z.array(Id).min(1).max(500) }),
  /** Vide toute la mémoire (le client demande confirmation). */
  cmd('memory.clear', {}),
  cmd('memory.import', { items: z.array(MemoryImportItem).min(1).max(MEMORY_IMPORT_MAX) }),
  cmd('memory.preview', {
    query: z.string().max(1000).optional(),
    projectId: Id.nullable().optional(),
    chatProjectId: Id.nullable().optional(),
  }),
  cmd('memory.health', {}),
  cmd('memory.cleanup', {
    removeYaml: z.boolean().optional(),
    archiveExpired: z.boolean().optional(),
  }),
  cmd('memory.consolidate', {}),
  cmd('memory.extractSession', { sessionId: Id }),
  cmd('memory.embeddingStatus', {}),
  cmd('memory.embeddingDownload', {}),
  cmd('memory.syncProject', {
    projectId: Id,
    direction: z.enum(['export', 'import']),
  }),
  cmd('memory.graph', { scopeId: z.string().max(200).optional() }),
  cmd('settings.get', {}),
  cmd('settings.update', { patch: AppSettingsPatch }),
  /** Vérifie que Claude Code est utilisable et connecté (booléen constaté, aucun identifiant lu). */
  cmd('claude.check', {}),
  /** État de connexion, capacités et modèles de tous les fournisseurs (via commandes officielles uniquement). */
  cmd('providers.status', { refresh: z.boolean().optional() }),
  /** Rafraîchit la liste des modèles pour un fournisseur. */
  cmd('providers.models', { provider: Provider }),
  /**
   * Télécharge et installe le fournisseur sur la machine du cœur (OpenCode, DeepSeek) ; la progression arrive par
   * `providers.setup`. Marche à l'identique en local et sur un serveur distant.
   */
  cmd('providers.install', { provider: Provider }),
  /** Enregistre (ou supprime avec une chaîne vide) la clé API d'un fournisseur (DeepSeek). Jamais renvoyée. */
  cmd('providers.setKey', { provider: Provider, key: z.string().max(500) }),
  cmd('core.info', {}),
  cmd('mcp.list', {}),
  cmd('mcp.add', { server: McpServerInput }),
  cmd('mcp.update', { serverId: Id, patch: McpServerPatch }),
  cmd('mcp.remove', { serverId: Id }),
  cmd('mcp.test', { serverId: Id }),
  /** Activation d'un serveur pour un projet (ou une session) ; `enabled: null` retire la liaison (retour à la portée globale). */
  cmd('mcp.bind', {
    serverId: Id,
    projectId: Id.optional(),
    sessionId: Id.optional(),
    enabled: z.boolean().nullable(),
  }),
  /** Lecture SEULE de la section `mcpServers` de `~/.claude.json` (global) ou du `.mcp.json` d'un projet. */
  cmd('mcp.importPreview', {
    source: z.enum(['claude-global', 'claude-project']),
    projectId: Id.optional(),
  }),
  cmd('mcp.import', {
    previewId: Id,
    names: z.array(McpName).min(1).max(200),
    /** Global : activer pour tous les projets. Projet (`.mcp.json`) : toujours lié au projet. */
    enabledGlobal: z.boolean().default(false),
  }),
  /** Serveurs MCP effectivement injectés dans les sessions d'un projet (noms seulement). */
  cmd('mcp.active', { projectId: Id }),
  /** Projets du Chat (instructions + base de connaissances, comme sur claude.ai). */
  cmd('chatProject.list', {}),
  cmd('chatProject.get', { chatProjectId: Id }),
  cmd('chatProject.create', {
    name: ChatProjectName,
    description: ChatProjectDescription.default(''),
  }),
  cmd('chatProject.update', { chatProjectId: Id, patch: ChatProjectPatch }),
  /** Supprime le projet ET ses conversations. */
  cmd('chatProject.remove', { chatProjectId: Id }),
  /** Ajoute un document texte (lu par l'interface : le cœur ne lit aucun fichier de l'utilisateur). */
  cmd('chatProject.addDoc', {
    chatProjectId: Id,
    name: ChatProjectDocName,
    content: ChatProjectDocContent,
  }),
  /** Importe un PDF dans la base de connaissances : le cœur extrait le texte et vérifie la capacité. */
  cmd('chatProject.addPdf', {
    chatProjectId: Id,
    name: ChatProjectDocName,
    dataBase64: MEDIA_BASE64_SCHEMA,
  }),
  cmd('chatProject.getDoc', { docId: Id }),
  cmd('chatProject.removeDoc', { docId: Id }),
  /** Range une conversation dans un projet (null : la sort du projet). */
  cmd('session.setChatProject', { sessionId: Id, chatProjectId: Id.nullable() }),
  /** Dépose une page HTML à afficher en aperçu isolé (servie par le cœur, adresse non devinable). */
  /** Agents : IA nommées (rôle, instructions, mission, contexte), MCP, échanges entre agents, planification cron. */
  cmd('agent.list', {}),
  cmd('agent.create', { draft: AgentDraft }),
  cmd('agent.update', { agentId: Id, patch: AgentPatch }),
  /** Supprime l'agent ET sa conversation. */
  cmd('agent.remove', { agentId: Id }),
  /** Ouvre (crée au besoin) la conversation de l'agent, sans rien lui envoyer. */
  cmd('agent.session', { agentId: Id }),
  /** Exécute la mission maintenant (comme une échéance planifiée) ; consigne facultative en plus. */
  cmd('agent.run', { agentId: Id, note: z.string().max(10_000).optional() }),
  /** Workflows : déclencheur (manuel, cron) + étapes (IA ou non) ; créables ici comme par l'IA (MCP `lumio_workflows`). */
  cmd('workflow.list', {}),
  cmd('workflow.create', { draft: WorkflowDraft }),
  cmd('workflow.update', { workflowId: Id, patch: WorkflowPatch }),
  cmd('workflow.remove', { workflowId: Id }),
  /** Lance le workflow maintenant (répond dès le démarrage ; la progression arrive par `workflow.run.updated`). */
  cmd('workflow.run', { workflowId: Id, text: z.string().max(10_000).optional() }),
  cmd('workflow.runs', { workflowId: Id }),
  /** Régénère le secret du webhook (le nouveau secret n'est renvoyé qu'une seule fois, dans la réponse). */
  cmd('workflow.webhook.rotate', { workflowId: Id }),
  /** Résout une validation humaine (`waiting_approval`) : approuver (contenu éventuellement édité) ou rejeter. */
  cmd('workflow.approval.resolve', {
    runId: Id,
    decision: z.enum(['approve', 'reject']),
    content: z.string().max(100_000).optional(),
    reason: z.string().max(2_000).optional(),
  }),
  cmd('artifact.put', { html: z.string().min(1).max(2_000_000) }),
  /**
   * Artéfacts persistants (pages HTML, documents Markdown, images SVG) : lisibles dans l'onglet Artéfacts et la
   * conversation, partageables par lien public. L'IA les crée et les modifie via le serveur MCP `lumio_artifacts`.
   */
  cmd('artifact.list', {}),
  cmd('artifact.get', { artifactId: Id }),
  cmd('artifact.delete', { artifactId: Id }),
  cmd('artifact.share', { artifactId: Id }),
  cmd('artifact.unshare', { artifactId: Id }),
  /** Dépose une image ou un PDF auprès du cœur ; renvoie une référence légère (`MediaRef`) pour `session.send`. */
  cmd('media.upload', {
    name: MediaName,
    mediaType: MediaType,
    dataBase64: MEDIA_BASE64_SCHEMA,
  }),
  /** Consommation agrégée sur `days` jours ; `utcOffsetMinutes` (getTimezoneOffset) découpe les jours en heure locale. */
  cmd('usage.summary', {
    days: z.number().int().min(1).max(365).default(30),
    utcOffsetMinutes: z.number().int().min(-1000).max(1000).default(0),
    /** Filtre optionnel sur un seul CLI (`undefined` = tous les CLI). */
    provider: Provider.optional(),
    /** Sonde manuelle des CLI (ex. `agy -p "/usage"`) : uniquement sur action explicite de l'utilisateur. */
    probe: z.boolean().optional(),
  }),
  /** Recherche plein texte dans les titres et les messages de toutes les sessions. */
  cmd('search.query', {
    query: z.string().max(200),
    limit: z.number().int().min(1).max(100).default(30),
  }),
  /** Voix 100 % locale (Piper TTS + whisper.cpp STT) — v0.3.0. */
  cmd('voice.status', {}),
  cmd('voice.synthesize', {
    text: z.string().min(1).max(VOICE_TTS_MAX_CHARS),
    voiceId: VoiceId.optional(),
    speed: z.number().min(0.6).max(1.6).optional(),
    engine: VoiceEngine.optional(),
    language: VoiceLanguage.optional(),
  }),
  cmd('voice.transcribe', {
    audioBase64: z.string().min(1).max(VOICE_AUDIO_BASE64_MAX_CHARS),
    language: VoiceLanguage.optional(),
    model: WhisperModelId.optional(),
    /** Écoute du mot d'éveil : ne compte pas comme une action de l'utilisateur. */
    background: z.boolean().optional(),
  }),
  cmd('voice.download', {
    target: VoiceDownloadTarget,
    itemId: z.string().min(1).max(120),
  }),
  cmd('voice.removeModel', {
    target: VoiceRemoveTarget,
    itemId: z.string().min(1).max(120),
  }),
  cmd('voice.setApiKey', {
    provider: VoiceApiKeyProvider,
    apiKey: z.string().max(400),
  }),
  /** Worktrees Git : état des branches d'agents et fusion groupée vers main. */
  cmd('worktree.status', projectRef),
  cmd('worktree.mergeAll', {
    ...projectRef,
    sessionIds: z.array(Id).optional(),
    targetBranch: GitRefName.optional(),
    deleteAfterMerge: z.boolean().default(true),
  }),
  cmd('worktree.discard', sessionId),
  /** Checkpoints / Rewind : liste et restauration avant un tour d'agent. */
  cmd('checkpoint.list', sessionId),
  cmd('checkpoint.rewind', { ...sessionId, checkpointId: Id }),
  /** Tableau Kanban & File autonome (« Overnight Queue ») par projet. */
  cmd('kanban.list', projectRef),
  /** Tous les projets d'un coup, avec l'état du superviseur. */
  cmd('kanban.overview', {}),
  cmd('kanban.create', {
    ...projectRef,
    title: z.string().trim().min(1).max(300),
    description: z.string().max(40_000).default(''),
    column: KanbanColumn.default('todo'),
    priority: KanbanPriority.default('medium'),
    provider: Provider.nullable().optional(),
    model: z.string().min(1).max(200).nullable().optional(),
    effort: Effort.nullable().optional(),
    maxRetries: z.number().int().min(0).max(10).default(2),
    source: KanbanTaskSource.default('manual'),
    externalRef: z.string().max(120).nullable().optional(),
  }),
  cmd('kanban.update', { taskId: Id, patch: KanbanTaskPatch }),
  cmd('kanban.move', {
    taskId: Id,
    column: KanbanColumn,
    position: z.number().int().min(0).optional(),
  }),
  cmd('kanban.remove', { taskId: Id }),
  cmd('kanban.startTask', { taskId: Id }),
  cmd('kanban.stopTask', { taskId: Id }),
  cmd('kanban.setQueue', {
    ...projectRef,
    queueActive: z.boolean().optional(),
    verifyCommand: z.string().max(1000).nullable().optional(),
    maxConcurrentTasks: z.number().int().min(1).max(4).optional(),
    rotateWebhookSecret: z.boolean().optional(),
    reviewProvider: Provider.nullable().optional(),
    reviewModel: z.string().min(1).max(200).nullable().optional(),
  }),
  cmd('kanban.mergeTask', {
    taskId: Id,
    targetBranch: GitRefName.optional(),
  }),
  cmd('kanban.createPr', {
    taskId: Id,
    draft: z.boolean().optional(),
    baseBranch: GitRefName.optional(),
  }),
  cmd('kanban.checkCi', { taskId: Id }),
  cmd('kanban.fixCi', { taskId: Id }),
  /** Orchestrateur multi-modèles (sessions Code) : état, arrêt d'un sous-agent, réinitialisation du tableau. */
  cmd('orchestrator.state', sessionId),
  cmd('orchestrator.stopRun', { ...sessionId, runId: Id }),
  cmd('orchestrator.clear', sessionId),
  /** Lumy : compagnon IA persistant (profil, conversation, tâches, routines, approbations, boîte de réception, espaces). */
  /** `delta` : ce client accepte ensuite `lumy.delta` au lieu de l'instantané complet à chaque changement. */
  cmd('lumy.get', { delta: z.boolean().optional() }),
  cmd('lumy.updateProfile', { patch: LumyProfilePatch }),
  cmd('lumy.session', {}),
  cmd('lumy.resetSession', {}),
  cmd('lumy.task.create', { draft: LumyTaskDraft }),
  cmd('lumy.task.run', { taskId: Id }),
  cmd('lumy.task.steer', { taskId: Id, message: z.string().trim().min(1).max(20_000) }),
  cmd('lumy.task.cancel', { taskId: Id }),
  cmd('lumy.task.remove', { taskId: Id }),
  cmd('lumy.task.promoteToRoutine', {
    taskId: Id,
    name: z.string().trim().min(1).max(80),
    schedule: CronExpr,
  }),
  cmd('lumy.routine.create', { draft: LumyRoutineDraft }),
  cmd('lumy.routine.update', { routineId: Id, patch: LumyRoutinePatch }),
  cmd('lumy.routine.remove', { routineId: Id }),
  cmd('lumy.routine.run', { routineId: Id }),
  cmd('lumy.approval.decide', {
    approvalId: Id,
    decision: z.enum(['approved', 'rejected']),
    note: z.string().max(4_000).optional(),
  }),
  /** Réponse à une question posée à voix haute par Lumy (permission d'une session ou approbation). */
  cmd('lumy.ask.answer', {
    askId: z.string().min(1).max(200),
    decision: z.enum(['approved', 'rejected']),
  }),
  cmd('lumy.inbox.markRead', { itemId: Id.optional(), all: z.boolean().optional() }),
  cmd('lumy.inbox.update', {
    itemId: Id,
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
  }),
  cmd('lumy.inbox.remove', { itemId: Id }),
  cmd('lumy.space.upsert', { space: LumySpaceDraft }),
  cmd('lumy.space.remove', { spaceId: Id }),
  cmd('lumy.heartbeat.run', {}),
  cmd('lumy.stage.clear', {}),
  cmd('lumy.stage.setStep', { step: z.number().int().min(0) }),
  cmd('lumy.stage.saveArtifact', {}),
  cmd('lumy.stage.live', { live: LumyStageLive }),
  cmd('lumy.stage.history', {}),
  cmd('lumy.stage.restore', { stageId: Id }),
  cmd('lumy.stage.forget', { stageId: Id }),
  /** Réponse à `capture.request` ; sans image : refus ou capture impossible (`error`). */
  cmd('lumy.capture.submit', {
    requestId: Id,
    image: LumyCaptureImage.optional(),
    error: z.string().max(300).optional(),
  }),
] as const;

export const ClientMessageSchema = z
  .discriminatedUnion('type', [...clientCommands])
  .superRefine((m, ctx) => {
    if (m.type === 'session.send' && m.text.length === 0 && !(m.media && m.media.length > 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['text'],
        message: 'Un message ou une pièce jointe est requis',
      });
    }
  });
export type ClientMessage = z.infer<typeof ClientMessageSchema>;
export type CommandType = ClientMessage['type'];
export type CommandOf<T extends CommandType> = Extract<ClientMessage, { type: T }>;
