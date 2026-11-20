import type { AgentEvent, McpServerInfo } from '@lumio/protocol';

export type McpUiStatus = 'disabled' | 'untested' | 'connected' | 'error';

export const STATUS_LABEL: Record<McpUiStatus, string> = {
  disabled: 'Désactivé',
  untested: 'Jamais testé',
  connected: 'Connecté',
  error: 'Erreur',
};

/** Statut affiché dans la liste : l'interrupteur maître prime, puis le dernier test. */
export function statusOf(s: Pick<McpServerInfo, 'enabled' | 'lastTest'>): McpUiStatus {
  if (!s.enabled) return 'disabled';
  if (!s.lastTest) return 'untested';
  return s.lastTest.ok ? 'connected' : 'error';
}

/** Portée lisible : tous les projets, ou les projets où il est activé. */
export function scopeLabel(
  s: Pick<McpServerInfo, 'enabledGlobal' | 'bindings'>,
  projectNames: Record<string, string>,
): string {
  const on = s.bindings.filter((b) => b.enabled);
  const off = s.bindings.filter((b) => !b.enabled);
  if (s.enabledGlobal)
    return off.length
      ? `Global (sauf ${off.map((b) => projectNames[b.projectId] ?? '?').join(', ')})`
      : 'Global';
  if (on.length === 0) return 'Aucun projet';
  return on.length === 1 ? (projectNames[on[0]!.projectId] ?? '1 projet') : `${on.length} projets`;
}

export type SessionMcpStatus =
  'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled' | 'skipped';

export interface McpSessionEntry {
  name: string;
  status: SessionMcpStatus;
  error?: string;
}

/** État courant des serveurs MCP d'une session : le dernier `mcp.status` reçu pour chaque nom l'emporte. */
export function sessionMcp(events: readonly AgentEvent[] | undefined): McpSessionEntry[] {
  const byName = new Map<string, McpSessionEntry>();
  for (const e of events ?? []) {
    if (e.type !== 'mcp.status') continue;
    for (const s of e.servers) byName.set(s.name, s);
  }
  return [...byName.values()];
}

export const isProblem = (s: SessionMcpStatus) =>
  s === 'failed' || s === 'needs-auth' || s === 'skipped';
