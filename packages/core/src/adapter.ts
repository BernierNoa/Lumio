import type { AdapterCapabilities, AgentEventDraft, Engine, PermissionDecision, PermissionMode, Provider } from '@lumio/protocol';
import type { SdkMcpServer } from './mcp/launch';

export interface AdapterStartOptions {
  cwd: string;
  model?: string | null;
  permissionMode: PermissionMode;
  /** Identifiant de session du moteur à reprendre (`resume`). */
  resume?: string | null;
  /** Conversation sans outil : aucun outil intégré (pas de fichiers, pas de terminal). */
  restrictTools?: boolean;
  /** Charger les réglages Claude Code de l'utilisateur (CLAUDE.md, skills, hooks). Défaut : non. */
  useClaudeSettings?: boolean;
  /** Connecteurs du compte Claude inclus ? Faux (défaut) = `strictMcpConfig` : seuls les serveurs injectés se chargent. */
  includeConnectors?: boolean;
  /** Serveurs MCP injectés (secrets résolus) : à passer tels quels au moteur, jamais à journaliser. */
  mcpServers?: Record<string, SdkMcpServer>;
  /** Valeurs à masquer dans tout ce que l'adaptateur remonte (sorties d'outils, erreurs, statuts). */
  secretValues?: readonly string[];
}

/** Canal par lequel un adaptateur remonte ce qui se passe, sans jamais connaître le stockage ni le WebSocket. */
export interface AdapterSink {
  /** Événement au format commun (sans sessionId/seq/ts : ajoutés par le core). */
  emit(draft: AgentEventDraft): void;
  setEngineSessionId(id: string): void;
  /** Panne irrécupérable de l'adaptateur : le core isole la session sans toucher aux autres. */
  crash(error: unknown): void;
}

/** Une session vivante d'un moteur (un process Claude Code, un rejeu de fixture…). */
export interface AdapterSession {
  /** Ajoute un message utilisateur au flux d'entrée (streaming obligatoire). */
  send(text: string): void;
  interrupt(): Promise<void>;
  setMode(mode: PermissionMode): Promise<void>;
  setModel(model: string): Promise<void>;
  respondPermission(requestId: string, decision: PermissionDecision, message?: string): void;
  close(): Promise<void>;
}

export const CLAUDE_CAPABILITIES: AdapterCapabilities = {
  dynamicPermissions: true,
  staticPermissionsOnly: false,
  interrupt: true,
  resume: true,
  mcpInjection: true,
  streamingInput: true,
  dynamicModels: false,
  chatNoTools: true,
  switchModelMidSession: true,
};

export const CODEX_CAPABILITIES: AdapterCapabilities = {
  dynamicPermissions: false,
  staticPermissionsOnly: true,
  interrupt: true,
  resume: true,
  mcpInjection: true,
  streamingInput: false,
  dynamicModels: false,
  chatNoTools: false,
  switchModelMidSession: true,
};

export const AGY_CAPABILITIES: AdapterCapabilities = {
  dynamicPermissions: false,
  staticPermissionsOnly: true,
  interrupt: true,
  resume: true,
  mcpInjection: true,
  streamingInput: true,
  dynamicModels: true,
  chatNoTools: false,
  switchModelMidSession: false,
};

export const CAPABILITIES_BY_PROVIDER: Record<Provider, AdapterCapabilities> = {
  claude: CLAUDE_CAPABILITIES,
  codex: CODEX_CAPABILITIES,
  agy: AGY_CAPABILITIES,
};

export interface AgentAdapter {
  readonly engine: Engine;
  readonly capabilities: AdapterCapabilities;
  start(options: AdapterStartOptions, sink: AdapterSink): AdapterSession;
}
