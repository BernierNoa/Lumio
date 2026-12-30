import { z } from 'zod';
import { type AgentEvent, AgentEventSchema } from './events';
import { BrowserState } from './browser';
import { ArtifactDetail, ArtifactInfo } from './artifacts';
import { SkillDraft, SkillImportItem, SkillInfo } from './skills';
import { ChatProjectDocInfo, ChatProjectInfo } from './chat-projects';
import { AgentInfo } from './agents';
import { WorkflowInfo, WorkflowRun } from './workflows';
import {
  MemoryConsolidationResult,
  MemoryEmbeddingStatus,
  MemoryEntityGraph,
  MemoryHealthReport,
  MemoryItemInfo,
  MemoryPreviewResult,
} from './memory';
import { MediaRef } from './media';
import { VoiceAudioMime, VoiceDownloadProgress, VoiceStatus } from './voice';
import { NotificationInfo } from './push';
import {
  KanbanCiResult,
  KanbanQueueConfig,
  KanbanSupervisorState,
  KanbanTaskInfo,
} from './kanban';
import { OrchestratorSessionState } from './orchestrator';
import {
  LumyApproval,
  LumyInboxItem,
  LumyProfile,
  LumyRoutine,
  LumySnapshot,
  LumySnapshotDelta,
  LumySpace,
  LumyStagePresentation,
  LumyStageSummary,
  LumyTask,
  LumyUiAction,
} from './lumy';
import { SearchHit, UsageLimit, UsageSummary } from './usage';
import { DirListing, RemoteConnectResult, RemoteHostInfo, RemoteStatus } from './remote';
import {
  AppSettings,
  CheckpointInfo,
  ClaudeCheck,
  CoreInfo,
  GitBranches,
  GitCommit,
  GitCommitDetail,
  GitDiff,
  GitStash,
  GitStatus,
  Id,
  McpImportItem,
  McpServerInfo,
  McpTestResult,
  ProjectInfo,
  Provider,
  ProviderModelInfo,
  ProviderSetupProgress,
  ProviderStatus,
  SessionInfo,
  TerminalInfo,
  McpTransport,
  WorktreeMergePrompt,
  WorktreeMergeResult,
} from './common';

/** Codes d'erreur typés : un message invalide n'est jamais ignoré en silence. */
export const ErrorCode = z.enum([
  'invalid_json',
  'invalid_message',
  'unauthorized',
  'unknown_session',
  'unknown_request',
  'session_busy',
  'session_not_running',
  'not_implemented',
  'browser_unavailable',
  'browser_error',
  'unknown_remote',
  'host_key_unknown',
  'host_key_changed',
  'remote_error',
  'unknown_skill',
  'unknown_chat_project',
  'unknown_agent',
  'unknown_workflow',
  'unknown_artifact',
  'unknown_kanban_task',
  'unknown_lumy_task',
  'unknown_lumy_routine',
  'unknown_lumy_approval',
  'unknown_lumy_space',
  'capacity_exceeded',
  'unsupported_capability',
  'adapter_error',
  'invalid_path',
  'invalid_attachment',
  'unknown_project',
  'not_a_git_repo',
  'git_error',
  'unknown_terminal',
  'pty_unavailable',
  'unknown_mcp',
  'duplicate_name',
  'secret_store_unavailable',
  'import_failed',
  'voice_unavailable',
  'voice_error',
  'internal_error',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const WireError = z.object({
  code: ErrorCode,
  message: z.string(),
  details: z.unknown().optional(),
});
export type WireError = z.infer<typeof WireError>;

const reply = <C extends string, D extends z.ZodType>(command: C, data: D) =>
  z.object({ type: z.literal('reply'), id: Id, command: z.literal(command), data });

const Ok = z.object({});

export const ReplySchema = z.discriminatedUnion('command', [
  reply('session.create', z.object({ session: SessionInfo })),
  reply('session.list', z.object({ sessions: z.array(SessionInfo) })),
  reply('session.get', z.object({ session: SessionInfo, events: z.array(AgentEventSchema) })),
  reply('session.send', Ok),
  reply('session.queue.add', Ok),
  reply('session.queue.update', Ok),
  reply('session.queue.remove', Ok),
  reply('session.queue.hold', Ok),
  reply('session.queue.run', Ok),
  reply('session.interrupt', Ok),
  reply('session.setMode', Ok),
  reply('session.setModel', Ok),
  reply('session.setEffort', Ok),
  reply('session.setTools', z.object({ session: SessionInfo })),
  reply('session.continueFresh', z.object({ session: SessionInfo, summary: z.string() })),
  reply('session.relay', z.object({ session: SessionInfo })),
  reply('agent.list', z.object({ agents: z.array(AgentInfo) })),
  reply('agent.create', z.object({ agent: AgentInfo })),
  reply('agent.update', z.object({ agent: AgentInfo })),
  reply('agent.remove', z.object({})),
  reply('agent.session', z.object({ agent: AgentInfo, session: SessionInfo })),
  reply('agent.run', z.object({ agent: AgentInfo, session: SessionInfo })),
  reply('memory.list', z.object({ items: z.array(MemoryItemInfo) })),
  reply('memory.add', z.object({ items: z.array(MemoryItemInfo) })),
  reply('memory.update', z.object({ items: z.array(MemoryItemInfo) })),
  reply('memory.pin', z.object({ items: z.array(MemoryItemInfo) })),
  reply('memory.remove', z.object({ items: z.array(MemoryItemInfo) })),
  reply('memory.restore', z.object({ items: z.array(MemoryItemInfo) })),
  reply('memory.purge', z.object({ items: z.array(MemoryItemInfo) })),
  reply(
    'memory.bulkRemove',
    z.object({ removed: z.number().int(), items: z.array(MemoryItemInfo) }),
  ),
  reply('memory.clear', z.object({ items: z.array(MemoryItemInfo) })),
  reply('memory.import', z.object({ imported: z.number().int(), items: z.array(MemoryItemInfo) })),
  reply('memory.preview', z.object({ preview: MemoryPreviewResult })),
  reply('memory.health', z.object({ health: MemoryHealthReport })),
  reply('memory.cleanup', z.object({ cleaned: z.number().int(), items: z.array(MemoryItemInfo) })),
  reply(
    'memory.consolidate',
    z.object({ result: MemoryConsolidationResult, items: z.array(MemoryItemInfo) }),
  ),
  reply(
    'memory.extractSession',
    z.object({ extracted: z.number().int(), items: z.array(MemoryItemInfo) }),
  ),
  reply('memory.embeddingStatus', z.object({ status: MemoryEmbeddingStatus })),
  reply('memory.embeddingDownload', z.object({ status: MemoryEmbeddingStatus })),
  reply(
    'memory.syncProject',
    z.object({ synced: z.number().int(), path: z.string(), items: z.array(MemoryItemInfo) }),
  ),
  reply('memory.graph', z.object({ graph: MemoryEntityGraph })),
  reply('workflow.list', z.object({ workflows: z.array(WorkflowInfo) })),
  reply(
    'workflow.create',
    z.object({ workflow: WorkflowInfo, webhookSecret: z.string().optional() }),
  ),
  reply(
    'workflow.update',
    z.object({ workflow: WorkflowInfo, webhookSecret: z.string().optional() }),
  ),
  reply('workflow.remove', z.object({})),
  reply('workflow.run', z.object({ run: WorkflowRun })),
  reply('workflow.runs', z.object({ runs: z.array(WorkflowRun) })),
  reply('workflow.webhook.rotate', z.object({ workflow: WorkflowInfo, secret: z.string() })),
  reply('workflow.approval.resolve', z.object({ run: WorkflowRun })),
  reply('artifact.put', z.object({ path: z.string() })),
  reply('artifact.list', z.object({ artifacts: z.array(ArtifactInfo) })),
  reply('artifact.get', z.object({ artifact: ArtifactDetail })),
  reply('artifact.delete', z.object({})),
  reply('artifact.share', z.object({ artifact: ArtifactDetail })),
  reply('artifact.unshare', z.object({ artifact: ArtifactDetail })),
  reply('media.upload', z.object({ media: MediaRef })),
  reply('usage.summary', z.object({ summary: UsageSummary })),
  reply('search.query', z.object({ hits: z.array(SearchHit) })),
  reply('voice.status', z.object({ status: VoiceStatus })),
  reply(
    'voice.synthesize',
    z.object({
      audioBase64: z.string(),
      mimeType: VoiceAudioMime,
      durationMs: z.number().int().nonnegative(),
    }),
  ),
  reply(
    'voice.transcribe',
    z.object({
      text: z.string(),
      durationMs: z.number().int().nonnegative(),
    }),
  ),
  reply('voice.download', z.object({ status: VoiceStatus })),
  reply('voice.removeModel', z.object({ status: VoiceStatus })),
  reply('voice.setApiKey', z.object({ status: VoiceStatus })),
  reply('permission.respond', Ok),
  reply('session.rename', Ok),
  reply('session.delete', Ok),
  reply('session.resume', Ok),
  reply('session.close', Ok),
  reply('session.archive', Ok),
  reply('session.unarchive', Ok),
  reply('project.add', z.object({ project: ProjectInfo })),
  reply('project.list', z.object({ projects: z.array(ProjectInfo) })),
  reply('project.update', z.object({ project: ProjectInfo })),
  reply('project.remove', Ok),
  reply('project.files', z.object({ files: z.array(z.string()), truncated: z.boolean() })),
  reply('git.status', z.object({ status: GitStatus })),
  reply('git.diff', z.object({ diff: GitDiff })),
  reply('git.stage', z.object({ status: GitStatus })),
  reply('git.unstage', z.object({ status: GitStatus })),
  reply('git.commit', z.object({ status: GitStatus, commit: z.string() })),
  reply('git.discard', z.object({ status: GitStatus })),
  reply('git.branches', GitBranches),
  reply('git.log', z.object({ commits: z.array(GitCommit), hasMore: z.boolean() })),
  reply('git.show', z.object({ commit: GitCommitDetail })),
  reply('git.checkout', z.object({ status: GitStatus })),
  reply('git.createBranch', z.object({ status: GitStatus })),
  reply('git.deleteBranch', z.object({ status: GitStatus })),
  reply('git.merge', z.object({ status: GitStatus, output: z.string() })),
  reply('git.fetch', z.object({ status: GitStatus, output: z.string() })),
  reply('git.pull', z.object({ status: GitStatus, output: z.string() })),
  reply('git.push', z.object({ status: GitStatus, output: z.string() })),
  reply('git.continue', z.object({ status: GitStatus })),
  reply('git.abort', z.object({ status: GitStatus })),
  reply('git.stashList', z.object({ stashes: z.array(GitStash) })),
  reply('git.stash', z.object({ status: GitStatus, stashes: z.array(GitStash) })),
  reply('git.stashApply', z.object({ status: GitStatus, stashes: z.array(GitStash) })),
  reply('git.stashDrop', z.object({ stashes: z.array(GitStash) })),
  reply('git.init', z.object({ status: GitStatus })),
  reply('git.suggestMessage', z.object({ message: z.string() })),
  reply('terminal.open', z.object({ terminal: TerminalInfo })),
  reply('terminal.write', Ok),
  reply('terminal.resize', Ok),
  reply('terminal.close', Ok),
  reply('terminal.list', z.object({ terminals: z.array(TerminalInfo) })),
  reply('browser.state', z.object({ state: BrowserState })),
  reply('browser.navigate', z.object({ state: BrowserState })),
  reply('browser.back', z.object({ state: BrowserState })),
  reply('browser.forward', z.object({ state: BrowserState })),
  reply('browser.reload', z.object({ state: BrowserState })),
  reply('browser.stop', z.object({ state: BrowserState })),
  reply('browser.clearData', Ok),
  reply(
    'remote.list',
    z.object({ remotes: z.array(RemoteHostInfo), statuses: z.array(RemoteStatus) }),
  ),
  reply('remote.add', z.object({ remote: RemoteHostInfo })),
  reply('remote.update', z.object({ remote: RemoteHostInfo })),
  reply('remote.remove', Ok),
  reply('remote.connect', RemoteConnectResult),
  reply('remote.disconnect', Ok),
  reply('remote.stopServer', Ok),
  reply('fs.listDirs', DirListing),
  reply('session.compact', Ok),
  reply('skills.list', z.object({ skills: z.array(SkillInfo) })),
  reply('skills.get', z.object({ skill: SkillDraft })),
  reply('skills.save', z.object({ skills: z.array(SkillInfo) })),
  reply('skills.remove', z.object({ skills: z.array(SkillInfo) })),
  reply('skills.setEnabled', z.object({ skills: z.array(SkillInfo) })),
  reply('skills.importPreview', z.object({ path: z.string(), items: z.array(SkillImportItem) })),
  reply('skills.import', z.object({ skills: z.array(SkillInfo) })),
  reply('settings.get', z.object({ settings: AppSettings })),
  reply('settings.update', z.object({ settings: AppSettings })),
  reply('claude.check', z.object({ check: ClaudeCheck })),
  reply('providers.status', z.object({ providers: z.array(ProviderStatus) })),
  reply(
    'providers.install',
    z.object({ provider: Provider, version: z.string(), binary: z.string() }),
  ),
  reply('providers.setKey', z.object({ hasKey: z.boolean() })),
  reply('providers.models', z.object({ models: z.array(ProviderModelInfo), dynamic: z.boolean() })),
  reply('core.info', z.object({ info: CoreInfo })),
  reply('mcp.list', z.object({ servers: z.array(McpServerInfo) })),
  reply('mcp.add', z.object({ server: McpServerInfo })),
  reply('mcp.update', z.object({ server: McpServerInfo })),
  reply('mcp.remove', Ok),
  reply('mcp.test', z.object({ server: McpServerInfo, result: McpTestResult })),
  reply('mcp.bind', z.object({ server: McpServerInfo })),
  reply(
    'mcp.importPreview',
    z.object({
      previewId: Id,
      source: z.string(),
      path: z.string(),
      items: z.array(McpImportItem),
    }),
  ),
  reply('mcp.import', z.object({ servers: z.array(McpServerInfo) })),
  reply('chatProject.list', z.object({ projects: z.array(ChatProjectInfo) })),
  reply(
    'chatProject.get',
    z.object({ project: ChatProjectInfo, docs: z.array(ChatProjectDocInfo) }),
  ),
  reply('chatProject.create', z.object({ project: ChatProjectInfo })),
  reply('chatProject.update', z.object({ project: ChatProjectInfo })),
  reply('chatProject.remove', Ok),
  reply('chatProject.addDoc', z.object({ project: ChatProjectInfo, doc: ChatProjectDocInfo })),
  reply(
    'chatProject.addPdf',
    z.object({
      project: ChatProjectInfo,
      doc: ChatProjectDocInfo,
      pages: z.number().int().positive(),
    }),
  ),
  reply('chatProject.getDoc', z.object({ doc: ChatProjectDocInfo, content: z.string() })),
  reply('chatProject.removeDoc', z.object({ project: ChatProjectInfo })),
  reply('session.setChatProject', z.object({ session: SessionInfo })),
  reply(
    'mcp.active',
    z.object({ servers: z.array(z.object({ name: z.string(), transport: McpTransport })) }),
  ),
  reply('worktree.status', WorktreeMergePrompt),
  reply('worktree.mergeAll', WorktreeMergeResult),
  reply('worktree.discard', z.object({ session: SessionInfo })),
  reply('checkpoint.list', z.object({ checkpoints: z.array(CheckpointInfo) })),
  reply(
    'checkpoint.rewind',
    z.object({
      session: SessionInfo,
      events: z.array(AgentEventSchema),
      checkpoints: z.array(CheckpointInfo),
    }),
  ),
  reply('kanban.list', z.object({ tasks: z.array(KanbanTaskInfo), queue: KanbanQueueConfig })),
  reply(
    'kanban.overview',
    z.object({
      boards: z.array(z.object({ tasks: z.array(KanbanTaskInfo), queue: KanbanQueueConfig })),
      supervisor: KanbanSupervisorState,
    }),
  ),
  reply('kanban.create', z.object({ task: KanbanTaskInfo })),
  reply('kanban.update', z.object({ task: KanbanTaskInfo })),
  reply('kanban.move', z.object({ task: KanbanTaskInfo })),
  reply('kanban.remove', Ok),
  reply('kanban.startTask', z.object({ task: KanbanTaskInfo, session: SessionInfo })),
  reply('kanban.stopTask', z.object({ task: KanbanTaskInfo })),
  reply(
    'kanban.setQueue',
    z.object({
      queue: KanbanQueueConfig,
      project: ProjectInfo,
      webhookSecret: z.string().optional(),
    }),
  ),
  reply(
    'kanban.mergeTask',
    z.object({
      task: KanbanTaskInfo,
      targetBranch: z.string(),
      commits: z.number().int().nonnegative(),
    }),
  ),
  reply(
    'kanban.createPr',
    z.object({
      task: KanbanTaskInfo,
      prUrl: z.string(),
      title: z.string(),
    }),
  ),
  reply('kanban.checkCi', z.object({ ci: KanbanCiResult })),
  reply('kanban.fixCi', z.object({ task: KanbanTaskInfo, ci: KanbanCiResult })),
  reply('orchestrator.state', z.object({ state: OrchestratorSessionState })),
  reply('orchestrator.stopRun', z.object({ state: OrchestratorSessionState })),
  reply('orchestrator.clear', z.object({ state: OrchestratorSessionState })),
  reply('lumy.get', z.object({ snapshot: LumySnapshot })),
  reply('lumy.updateProfile', z.object({ profile: LumyProfile })),
  reply('lumy.session', z.object({ session: SessionInfo, profile: LumyProfile })),
  reply('lumy.resetSession', z.object({ session: SessionInfo, profile: LumyProfile })),
  reply('lumy.task.create', z.object({ task: LumyTask })),
  reply('lumy.task.run', z.object({ task: LumyTask })),
  reply('lumy.task.steer', z.object({ task: LumyTask })),
  reply('lumy.task.cancel', z.object({ task: LumyTask })),
  reply('lumy.task.remove', z.object({ ok: z.literal(true) })),
  reply('lumy.task.promoteToRoutine', z.object({ routine: LumyRoutine })),
  reply('lumy.routine.create', z.object({ routine: LumyRoutine })),
  reply('lumy.routine.update', z.object({ routine: LumyRoutine })),
  reply('lumy.routine.remove', z.object({ ok: z.literal(true) })),
  reply('lumy.routine.run', z.object({ routine: LumyRoutine, task: LumyTask })),
  reply('lumy.approval.decide', z.object({ approval: LumyApproval })),
  reply('lumy.ask.answer', z.object({ ok: z.literal(true) })),
  reply('lumy.inbox.markRead', z.object({ ok: z.literal(true) })),
  reply('lumy.inbox.update', z.object({ item: LumyInboxItem })),
  reply('lumy.inbox.remove', z.object({ ok: z.literal(true) })),
  reply('lumy.space.upsert', z.object({ space: LumySpace })),
  reply('lumy.space.remove', z.object({ ok: z.literal(true) })),
  reply('lumy.heartbeat.run', z.object({ task: LumyTask })),
  reply('lumy.stage.clear', z.object({ ok: z.literal(true) })),
  reply('lumy.stage.setStep', z.object({ stage: LumyStagePresentation.nullable() })),
  reply('lumy.stage.saveArtifact', z.object({ artifact: ArtifactDetail })),
  reply('lumy.stage.live', z.object({ stage: LumyStagePresentation })),
  reply('lumy.stage.history', z.object({ stages: z.array(LumyStageSummary) })),
  reply('lumy.stage.restore', z.object({ stage: LumyStagePresentation })),
  reply('lumy.stage.forget', z.object({ ok: z.literal(true) })),
  reply('lumy.capture.submit', z.object({ ok: z.literal(true) })),
]);

export const ServerMessageSchema = z.union([
  z.object({ type: z.literal('event'), event: AgentEventSchema }),
  ReplySchema,
  /** `id` présent si l'erreur répond à une commande identifiable. */
  z.object({ type: z.literal('error'), id: Id.optional(), error: WireError }),
  z.object({ type: z.literal('ready'), protocol: z.literal(1) }),
  /** Synchronisation de la liste : une session créée, renommée, changée de statut… */
  z.object({ type: z.literal('session.updated'), session: SessionInfo }),
  z.object({ type: z.literal('session.removed'), sessionId: Id }),
  z.object({ type: z.literal('project.updated'), project: ProjectInfo }),
  z.object({ type: z.literal('project.removed'), projectId: Id }),
  z.object({ type: z.literal('settings.updated'), settings: AppSettings }),
  z.object({ type: z.literal('mcp.updated'), server: McpServerInfo }),
  z.object({ type: z.literal('mcp.removed'), serverId: Id }),
  z.object({ type: z.literal('terminal.data'), terminalId: Id, data: z.string() }),
  z.object({ type: z.literal('terminal.exit'), terminalId: Id, code: z.number().int().nullable() }),
  z.object({ type: z.literal('browser.state'), state: BrowserState }),
  z.object({ type: z.literal('remote.status'), status: RemoteStatus }),
  z.object({ type: z.literal('chatProject.updated'), project: ChatProjectInfo }),
  z.object({ type: z.literal('chatProject.removed'), chatProjectId: Id }),
  z.object({ type: z.literal('agent.updated'), agent: AgentInfo }),
  z.object({ type: z.literal('agent.removed'), agentId: Id }),
  z.object({ type: z.literal('workflow.updated'), workflow: WorkflowInfo }),
  z.object({ type: z.literal('workflow.removed'), workflowId: Id }),
  z.object({ type: z.literal('workflow.run.updated'), run: WorkflowRun }),
  z.object({ type: z.literal('artifact.updated'), artifact: ArtifactInfo }),
  z.object({ type: z.literal('artifact.removed'), artifactId: Id }),
  z.object({ type: z.literal('voice.downloadProgress'), progress: VoiceDownloadProgress }),
  z.object({ type: z.literal('providers.setup'), progress: ProviderSetupProgress }),
  z.object({ type: z.literal('providers.updated'), providers: z.array(ProviderStatus) }),
  z.object({ type: z.literal('usage.limitsUpdated'), limits: z.array(UsageLimit) }),
  z.object({ type: z.literal('notification'), notification: NotificationInfo }),
  z.object({ type: z.literal('worktree.mergePrompt'), prompt: WorktreeMergePrompt }),
  z.object({
    type: z.literal('checkpoint.updated'),
    sessionId: Id,
    checkpoints: z.array(CheckpointInfo),
  }),
  z.object({
    type: z.literal('kanban.updated'),
    projectId: Id,
    tasks: z.array(KanbanTaskInfo),
    queue: KanbanQueueConfig,
  }),
  z.object({ type: z.literal('kanban.supervisor'), supervisor: KanbanSupervisorState }),
  z.object({
    type: z.literal('orchestrator.updated'),
    state: OrchestratorSessionState,
  }),
  z.object({ type: z.literal('lumy.updated'), snapshot: LumySnapshot }),
  z.object({ type: z.literal('lumy.delta'), delta: LumySnapshotDelta }),
  z.object({ type: z.literal('lumy.action'), action: LumyUiAction }),
]);
export type ServerMessage =
  | { type: 'event'; event: AgentEvent }
  | z.infer<typeof ReplySchema>
  | { type: 'error'; id?: string; error: WireError }
  | { type: 'ready'; protocol: 1 }
  | { type: 'session.updated'; session: z.infer<typeof SessionInfo> }
  | { type: 'session.removed'; sessionId: string }
  | { type: 'project.updated'; project: z.infer<typeof ProjectInfo> }
  | { type: 'project.removed'; projectId: string }
  | { type: 'settings.updated'; settings: z.infer<typeof AppSettings> }
  | { type: 'mcp.updated'; server: z.infer<typeof McpServerInfo> }
  | { type: 'mcp.removed'; serverId: string }
  | { type: 'terminal.data'; terminalId: string; data: string }
  | { type: 'terminal.exit'; terminalId: string; code: number | null }
  | { type: 'browser.state'; state: BrowserState }
  | { type: 'remote.status'; status: RemoteStatus }
  | { type: 'chatProject.updated'; project: ChatProjectInfo }
  | { type: 'chatProject.removed'; chatProjectId: string }
  | { type: 'agent.updated'; agent: AgentInfo }
  | { type: 'agent.removed'; agentId: string }
  | { type: 'workflow.updated'; workflow: WorkflowInfo }
  | { type: 'workflow.removed'; workflowId: string }
  | { type: 'workflow.run.updated'; run: WorkflowRun }
  | { type: 'artifact.updated'; artifact: z.infer<typeof ArtifactInfo> }
  | { type: 'artifact.removed'; artifactId: string }
  | { type: 'voice.downloadProgress'; progress: VoiceDownloadProgress }
  | { type: 'providers.setup'; progress: ProviderSetupProgress }
  | { type: 'providers.updated'; providers: ProviderStatus[] }
  | { type: 'usage.limitsUpdated'; limits: UsageLimit[] }
  | { type: 'kanban.supervisor'; supervisor: KanbanSupervisorState }
  | { type: 'notification'; notification: NotificationInfo }
  | { type: 'worktree.mergePrompt'; prompt: WorktreeMergePrompt }
  | { type: 'checkpoint.updated'; sessionId: string; checkpoints: CheckpointInfo[] }
  | {
      type: 'kanban.updated';
      projectId: string;
      tasks: KanbanTaskInfo[];
      queue: KanbanQueueConfig;
    }
  | { type: 'orchestrator.updated'; state: OrchestratorSessionState }
  | { type: 'lumy.updated'; snapshot: LumySnapshot }
  | { type: 'lumy.delta'; delta: LumySnapshotDelta }
  | { type: 'lumy.action'; action: LumyUiAction };
