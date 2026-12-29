import type { AppSettings, LumyApprovalRisk, LumyAutonomy, PermissionMode } from '@lumio/protocol';

/**
 * Politique d'approbation de Lumy, appliquée par le CODE (et non par le prompt). Deux points de passage :
 *  - les demandes de permission du moteur (`permission.request`) pour les outils natifs et les autres MCP ;
 *  - les outils `lumio_lumy` à effet de bord, qui se contrôlent eux-mêmes (`LumyService.guard`).
 */

/** `write` : modifie Lumio ou un projet, réversible. `sensitive` : externe, shell, ou agent sans garde-fou. */
export type LumyActionKind = 'write' | 'sensitive';

export function needsApproval(autonomy: LumyAutonomy, kind: LumyActionKind): boolean {
  if (autonomy === 'autonomous') return false;
  return autonomy === 'supervised' || kind === 'sensitive';
}

export function permissionModeOf(autonomy: LumyAutonomy): PermissionMode {
  if (autonomy === 'supervised') return 'default';
  return autonomy === 'balanced' ? 'acceptEdits' : 'auto';
}

const READ_TOOLS = new Set([
  'Read',
  'Glob',
  'Grep',
  'LS',
  'NotebookRead',
  'WebSearch',
  'WebFetch',
  'TodoWrite',
  'TaskCreate',
  'TaskUpdate',
  'TaskGet',
  'TaskList',
  'TaskOutput',
  'BashOutput',
  'Skill',
  'ToolSearch',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
]);
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** Serveurs qui font déjà respecter leurs propres droits (garde de Lumy, mode mémoire). */
const SELF_GUARDED = new Set(['lumio_lumy', 'lumio_memory']);
/** Serveurs internes de Lumio : lectures libres, écritures simples en mode équilibré. */
const LUMIO_SERVERS = new Set([
  'lumio_agents',
  'lumio_workflows',
  'lumio_artifacts',
  'lumio_orchestrator',
]);
const LUMIO_READ = /^(list|get)_/;
/** Écritures internes sans exécution ni suppression. */
const LUMIO_WRITE = new Set([
  'create_artifact',
  'update_artifact',
  'create_agent',
  'create_workflow',
  'plan_tasks',
  'update_task',
]);

/** Verdict pour un outil soumis à permission : accepté d'office, ou à faire valider par l'utilisateur. */
export function toolVerdict(tool: string, autonomy: LumyAutonomy): 'allow' | 'ask' {
  if (autonomy === 'autonomous') return 'allow';
  if (READ_TOOLS.has(tool)) return 'allow';
  if (EDIT_TOOLS.has(tool)) return needsApproval(autonomy, 'write') ? 'ask' : 'allow';
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  const server = mcp?.[1] ?? '';
  const name = mcp?.[2] ?? '';
  if (SELF_GUARDED.has(server)) return 'allow';
  if (LUMIO_SERVERS.has(server)) {
    if (LUMIO_READ.test(name)) return 'allow';
    if (LUMIO_WRITE.has(name)) return needsApproval(autonomy, 'write') ? 'ask' : 'allow';
  }
  return 'ask';
}

/** Réglages purement cosmétiques ou vocaux ; tous les autres (permissions, serveurs…) sont sensibles. */
export function settingsPatchKind(patch: Partial<AppSettings>): LumyActionKind {
  return Object.keys(patch).every((k) => k === 'theme' || k.startsWith('voice'))
    ? 'write'
    : 'sensitive';
}

export interface LumyGuardRequest {
  kind: LumyActionKind;
  title: string;
  action: string;
  payload?: string;
  riskLevel?: LumyApprovalRisk;
}
