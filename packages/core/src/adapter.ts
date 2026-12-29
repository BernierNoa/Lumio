import type {
  AdapterCapabilities,
  AgentEventDraft,
  Effort,
  Engine,
  MediaType,
  PermissionDecision,
  PermissionMode,
  Provider,
} from '@lumio/protocol';
import type { SdkMcpServer } from './mcp/launch';

export type AdapterMcpScope = 'all' | 'lumy_only' | 'none';

export interface AdapterSendOptions {
  /** Filtre les serveurs MCP attachés pour ce tour (adaptateurs à spawn par tour : Codex, OpenCode). */
  mcpScope?: AdapterMcpScope;
  /** Force un effort/variant rapide pour ce tour si le modèle le supporte (OpenCode). */
  fastVariant?: Effort | null;
}

/** Pièce jointe riche résolue par le cœur et transmise à l'adaptateur (image ou PDF). */
export interface AdapterMedia {
  id: string;
  kind: 'image' | 'pdf';
  name: string;
  mediaType: MediaType;
  data: Buffer;
  /** Chemin sur disque si le média est persisté dans `<dataDir>/media/`. */
  filePath?: string;
  /** Texte extrait du PDF (pour les adaptateurs sans lecture PDF native). */
  extractedText?: string;
}

export interface AdapterStartOptions {
  cwd: string;
  model?: string | null;
  /** Effort de réflexion (null/absent : défaut du modèle). */
  effort?: Effort | null;
  /** Mode réactif : privilégie la latence minimale (désactive la réflexion longue par défaut). */
  fast?: boolean;
  permissionMode: PermissionMode;
  /** Identifiant de session du moteur à reprendre (`resume`). */
  resume?: string | null;
  /** Conversation sans outil : aucun outil intégré (pas de fichiers, pas de terminal). */
  restrictTools?: boolean;
  /** Ajouté au prompt système (projet du Chat : instructions + connaissances). Claude seulement. */
  systemPromptAppend?: string;
  /** Charger les réglages Claude Code de l'utilisateur (CLAUDE.md, skills, hooks). Défaut : non. */
  useClaudeSettings?: boolean;
  /** Connecteurs du compte Claude inclus ? Faux (défaut) = `strictMcpConfig` : seuls les serveurs injectés se chargent. */
  includeConnectors?: boolean;
  /** Serveurs MCP injectés (secrets résolus) : à passer tels quels au moteur, jamais à journaliser. */
  mcpServers?: Record<string, SdkMcpServer>;
  /** Valeurs à masquer dans tout ce que l'adaptateur remonte (sorties d'outils, erreurs, statuts). */
  secretValues?: readonly string[];
  /** Plugins locaux à charger (dossiers) : skills de Lumio. Claude seulement. */
  plugins?: readonly string[];
  /** Skills proposés au modèle (filtre) ; absent = tous ceux que le moteur découvre. Claude et OpenCode. */
  skills?: readonly string[];
  /** Session sans skill (Chat, Lumy, agents sans projet) : OpenCode n'en charge aucun de `~/.claude/skills`. */
  noSkills?: boolean;
  /** Dossier des médias persistés (`<dataDir>/media`) : ajouté aux dossiers lisibles (ex. Antigravity `--add-dir`). */
  mediaDir?: string;
  /** Historique des messages rejoués depuis SQLite (pour les moteurs sans état serveur comme Ollama). */
  history?: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>;
}

/** Canal par lequel un adaptateur remonte ce qui se passe, sans jamais connaître le stockage ni le WebSocket. */
export interface AdapterSink {
  /** Événement au format commun (sans sessionId/seq/ts : ajoutés par le core). */
  emit(draft: AgentEventDraft): void;
  setEngineSessionId(id: string): void;
  /** Panne irrécupérable de l'adaptateur : le core isole la session sans toucher aux autres. */
  crash(error: unknown): void;
  /** Skills découverts par le moteur au démarrage (noms tels que vus par le modèle). */
  reportSkills?(names: string[]): void;
}

/** Une session vivante d'un moteur (un process Claude Code, un rejeu de fixture…). */
export interface AdapterSession {
  /** Ajoute un message utilisateur au flux d'entrée (streaming obligatoire), avec pièces jointes riches éventuelles. */
  send(text: string, media?: readonly AdapterMedia[], opts?: AdapterSendOptions): void;
  interrupt(): Promise<void>;
  setMode(mode: PermissionMode): Promise<void>;
  setModel(model: string | null): Promise<void>;
  /** Change l'effort de réflexion (à partir du tour suivant). Absent : pas de réglage (Gemini : variantes de modèle). */
  setEffort?(effort: Effort | null): Promise<void>;
  /** Active ou désactive le mode réactif à chaud (ex. extended thinking sur Claude, reasoning sur Codex/Ollama). */
  setFast?(fast: boolean): Promise<void>;
  respondPermission(requestId: string, decision: PermissionDecision, message?: string): void;
  /** Compacte la conversation (capacité `compact`). */
  compact?(): void;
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
  compact: true,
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
  compact: false,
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
  compact: false,
};

export const OLLAMA_CAPABILITIES: AdapterCapabilities = {
  dynamicPermissions: false,
  staticPermissionsOnly: true,
  interrupt: true,
  resume: true,
  mcpInjection: false,
  streamingInput: true,
  dynamicModels: true,
  chatNoTools: true,
  switchModelMidSession: true,
  compact: false,
};

/** OpenCode (et DeepSeek, piloté par le même binaire) : un processus par tour, permissions statiques. */
export const OPENCODE_CAPABILITIES: AdapterCapabilities = {
  dynamicPermissions: false,
  staticPermissionsOnly: true,
  interrupt: true,
  resume: true,
  mcpInjection: true,
  streamingInput: false,
  dynamicModels: true,
  chatNoTools: false,
  switchModelMidSession: true,
  compact: false,
};

export const CAPABILITIES_BY_PROVIDER: Record<Provider, AdapterCapabilities> = {
  claude: CLAUDE_CAPABILITIES,
  codex: CODEX_CAPABILITIES,
  agy: AGY_CAPABILITIES,
  ollama: OLLAMA_CAPABILITIES,
  opencode: OPENCODE_CAPABILITIES,
  deepseek: OPENCODE_CAPABILITIES,
};

export interface AgentAdapter {
  readonly engine: Engine;
  readonly capabilities: AdapterCapabilities;
  start(options: AdapterStartOptions, sink: AdapterSink): AdapterSession;
}
