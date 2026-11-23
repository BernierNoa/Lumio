import { useEffect } from 'react';
import { useChat, useRuntime } from '../chat/runtime';
import { IconPlug } from '../shell/icons';
import { isProblem, sessionMcp } from './mcp-logic';

const LABEL = {
  connected: 'connecté',
  failed: 'échec',
  'needs-auth': 'authentification requise',
  pending: 'connexion…',
  disabled: 'désactivé',
  skipped: 'ignoré',
} as const;

/** Indicateur discret des serveurs MCP actifs de la session (survol : détail et avertissements). */
export function McpIndicator({
  sessionId,
  projectId,
}: {
  sessionId: string;
  projectId: string | null;
}) {
  const { mcp } = useRuntime();
  const events = useChat((s) => s.events[sessionId]);
  const active = useChat((s) => (projectId ? s.mcp.active[projectId] : undefined));
  const registryVersion = useChat((s) => s.mcp.servers);
  const includeConnectors = useChat((s) =>
    projectId
      ? (s.projects[projectId]?.includeConnectors ?? false)
      : s.settings.includeAccountConnectors,
  );

  // Avant le premier tour : serveurs qui SERONT injectés (portée du projet).
  useEffect(() => {
    if (projectId) void mcp.loadActive(projectId);
  }, [mcp, projectId, registryVersion]);

  const live = sessionMcp(events);
  const entries =
    live.length > 0
      ? live
      : (active ?? []).map((s) => ({ name: s.name, status: 'pending' as const, error: undefined }));
  if (entries.length === 0) return null;
  const problems = entries.filter((e) => isProblem(e.status));
  const title = [
    includeConnectors
      ? 'Connecteurs du compte Claude : inclus'
      : 'Session hermétique : seuls les serveurs du registre Lumio',
    ...entries.map((e) => `${e.name} — ${LABEL[e.status]}${e.error ? ` (${e.error})` : ''}`),
  ].join('\n');
  return (
    <span
      data-testid="mcp-indicator"
      data-problems={problems.length}
      data-connectors={includeConnectors ? 'on' : 'off'}
      title={title}
      className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
        problems.length ? 'border-warn/60 text-warn' : 'border-line text-fg-2'
      }`}
    >
      <IconPlug />
      MCP · {entries.length}
      {includeConnectors && <span aria-label="connecteurs du compte inclus">+ compte</span>}
      {problems.length > 0 && <span aria-label="avertissement">!</span>}
    </span>
  );
}
