import { useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { useChat, useRuntime } from '../chat/runtime';
import { IconClose, IconPanelLeft, IconPlus, IconSplit } from '../shell/icons';
import { INDICATOR_LABEL, indicatorOf, type SessionIndicator } from './attention';
import type { CodePane } from './workspace-logic';

const DRAG_MIME = 'application/x-lumio-code-tab';

const DOT: Record<SessionIndicator, string> = {
  running: 'thinking-dot bg-accent',
  waiting: 'bg-warn shadow-[0_0_8px_var(--color-warn)]',
  done: 'bg-fg-2',
  error: 'bg-danger',
  idle: 'border border-fg-2',
};

interface DragPayload {
  sessionId: string;
  fromPaneId: string;
}

function readDrag(e: DragEvent): DragPayload | null {
  try {
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DragPayload>;
    if (typeof parsed.sessionId === 'string' && typeof parsed.fromPaneId === 'string') {
      return { sessionId: parsed.sessionId, fromPaneId: parsed.fromPaneId };
    }
    return null;
  } catch {
    return null;
  }
}

export interface CodeTabBarProps {
  pane: CodePane;
  paneIndex: number;
  paneCount: number;
  isActivePane: boolean;
  canSplit: boolean;
  projectsCollapsed?: boolean;
  onToggleProjects?: () => void;
  leading?: ReactNode;
}

/** Barre d'onglets d'un volet Code : statut en direct, fermeture, glisser-déposer et scission côte à côte. */
export function CodeTabBar({
  pane,
  paneIndex,
  paneCount,
  isActivePane,
  canSplit,
  projectsCollapsed,
  onToggleProjects,
  leading,
}: CodeTabBarProps) {
  const { store, controller } = useRuntime();
  const sessions = useChat((s) => s.sessions);
  const projects = useChat((s) => s.projects);
  const attention = useChat((s) => s.attention);
  const link = useChat((s) => s.link);
  const [dropOver, setDropOver] = useState(false);

  // Affiche le nom du projet sur les onglets dès que le volet mêle plusieurs projets.
  const multiProject = useMemo(() => {
    const ids = new Set<string>();
    for (const sid of pane.tabs) {
      const pid = sessions[sid]?.projectId;
      if (pid) ids.add(pid);
    }
    return ids.size > 1;
  }, [pane.tabs, sessions]);

  const activeSession = pane.activeSessionId ? sessions[pane.activeSessionId] : undefined;
  const fallbackProjectId =
    activeSession?.projectId ??
    Object.values(projects)
      .sort((a, b) => a.createdAt - b.createdAt)
      .find((p) => p.available)?.id ??
    null;

  function onBarDragOver(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDropOver(true);
  }

  function onBarDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDropOver(false);
    const data = readDrag(e);
    if (!data) return;
    store.actions.moveCodeTab(data.sessionId, data.fromPaneId, pane.id);
  }

  function onTabDrop(e: DragEvent<HTMLDivElement>, targetIndex: number) {
    e.preventDefault();
    e.stopPropagation();
    setDropOver(false);
    const data = readDrag(e);
    if (!data) return;
    store.actions.moveCodeTab(data.sessionId, data.fromPaneId, pane.id, targetIndex);
  }

  return (
    <div
      data-testid="code-tabbar"
      onDragOver={onBarDragOver}
      onDragLeave={() => setDropOver(false)}
      onDrop={onBarDrop}
      className={`flex h-11 shrink-0 items-center gap-1.5 border-b border-line/70 bg-panel px-2 transition ${
        dropOver ? 'ring-1 ring-inset ring-accent' : ''
      } ${paneCount > 1 && !isActivePane ? 'opacity-80' : ''}`}
    >
      {paneIndex === 0 && projectsCollapsed && onToggleProjects && (
        <button
          type="button"
          onClick={onToggleProjects}
          aria-label="Afficher la liste des projets"
          title="Afficher la liste des projets"
          data-testid="projects-expand"
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-fg-2 transition hover:bg-panel-3 hover:text-fg max-md:hidden"
        >
          <IconPanelLeft />
        </button>
      )}
      {leading && (
        <>
          {leading}
          <span aria-hidden className="h-4 w-px shrink-0 bg-line/80" />
        </>
      )}

      <div
        role="tablist"
        aria-label={`Onglets du volet ${paneIndex + 1}`}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
      >
        {pane.tabs.length === 0 ? (
          <span className="px-2 text-xs text-fg-2">
            {paneCount > 1 ? `Volet ${paneIndex + 1} · vide` : 'Aucun onglet ouvert'}
          </span>
        ) : (
          pane.tabs.map((sid, idx) => {
            const s = sessions[sid];
            if (!s) return null;
            const selected = pane.activeSessionId === sid;
            const indicator = indicatorOf(s);
            const hasAttention = Boolean(attention[sid]);
            const project = s.projectId ? projects[s.projectId] : undefined;

            return (
              <div
                key={sid}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    DRAG_MIME,
                    JSON.stringify({ sessionId: sid, fromPaneId: pane.id } satisfies DragPayload),
                  );
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                }}
                onDrop={(e) => onTabDrop(e, idx)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    store.actions.closeCodeTab(pane.id, sid);
                  }
                }}
                data-testid="code-tab"
                data-session-id={sid}
                data-active={selected || undefined}
                className={`group/tab relative flex h-8 max-w-[240px] min-w-[7rem] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition ${
                  selected
                    ? isActivePane
                      ? 'border-line-strong bg-bg text-fg shadow-xs'
                      : 'border-line bg-panel-2 text-fg'
                    : 'border-transparent text-fg-2 hover:bg-panel-3 hover:text-fg'
                }`}
              >
                {selected && isActivePane && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-accent"
                  />
                )}
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  title={`${s.title}${project ? ` · ${project.name}` : ''} (${INDICATOR_LABEL[indicator]})`}
                  onClick={() => void controller.selectCode(sid, { targetPaneId: pane.id })}
                  className="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span
                    aria-label={INDICATOR_LABEL[indicator]}
                    className={`size-1.5 shrink-0 rounded-full ${DOT[indicator]}`}
                  />
                  <span className={`truncate ${selected ? 'font-medium' : ''}`}>{s.title}</span>
                  {multiProject && project && (
                    <span className="hidden truncate text-[10px] text-fg-2 sm:inline">
                      · {project.name}
                    </span>
                  )}
                  {hasAttention && !selected && (
                    <span
                      aria-label="À valider"
                      className="size-1.5 shrink-0 rounded-full bg-warn"
                    />
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Fermer l’onglet « ${s.title} »`}
                  title="Fermer l’onglet (Ctrl+Maj+W)"
                  data-testid="code-tab-close"
                  onClick={(e) => {
                    e.stopPropagation();
                    store.actions.closeCodeTab(pane.id, sid);
                  }}
                  className={`flex size-4 shrink-0 items-center justify-center rounded text-fg-2 transition hover:bg-panel-3 hover:text-fg ${
                    selected
                      ? 'opacity-70 hover:opacity-100'
                      : 'opacity-0 pointer-coarse:opacity-100 group-focus-within/tab:opacity-100 group-hover/tab:opacity-100'
                  }`}
                >
                  <span className="scale-75">
                    <IconClose />
                  </span>
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="flex shrink-0 items-center gap-0.5 pl-1">
        <button
          type="button"
          aria-label="Nouvelle session dans ce volet"
          title="Nouvelle session dans ce volet"
          data-testid="code-tab-new"
          disabled={!fallbackProjectId || link !== 'open'}
          onClick={() => {
            if (!fallbackProjectId) return;
            void controller.newCodeSession(fallbackProjectId, undefined, undefined, undefined, {
              targetPaneId: pane.id,
            });
          }}
          className="flex size-7 items-center justify-center rounded-md text-fg-2 transition hover:bg-panel-3 hover:text-accent disabled:opacity-40"
        >
          <IconPlus />
        </button>
        {canSplit && (
          <button
            type="button"
            aria-label="Scinder côte à côte"
            title="Ouvrir un volet côte à côte (Ctrl+\)"
            data-testid="code-pane-split"
            onClick={() => store.actions.splitCodePane()}
            className="flex size-7 items-center justify-center rounded-md text-fg-2 transition hover:bg-panel-3 hover:text-accent max-md:hidden"
          >
            <IconSplit />
          </button>
        )}
        {paneCount > 1 && (
          <button
            type="button"
            aria-label={`Fermer le volet ${paneIndex + 1}`}
            title="Fermer ce volet"
            data-testid="code-pane-close"
            onClick={() => store.actions.closeCodePane(pane.id)}
            className="flex size-7 items-center justify-center rounded-md text-fg-2 transition hover:bg-panel-3 hover:text-danger"
          >
            <IconClose />
          </button>
        )}
      </div>
    </div>
  );
}
