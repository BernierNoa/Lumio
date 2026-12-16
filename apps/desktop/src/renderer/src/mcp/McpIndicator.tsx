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
      className={`inline-flex h-6.5 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium [&_svg]:size-3 ${
        problems.length
          ? 'border-warn/50 bg-warn/10 text-warn'
          : 'border-line/70 bg-panel/80 text-fg-2'
      }`}
    >
      <IconPlug />
      MCP · {entries.length}
      {includeConnectors && <span aria-label="connecteurs du compte inclus">+ compte</span>}
      {problems.length > 0 && <span aria-label="avertissement">!</span>}
    </span>
  );
}
