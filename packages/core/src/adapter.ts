import type { AgentEventDraft, Engine, PermissionDecision, PermissionMode } from '@lumio/protocol';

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

export interface AgentAdapter {
  readonly engine: Engine;
  start(options: AdapterStartOptions, sink: AdapterSink): AdapterSession;
}
