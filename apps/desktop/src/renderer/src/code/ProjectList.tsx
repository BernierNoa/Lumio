import { Button, Input, Select } from '@lumio/ui';
import type { ProjectInfo, Provider, SessionInfo } from '@lumio/protocol';
import { ModelLogo } from '../app/BrandLogo';
import {
  enabledProviderList,
  modelSelectOptions,
  modelsForProvider,
  providerSelectOptions,
} from '../app/providers-ui';
import { useEffect, useMemo, useState } from 'react';
import { useChat, useRuntime } from '../chat/runtime';
import { useAgentSessionIds } from '../agents/hooks';
import { useLumySessionIds } from '../lumy/hooks';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { openMobileDetail } from '../shell/mobile';
import {
  IconArchive,
  IconBranch,
  IconChevron,
  IconFolder,
  IconKanban,
  IconPanelLeft,
  IconPencil,
  IconPlus,
  IconSearch,
  IconSettings,
  IconSplit,
  IconTrash,
  IconX,
} from '../shell/icons';
import { INDICATOR_LABEL, indicatorOf, type SessionIndicator } from './attention';
import { relativeDate } from './panel-logic';

const DOT: Record<SessionIndicator, string> = {
  running: 'thinking-dot bg-accent',
  waiting: 'bg-warn',
  done: 'bg-fg-2',
  error: 'bg-danger',
  idle: 'border border-fg-2',
};

function SessionRow({
  session,
  selected,
  paneBadge,
  attention,
  now,
}: {
  session: SessionInfo;
  selected: boolean;
  /** Numéro du volet (1..3) quand la session est visible en mode multi-volets côte à côte. */
  paneBadge: number | null;
  attention: boolean;
  /** Horloge partagée (rafraîchie chaque minute) pour les dates relatives. */
  now: number;
}) {
  const { controller } = useRuntime();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const [confirming, setConfirming] = useState(false);
  const indicator = indicatorOf(session);
  const archived = session.archivedAt !== null;
  const busy = indicator === 'running' || indicator === 'waiting';

  function commit() {
    setEditing(false);
    if (draft.trim() && draft.trim() !== session.title) void controller.rename(session.id, draft);
  }

  return (
    <li className="group/row relative pointer-coarse:flex pointer-coarse:items-center">
      {editing ? (
        <div className="px-2 py-1">
          <Input
            autoFocus
            value={draft}
            aria-label="Nouveau titre"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') {
                setDraft(session.title);
                setEditing(false);
              }
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            openMobileDetail('code');
            void controller.selectCode(session.id, {
              mode: e.ctrlKey || e.metaKey ? 'split' : 'tab',
            });
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              void controller.selectCode(session.id, { mode: 'split' });
            }
          }}
          aria-current={selected ? 'true' : undefined}
          data-testid="code-session"
          data-indicator={indicator}
          data-attention={attention || undefined}
          className={`flex w-full min-w-0 items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-all ${
            selected
              ? 'bg-accent/12 text-fg ring-1 ring-inset ring-accent/25'
              : paneBadge !== null
                ? 'bg-panel-3/55 ring-1 ring-inset ring-line-strong/60 hover:bg-panel-3/80'
                : 'hover:bg-panel-3/65'
          } ${archived ? 'opacity-60' : ''}`}
        >
          <span
            role="status"
            aria-label={INDICATOR_LABEL[indicator]}
            title={INDICATOR_LABEL[indicator]}
            className={`size-2 shrink-0 rounded-full ${DOT[indicator]}`}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-fg">{session.title}</span>
            <span className="flex items-center gap-1.5 truncate text-[11px] text-fg-2">
              <ModelLogo model={session.model} provider={session.provider} className="size-3" />
              <span className={`truncate ${attention ? 'font-medium text-warn' : ''}`}>
                {attention ? 'Attend ta réponse' : INDICATOR_LABEL[indicator]}
              </span>
              {!busy && !attention && (
                <span className="shrink-0 text-fg-muted">
                  · {relativeDate(session.updatedAt, now)}
                </span>
              )}
              {session.worktreeBranch && !session.worktreeMergedAt && (
                <code
                  className="shrink-0 rounded bg-panel-3 px-1 py-0.2 text-[10px] text-accent"
                  title={`Worktree isolé : ${session.worktreeBranch}`}
                >
                  {session.worktreeBranch}
                </code>
              )}
            </span>
          </span>
          {paneBadge !== null && (
            <span
              aria-label={`Volet ${paneBadge}`}
              title={`Ouverte dans le volet ${paneBadge}`}
              className={`shrink-0 rounded px-1 font-mono text-[10px] ${
                selected ? 'bg-accent/20 text-accent' : 'bg-panel-3 text-fg-2'
              }`}
            >
              {paneBadge}
            </span>
          )}
          {attention && (
            <span className="size-2 shrink-0 rounded-full bg-warn" aria-label="À valider" />
          )}
        </button>
      )}
      {!editing && (
        <div className="absolute top-1.5 right-1 hidden gap-0 rounded-md border border-line/70 bg-panel-3/95 p-0.5 shadow-xs group-focus-within/row:flex group-hover/row:flex max-md:flex pointer-coarse:static pointer-coarse:flex pointer-coarse:shrink-0 pointer-coarse:border-0 pointer-coarse:bg-transparent pointer-coarse:shadow-none [&_svg]:size-3.5">
          <button
            type="button"
            aria-label={`Ouvrir « ${session.title} » côte à côte`}
            title="Ouvrir côte à côte (Ctrl+Clic)"
            data-testid="open-split"
            onClick={() => void controller.selectCode(session.id, { mode: 'split' })}
            className="rounded p-1 text-fg-2 hover:bg-panel hover:text-accent max-md:hidden"
          >
            <IconSplit />
          </button>
          <button
            type="button"
            aria-label={`Renommer « ${session.title} »`}
            onClick={() => {
              setDraft(session.title);
              setEditing(true);
            }}
            className="rounded p-1 text-fg-2 hover:bg-panel hover:text-fg max-md:size-9 max-md:flex max-md:items-center max-md:justify-center"
          >
            <IconPencil />
          </button>
          <button
            type="button"
            aria-label={
              archived ? `Désarchiver « ${session.title} »` : `Archiver « ${session.title} »`
            }
            disabled={busy}
            onClick={() => void controller.archive(session.id, !archived)}
            className="rounded p-1 text-fg-2 hover:bg-panel hover:text-fg disabled:opacity-40 max-md:size-9 max-md:flex max-md:items-center max-md:justify-center"
          >
            <IconArchive />
          </button>
          <button
            type="button"
            aria-label={`Supprimer « ${session.title} »`}
            onClick={() => setConfirming(true)}
            className="rounded p-1 text-fg-2 hover:bg-panel hover:text-danger max-md:size-9 max-md:flex max-md:items-center max-md:justify-center"
          >
            <IconTrash />
          </button>
        </div>
      )}
      {confirming && (
        <ConfirmDialog
          title="Supprimer cette session ?"
          text={`« ${session.title} » et tout son historique seront supprimés définitivement. Les fichiers du projet ne sont pas touchés.`}
          confirmLabel="Supprimer"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void controller.remove(session.id);
          }}
        />
      )}
    </li>
  );
}

/** Réglages d'un projet : réglages Claude Code de l'utilisateur (désactivés par défaut) et suppression. */
function ProjectSettings({ project, onClose }: { project: ProjectInfo; onClose: () => void }) {
  const { controller } = useRuntime();
  const [confirming, setConfirming] = useState(false);
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Réglages du projet ${project.name}`}
        className="w-full max-w-md rounded-2xl border border-line-strong bg-panel lumio-pop p-5 shadow-[var(--shadow-pop)] max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:[animation:lumy-sheet-in_0.26s_var(--ease-out)_both]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <h2 className="text-base font-semibold">{project.name}</h2>
        <p className="mt-1 font-mono text-xs break-all text-fg-2" data-testid="project-path">
          {project.path}
        </p>
        <div className="mt-5 space-y-4">
          <div>
            <label htmlFor="proj-claude-settings" className="block text-sm font-medium">
              Utiliser mes réglages Claude Code
            </label>
            <p className="mt-1 text-xs leading-relaxed text-fg-2">
              Charge ton <code className="font-mono">CLAUDE.md</code>, tes skills, hooks et plugins.
            </p>
            <select
              id="proj-claude-settings"
              value={project.claudeSettings}
              onChange={(e) =>
                void controller.updateProject(project.id, {
                  claudeSettings: e.target.value as 'inherit' | 'on' | 'off',
                })
              }
              data-testid="use-claude-settings"
              className="mt-2 h-9 w-full rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg"
            >
              <option value="inherit">Selon le défaut (Réglages)</option>
              <option value="on">Activé</option>
              <option value="off">Désactivé</option>
            </select>
          </div>
          <div>
            <label htmlFor="proj-connectors" className="block text-sm font-medium">
              Connecteurs de mon compte Claude
            </label>
            <p className="mt-1 text-xs leading-relaxed text-fg-2">
              Désactivés : la session ne charge que les serveurs MCP du registre Lumio.
            </p>
            <select
              id="proj-connectors"
              value={project.connectors}
              onChange={(e) =>
                void controller.updateProject(project.id, {
                  connectors: e.target.value as 'inherit' | 'on' | 'off',
                })
              }
              data-testid="project-connectors"
              className="mt-2 h-9 w-full rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg"
            >
              <option value="inherit">Selon le défaut (Réglages)</option>
              <option value="on">Inclus</option>
              <option value="off">Exclus</option>
            </select>
          </div>
        </div>
        <p
          role="note"
          className="mt-3 rounded-lg border border-warn/50 bg-warn/10 p-3 text-xs leading-relaxed text-warn"
          data-testid="settings-warning"
        >
          Attention : démarrage nettement plus lent (≈ 42 s avant la première réponse au lieu de ≈ 5
          s mesurés en Phase 0) et plus de quota consommé. S’applique aux prochaines sessions
          démarrées.
        </p>
        <div className="mt-5 flex items-center justify-between">
          <Button
            variant="ghost"
            className="border-danger/60 text-danger"
            onClick={() => setConfirming(true)}
          >
            Retirer le projet
          </Button>
          <Button onClick={onClose}>Fermer</Button>
        </div>
        {confirming && (
          <ConfirmDialog
            title="Retirer ce projet ?"
            text={`Le projet « ${project.name} » et ses sessions seront supprimés de Lumio. Les fichiers du dossier ne sont jamais touchés.`}
            confirmLabel="Retirer"
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setConfirming(false);
              onClose();
              void controller.removeProject(project.id);
            }}
          />
        )}
      </div>
    </div>
  );
}

function ProjectBlock({
  project,
  sessions,
  newProvider,
  newModel,
  query,
  now,
}: {
  project: ProjectInfo;
  sessions: SessionInfo[];
  newProvider: Provider;
  newModel: string;
  /** Filtre de titre (minuscules, sans espaces autour) ; vide = tout afficher. */
  query: string;
  now: number;
}) {
  const { controller, store } = useRuntime();
  const selectedCodeId = useChat((s) => s.selectedCodeId);
  const codeViewMode = useChat((s) => s.codeViewMode);
  const kanbanProjectId = useChat((s) => s.kanbanProjectId);
  const workspace = useChat((s) => s.codeWorkspace);
  const attention = useChat((s) => s.attention);
  const paneBadgeOf = (sid: string): number | null => {
    if (workspace.panes.length <= 1) return null;
    const idx = workspace.panes.findIndex((p) => p.activeSessionId === sid);
    return idx === -1 ? null : idx + 1;
  };
  const [open, setOpen] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [settings, setSettings] = useState(false);
  const matches = (s: SessionInfo) => !query || s.title.toLowerCase().includes(query);
  const live = sessions.filter((s) => s.archivedAt === null && matches(s));
  const archived = sessions.filter((s) => s.archivedAt !== null && matches(s));
  const waiting = live.filter((s) => s.status === 'waiting').length;
  const link = useChat((s) => s.link);

  return (
    <section aria-label={`Projet ${project.name}`} data-testid="project" className="mb-1">
      <div className="group/proj relative flex items-center gap-1 px-2 py-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-[10px] px-2 py-1.5 text-left transition hover:bg-panel-3/70"
        >
          <span className={`text-fg-2 transition ${open ? 'rotate-90' : ''}`}>
            <IconChevron />
          </span>
          <span className="text-accent">
            <IconFolder />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium text-fg">{project.name}</span>
            <span className="flex items-center gap-1.5 text-[11px] text-fg-2">
              {!project.available ? (
                <span className="text-danger">dossier introuvable</span>
              ) : (
                <>
                  <span className="sr-only">Local</span>
                  {project.isGit && (
                    <span className="flex items-center gap-1 truncate" data-testid="project-branch">
                      <IconBranch />
                      {project.branch ?? 'détaché'}
                    </span>
                  )}
                </>
              )}
            </span>
          </span>
          {waiting > 0 && (
            <span className="rounded-full bg-warn px-1.5 text-[10px] font-semibold text-ink tabular-nums">
              {waiting}
            </span>
          )}
        </button>
        {(() => {
          const activeWtCount = sessions.filter(
            (s) => s.worktreePath && !s.worktreeMergedAt,
          ).length;
          return (
            activeWtCount > 0 && (
              <button
                type="button"
                aria-label={`Fusionner les ${activeWtCount} branches d'agents de ${project.name}`}
                title={`Fusionner les ${activeWtCount} branches d'agents sur la branche principale`}
                data-testid="merge-worktrees"
                disabled={!project.available || link !== 'open'}
                onClick={() => void controller.loadWorktreeStatus(project.id)}
                className="shrink-0 rounded-md bg-accent/15 px-1.5 py-1 text-[10px] font-medium text-accent transition hover:bg-accent/25 disabled:opacity-40"
              >
                Fusionner ({activeWtCount})
              </button>
            )
          );
        })()}
        <div
          className={`flex items-center gap-0.5 rounded-lg border border-line/85 bg-panel/95 p-0.5 shadow-xs backdrop-blur-xs transition-opacity pointer-coarse:static pointer-coarse:border-0 pointer-coarse:bg-transparent pointer-coarse:opacity-100 max-md:opacity-100 pointer-coarse:shadow-none ${
            (codeViewMode === 'kanban' && kanbanProjectId === project.id) || project.queueActive
              ? 'opacity-100'
              : 'absolute right-2.5 opacity-0 group-focus-within/proj:opacity-100 group-hover/proj:opacity-100'
          }`}
        >
          <button
            type="button"
            aria-label={`Ouvrir le Kanban de ${project.name}`}
            title={
              project.queueActive
                ? 'Tableau Kanban (file autonome active)'
                : 'Tableau Kanban du projet'
            }
            data-testid="open-project-kanban"
            onClick={() => {
              store.actions.setCodeViewMode('kanban', project.id);
              openMobileDetail('code');
            }}
            className={`relative rounded-md p-1 transition hover:bg-panel-3 hover:text-accent max-md:size-9 max-md:flex max-md:items-center max-md:justify-center ${
              codeViewMode === 'kanban' && kanbanProjectId === project.id
                ? 'bg-panel-3 text-accent'
                : project.queueActive
                  ? 'text-accent'
                  : 'text-fg-2'
            }`}
          >
            <IconKanban />
            {project.queueActive && (
              <span
                aria-hidden
                className="thinking-dot absolute top-0.5 right-0.5 size-1.5 rounded-full bg-ok"
              />
            )}
          </button>
          {project.isGit && (
            <button
              type="button"
              aria-label={`Nouvelle session isolée (worktree) dans ${project.name}`}
              title="Nouvelle session isolée (worktree Git)"
              data-testid="new-worktree-session"
              disabled={!project.available || link !== 'open'}
              onClick={() =>
                void controller.newCodeSession(project.id, undefined, newProvider, newModel, {
                  useWorktree: true,
                })
              }
              className="rounded-md p-1 text-fg-2 transition hover:bg-panel-3 hover:text-accent disabled:opacity-40 max-md:size-9 max-md:flex max-md:items-center max-md:justify-center"
            >
              <IconBranch />
            </button>
          )}
          <button
            type="button"
            aria-label={`Nouvelle session dans ${project.name}`}
            data-testid="new-session"
            disabled={!project.available || link !== 'open'}
            onClick={() =>
              void controller.newCodeSession(project.id, undefined, newProvider, newModel)
            }
            className="rounded-md p-1 text-fg-2 transition hover:bg-panel-3 hover:text-accent disabled:opacity-40 max-md:size-9 max-md:flex max-md:items-center max-md:justify-center"
          >
            <IconPlus />
          </button>
          <button
            type="button"
            aria-label={`Réglages du projet ${project.name}`}
            onClick={() => setSettings(true)}
            className="rounded-md p-1 text-fg-2 transition hover:bg-panel-3 hover:text-fg max-md:size-9 max-md:flex max-md:items-center max-md:justify-center"
          >
            <IconSettings />
          </button>
        </div>
      </div>
      {(open || query) && (
        <div className="pl-2">
          {live.length === 0 && archived.length === 0 ? (
            <p className="px-4 py-2 text-xs text-fg-2">
              {query
                ? 'Aucune session ne correspond.'
                : 'Aucune session. Clique sur + pour en créer une.'}
            </p>
          ) : (
            <ul className="px-1">
              {live.map((s) => (
                <SessionRow
                  key={s.id}
                  session={s}
                  selected={s.id === selectedCodeId}
                  paneBadge={paneBadgeOf(s.id)}
                  attention={Boolean(attention[s.id])}
                  now={now}
                />
              ))}
            </ul>
          )}
          {archived.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                aria-expanded={showArchived}
                className="px-4 py-1 text-[11px] text-fg-2 hover:text-fg"
              >
                {showArchived || query ? 'Masquer' : 'Afficher'} les archivées ({archived.length})
              </button>
              {(showArchived || query) && (
                <ul className="px-1">
                  {archived.map((s) => (
                    <SessionRow
                      key={s.id}
                      session={s}
                      selected={s.id === selectedCodeId}
                      paneBadge={paneBadgeOf(s.id)}
                      attention={false}
                      now={now}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
      {settings && <ProjectSettings project={project} onClose={() => setSettings(false)} />}
    </section>
  );
}

export function ProjectList({
  onCollapse,
  className = '',
}: { onCollapse?: () => void; className?: string } = {}) {
  const { controller } = useRuntime();
  const settings = useChat((s) => s.settings);
  const providers = useChat((s) => s.providers);
  const enabledProviders = useMemo(
    () => enabledProviderList(settings, providers),
    [settings, providers],
  );
  const [pickedProvider, setPickedProvider] = useState<Provider | null>(null);
  const [filter, setFilter] = useState('');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const query = filter.trim().toLowerCase();
  // Par défaut : le fournisseur choisi dans les réglages s'il est connecté, sinon le premier CLI connecté.
  const isReady = (p: Provider) =>
    !providers.length || providers.some((x) => x.provider === p && x.state === 'ok');
  const newProvider: Provider =
    pickedProvider && enabledProviders.includes(pickedProvider)
      ? pickedProvider
      : enabledProviders.includes(settings.defaultCodeProvider) &&
          isReady(settings.defaultCodeProvider)
        ? settings.defaultCodeProvider
        : (enabledProviders.find(isReady) ??
          (enabledProviders.includes(settings.defaultCodeProvider)
            ? settings.defaultCodeProvider
            : enabledProviders[0]!));
  const availableModels = useMemo(
    () => modelsForProvider(newProvider, providers, settings),
    [newProvider, providers, settings],
  );
  const [pickedModel, setPickedModel] = useState<string | null>(null);
  const fallbackModel =
    (newProvider === settings.defaultCodeProvider ? settings.defaultCodeModel : undefined) ??
    availableModels[0]?.id ??
    settings.defaultModel;
  const newModel =
    pickedModel && availableModels.some((m) => m.id === pickedModel) ? pickedModel : fallbackModel;
  const projects = useChat((s) => s.projects);
  const sessions = useChat((s) => s.sessions);
  const listLoaded = useChat((s) => s.listLoaded);
  const link = useChat((s) => s.link);
  const list = useMemo(
    () => Object.values(projects).sort((a, b) => a.createdAt - b.createdAt),
    [projects],
  );
  const agentSessions = useAgentSessionIds();
  const lumySessions = useLumySessionIds();
  const sessionCount = useMemo(
    () =>
      Object.values(sessions).filter(
        (s) =>
          s.kind === 'code' &&
          s.projectId &&
          s.archivedAt === null &&
          !agentSessions.has(s.id) &&
          !lumySessions.has(s.id),
      ).length,
    [sessions, agentSessions, lumySessions],
  );
  const byProject = useMemo(() => {
    const m = new Map<string, SessionInfo[]>();
    for (const s of Object.values(sessions)) {
      // Les conversations des agents et de Lumy vivent dans leurs pages respectives, pas dans la liste du projet.
      if (s.kind !== 'code' || !s.projectId || agentSessions.has(s.id) || lumySessions.has(s.id))
        continue;
      m.set(s.projectId, [...(m.get(s.projectId) ?? []), s]);
    }
    for (const arr of m.values()) arr.sort((a, b) => b.updatedAt - a.updatedAt);
    return m;
  }, [sessions, agentSessions, lumySessions]);

  return (
    <section
      aria-label="Projets et sessions"
      className={`studio-sidebar flex w-[288px] shrink-0 flex-col overflow-hidden max-md:border-r max-md:border-line/75 ${className}`}
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3.5">
        <h2 className="font-display text-sm font-bold tracking-tight text-fg">Projets</h2>
        <div className="flex items-center gap-1">
          <Button
            variant="primary"
            size="sm"
            onClick={() => void controller.addProject()}
            data-testid="add-project"
            disabled={link !== 'open'}
            className="h-7.5 gap-1 rounded-full px-2.5 text-xs font-semibold"
          >
            <IconPlus />
            Ajouter
          </Button>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Masquer la liste des projets"
              title="Masquer la liste des projets (Ctrl+B)"
              data-testid="projects-collapse"
              className="flex size-7.5 max-md:hidden items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg"
            >
              <IconPanelLeft />
            </button>
          )}
        </div>
      </div>
      {(sessionCount > 5 || filter) && (
        <div className="shrink-0 border-b border-line/70 px-3 py-2">
          <div className="relative">
            <span
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-muted [&_svg]:size-3.5"
            >
              <IconSearch />
            </span>
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && filter) {
                  e.stopPropagation();
                  setFilter('');
                }
              }}
              placeholder="Filtrer les sessions…"
              aria-label="Filtrer les sessions"
              data-testid="session-filter"
              className="h-8 w-full rounded-lg border border-line bg-panel-2 pr-7 pl-8 text-xs text-fg outline-none transition placeholder:text-fg-muted focus:border-accent/70 focus:ring-2 focus:ring-accent/15 [&::-webkit-search-cancel-button]:hidden"
            />
            {filter && (
              <button
                type="button"
                aria-label="Effacer le filtre"
                onClick={() => setFilter('')}
                className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded text-fg-2 hover:bg-panel-3 hover:text-fg [&_svg]:size-3"
              >
                <IconX />
              </button>
            )}
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
        {!listLoaded ? (
          <div className="space-y-2 px-3 py-2" aria-busy="true" aria-label="Chargement des projets">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded-lg bg-panel-3" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-fg-2" data-testid="projects-empty">
            <span
              aria-hidden
              className="mx-auto mb-3 flex size-10 items-center justify-center rounded-xl border border-line-strong/80 bg-panel-2 text-accent [&_svg]:size-5"
            >
              <IconFolder />
            </span>
            <p className="font-medium text-fg">Aucun projet</p>
            <p className="mt-1">Ajoute un dossier pour lancer des sessions de code dessus.</p>
          </div>
        ) : (
          list.map((p) => (
            <ProjectBlock
              key={p.id}
              project={p}
              sessions={byProject.get(p.id) ?? []}
              newProvider={newProvider}
              newModel={newModel}
              query={query}
              now={now}
            />
          ))
        )}
      </div>
      <div className="border-t border-line/70 bg-panel-2/60 px-2.5 py-2">
        <p className="mb-1 text-[10px] font-medium tracking-wider text-fg-muted uppercase">
          Nouvelle session
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          <Select
            value={newProvider}
            ariaLabel="Fournisseur Code"
            title="Fournisseur de la prochaine session"
            testId="code-provider-select"
            placement="top"
            className="h-7.5 w-full min-w-0 text-xs"
            options={providerSelectOptions(enabledProviders)}
            onChange={(v) => {
              const p = v as Provider;
              setPickedProvider(p);
              const ms = modelsForProvider(p, providers, settings);
              setPickedModel(ms[0]?.id ?? null);
            }}
          />
          <Select
            value={newModel}
            ariaLabel="Modèle Code"
            title="Modèle de la prochaine session"
            testId="code-model-select"
            placement="top"
            className="h-7.5 w-full min-w-0 text-xs"
            options={modelSelectOptions(availableModels, newProvider)}
            searchPlaceholder="Rechercher un modèle…"
            onChange={setPickedModel}
          />
        </div>
      </div>
    </section>
  );
}
