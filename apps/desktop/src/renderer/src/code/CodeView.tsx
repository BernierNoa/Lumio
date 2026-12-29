import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { enabledProviderList } from '../app/providers-ui';
import { StatusBanners } from '../chat/ChatView';
import { useChat, useRuntime } from '../chat/runtime';
import { BottomPanel } from './panel/BottomPanel';
import { CodePane } from './CodePane';
import { KanbanBoard } from './kanban/KanbanBoard';
import { OrchestratorConfigModal } from './OrchestratorConfigModal';
import { OrchestratorPanel } from './OrchestratorPanel';
import { ProjectList } from './ProjectList';
import { TodoPanel } from './TodoPanel';
import { IconCheck, IconClose, IconCode, IconFlow, IconKanban } from '../shell/icons';
import { paneClasses, useIsMobile, useMobilePane, useOpenDetailOn } from '../shell/mobile';
import { latestTodos } from './tools';
import {
  MAX_CODE_PANES,
  MIN_PANE_WIDTH_PX,
  activeCodePane,
  normalizeRatios,
  resizeAdjacentPanes,
} from './workspace-logic';

const PROJECTS_KEY = 'lumio.code.projectsCollapsed';
const projectListeners = new Set<() => void>();
let projectsCollapsedState = (() => {
  try {
    return window.localStorage.getItem(PROJECTS_KEY) === '1';
  } catch {
    return false;
  }
})();

/** Replie ou déplie la colonne Projets de l'onglet Code (utile en mode multi-volets côte à côte). */
export function toggleCodeProjects(): void {
  projectsCollapsedState = !projectsCollapsedState;
  try {
    window.localStorage.setItem(PROJECTS_KEY, projectsCollapsedState ? '1' : '0');
  } catch {
    /* stockage indisponible */
  }
  for (const l of projectListeners) l();
}

function useProjectsCollapsed(): boolean {
  return useSyncExternalStore(
    (cb) => {
      projectListeners.add(cb);
      return () => projectListeners.delete(cb);
    },
    () => projectsCollapsedState,
  );
}

/** Onglet Code : projets à gauche (repliable), 1 à 3 volets de sessions côte à côte ou vue Kanban, Diff/Terminal en bas. */
export function CodeView() {
  const { store, panel, controller, app } = useRuntime();
  const panelOpen = useChat((s) => s.panel.open);
  const workspace = useChat((s) => s.codeWorkspace);
  const sessions = useChat((s) => s.sessions);
  const projects = useChat((s) => s.projects);
  const settings = useChat((s) => s.settings);
  const providers = useChat((s) => s.providers);
  const codeViewMode = useChat((s) => s.codeViewMode);
  const kanbanProjectId = useChat((s) => s.kanbanProjectId);
  const events = useChat((s) => (s.selectedCodeId ? s.events[s.selectedCodeId] : undefined));
  const orchestratorState = useChat((s) =>
    s.selectedCodeId ? s.orchestrator[s.selectedCodeId] : undefined,
  );
  const [sideTab, setSideTab] = useState<'orchestrator' | 'todos'>('orchestrator');
  const [orchConfigOpen, setOrchConfigOpen] = useState(false);
  /** Mobile uniquement : tiroir Orchestrateur / Tâches (le panneau latéral est caché sous md). */
  const [mobileSideOpen, setMobileSideOpen] = useState(false);
  const projectId = useChat((s) =>
    s.selectedCodeId ? (s.sessions[s.selectedCodeId]?.projectId ?? null) : null,
  );
  const firstProjectId = useMemo(
    () => Object.values(projects).sort((a, b) => a.createdAt - b.createdAt)[0]?.id ?? null,
    [projects],
  );
  const activeKanbanProjectId =
    (kanbanProjectId && projects[kanbanProjectId] ? kanbanProjectId : null) ??
    projectId ??
    firstProjectId;
  const activeKanbanProject = activeKanbanProjectId ? projects[activeKanbanProjectId] : undefined;
  const projectsCollapsed = useProjectsCollapsed();
  // Mobile : un seul volet (l'actif) et la liste des projets comme écran à part (jamais « repliée »).
  const mobile = useIsMobile();
  const selectedCodeId = useChat((s) => s.selectedCodeId);
  useOpenDetailOn('code', selectedCodeId);
  // Mobile : le panneau Diff/Terminal remplace la conversation ; une session ouverte revient à la conversation.
  useEffect(() => {
    if (mobile && selectedCodeId && store.getState().panel.open) panel.toggle();
  }, [mobile, selectedCodeId, store, panel]);
  const cls = paneClasses(useMobilePane('code'));

  // Badge de projet dans BottomPanel dès que des volets affichent des projets différents.
  const multiProjectPanes = useMemo(() => {
    const pids = new Set<string>();
    for (const p of workspace.panes) {
      const pid = p.activeSessionId ? sessions[p.activeSessionId]?.projectId : null;
      if (pid) pids.add(pid);
    }
    return pids.size > 1;
  }, [workspace.panes, sessions]);

  const activeProjectName = multiProjectPanes && projectId ? projects[projectId]?.name : undefined;

  // Le panneau latéral s'affiche si la session a un plan TodoWrite OU si le mode Orchestrateur est actif / utilisé.
  const activeSession = selectedCodeId ? sessions[selectedCodeId] : undefined;
  const todoCount = latestTodos(events ?? []).length;
  const hasTodos = todoCount > 0;
  const hasOrchestrator =
    Boolean(activeSession?.orchestratorEnabled) ||
    Boolean(
      orchestratorState &&
      (orchestratorState.tasks.length > 0 || orchestratorState.runs.length > 0),
    );
  const activeWorkerCount = useMemo(() => {
    const enabledProvs = enabledProviderList(settings, providers);
    return settings.orchestrator.workers.filter(
      (w) => w.enabled && enabledProvs.includes(w.provider),
    ).length;
  }, [settings, providers]);
  const effectiveSideTab =
    hasOrchestrator && hasTodos ? sideTab : hasOrchestrator ? 'orchestrator' : 'todos';
  const sideOpen = hasTodos || hasOrchestrator;
  const orchTasks = orchestratorState?.tasks ?? [];
  const sideBadge =
    effectiveSideTab === 'orchestrator'
      ? orchTasks.length > 0
        ? `${orchTasks.filter((t) => t.status === 'completed').length}/${orchTasks.length}`
        : null
      : todoCount > 0
        ? String(todoCount)
        : null;
  const paneCount = workspace.panes.length;
  const ratios = normalizeRatios(workspace.ratios, paneCount);
  const canSplit = paneCount < MAX_CODE_PANES;

  // Raccourcis dédiés à l'espace multi-onglets / multi-volets Code (actifs uniquement sur cet onglet).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (!e.shiftKey && e.key === '\\') {
          e.preventDefault();
          store.actions.splitCodePane();
          return;
        }
        if (e.shiftKey && e.key.toLowerCase() === 'w') {
          e.preventDefault();
          const ws = store.getState().codeWorkspace;
          const pane = activeCodePane(ws);
          if (pane.activeSessionId) store.actions.closeCodeTab(pane.id, pane.activeSessionId);
          else if (ws.panes.length > 1) store.actions.closeCodePane(pane.id);
          return;
        }
        if (e.key === 'Tab') {
          e.preventDefault();
          store.actions.cycleCodeTab(e.shiftKey ? -1 : 1);
          return;
        }
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && /^[1-3]$/.test(e.key)) {
        const target = store.getState().codeWorkspace.panes[Number(e.key) - 1];
        if (target) {
          e.preventDefault();
          store.actions.focusCodePane(target.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);

  const panesRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    index: number;
    startX: number;
    width: number;
    startRatios: number[];
  } | null>(null);

  function startResize(index: number, e: PointerEvent<HTMLDivElement>) {
    const width = panesRef.current?.clientWidth ?? 0;
    if (width <= 0) return;
    drag.current = { index, startX: e.clientX, width, startRatios: [...ratios] };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function moveResize(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d) return;
    const deltaRatio = (e.clientX - d.startX) / d.width;
    const minRatio = MIN_PANE_WIDTH_PX / d.width;
    store.actions.setCodePaneRatios(
      resizeAdjacentPanes(d.startRatios, d.index, deltaRatio, minRatio),
    );
  }

  function endResize() {
    drag.current = null;
  }

  function keyResize(index: number, e: KeyboardEvent<HTMLDivElement>) {
    const step = e.key === 'ArrowRight' ? 0.04 : e.key === 'ArrowLeft' ? -0.04 : 0;
    if (!step) return;
    e.preventDefault();
    const width = panesRef.current?.clientWidth || 1000;
    store.actions.setCodePaneRatios(
      resizeAdjacentPanes(ratios, index, step, MIN_PANE_WIDTH_PX / width),
    );
  }

  const modeSwitcher = firstProjectId ? (
    <div
      role="tablist"
      aria-label="Vue de l’onglet Code"
      data-testid="code-mode-bar"
      className="inline-flex shrink-0 rounded-[10px] border border-line/85 bg-panel-2/95 p-[3px]"
    >
      <button
        type="button"
        role="tab"
        aria-selected={codeViewMode === 'sessions'}
        data-testid="code-mode-sessions"
        onClick={() => store.actions.setCodeViewMode('sessions')}
        className={`inline-flex h-6.5 items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-medium transition [&_svg]:size-3.5 ${
          codeViewMode === 'sessions'
            ? 'bg-panel-3 text-fg shadow-xs ring-1 ring-inset ring-line-strong/70'
            : 'text-fg-2 hover:text-fg'
        }`}
      >
        <IconCode />
        Sessions
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={codeViewMode === 'kanban'}
        data-testid="code-mode-kanban"
        onClick={() => store.actions.setCodeViewMode('kanban', activeKanbanProjectId)}
        className={`inline-flex h-6.5 items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-medium transition [&_svg]:size-3.5 ${
          codeViewMode === 'kanban'
            ? 'bg-panel-3 text-fg shadow-xs ring-1 ring-inset ring-line-strong/70'
            : 'text-fg-2 hover:text-fg'
        }`}
      >
        <IconKanban />
        Kanban
        {activeKanbanProject?.queueActive && (
          <span className="thinking-dot size-1.5 rounded-full bg-ok" title="File autonome active" />
        )}
      </button>
    </div>
  ) : null;

  /** Contenu du panneau latéral (onglets + Orchestrateur ou Tâches), partagé entre l'aside desktop et le tiroir mobile. */
  const sideBody = (
    <>
      {hasOrchestrator && hasTodos && (
        <div
          role="tablist"
          aria-label="Vues du panneau latéral"
          className="flex shrink-0 border-b border-line/70 px-2 pt-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={effectiveSideTab === 'orchestrator'}
            onClick={() => setSideTab('orchestrator')}
            className={`flex-1 border-b-2 px-2 py-1.5 text-xs font-medium transition ${
              effectiveSideTab === 'orchestrator'
                ? 'border-accent text-accent'
                : 'border-transparent text-fg-2 hover:text-fg'
            }`}
          >
            Orchestrateur
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={effectiveSideTab === 'todos'}
            onClick={() => setSideTab('todos')}
            className={`flex-1 border-b-2 px-2 py-1.5 text-xs font-medium transition ${
              effectiveSideTab === 'todos'
                ? 'border-accent text-accent'
                : 'border-transparent text-fg-2 hover:text-fg'
            }`}
          >
            Tâches
          </button>
        </div>
      )}
      {effectiveSideTab === 'orchestrator' && activeSession ? (
        <OrchestratorPanel
          state={orchestratorState}
          enabled={Boolean(activeSession.orchestratorEnabled)}
          activeWorkerCount={activeWorkerCount}
          onConfigure={() => setOrchConfigOpen(true)}
          onStopRun={(runId) => void controller.stopOrchestratorRun(activeSession.id, runId)}
          onClear={() => void controller.clearOrchestrator(activeSession.id)}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <TodoPanel events={events} />
        </div>
      )}
    </>
  );

  return (
    <>
      {(!projectsCollapsed || mobile) && (
        <ProjectList onCollapse={toggleCodeProjects} className={cls.list} />
      )}
      <main
        className={`flex min-w-0 flex-1 flex-col md:gap-2.5 ${cls.detail}`}
        aria-label="Espace Code"
      >
        <StatusBanners />
        {codeViewMode === 'kanban' ? (
          <div className="studio-pane flex min-h-0 flex-1 flex-col overflow-hidden">
            {firstProjectId && (
              <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line/70 bg-panel/60 px-3">
                {modeSwitcher}
                {activeKanbanProject && (
                  <span className="truncate font-display text-sm font-semibold text-fg">
                    {activeKanbanProject.name}
                  </span>
                )}
              </div>
            )}
            <KanbanBoard
              projectId={activeKanbanProjectId}
              onSelectProject={(pid) => store.actions.setCodeViewMode('kanban', pid)}
              onOpenSession={(sid, openDiff) => {
                store.actions.setCodeViewMode('sessions');
                void controller.selectCode(sid);
                if (openDiff) panel.show('diff');
              }}
            />
          </div>
        ) : (
          <>
            {sideOpen && !panelOpen && (
              <div className="flex shrink-0 justify-end px-2.5 pt-2 md:hidden">
                <button
                  type="button"
                  data-testid="mobile-side-panel-btn"
                  aria-haspopup="dialog"
                  aria-expanded={mobileSideOpen}
                  onClick={() => setMobileSideOpen(true)}
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line/85 bg-panel-2/95 px-3 text-xs font-medium text-fg shadow-xs transition hover:border-accent/50 [&_svg]:size-3.5 [&_svg]:text-accent"
                >
                  {effectiveSideTab === 'orchestrator' ? <IconFlow /> : <IconCheck />}
                  {effectiveSideTab === 'orchestrator' ? 'Orchestrateur' : 'Tâches'}
                  {sideBadge && <span className="font-mono text-[10px] text-fg-2">{sideBadge}</span>}
                </button>
              </div>
            )}
            <div
              className={`studio-pane flex min-h-0 flex-1 overflow-hidden ${mobile && panelOpen ? 'hidden' : ''}`}
            >
              <div ref={panesRef} className="flex min-h-0 min-w-0 flex-1 overflow-x-auto">
                {workspace.panes.map((pane, i) => (
                  <Fragment key={pane.id}>
                    {i > 0 && !mobile && (
                      <div
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Redimensionner les volets ${i} et ${i + 1}`}
                        tabIndex={0}
                        data-testid="pane-resize"
                        onPointerDown={(e) => startResize(i - 1, e)}
                        onPointerMove={moveResize}
                        onPointerUp={endResize}
                        onKeyDown={(e) => keyResize(i - 1, e)}
                        className="group relative z-10 w-px shrink-0 cursor-col-resize bg-line/80 transition-colors before:absolute before:inset-y-0 before:-inset-x-[3px] before:content-[''] hover:bg-accent/70 hover:shadow-[0_0_0_1px_var(--accent)] focus-visible:bg-accent focus-visible:outline-none"
                      />
                    )}
                    <CodePane
                      pane={pane}
                      paneIndex={i}
                      paneCount={paneCount}
                      isActive={pane.id === workspace.activePaneId}
                      canSplit={canSplit}
                      projectsCollapsed={projectsCollapsed}
                      onToggleProjects={toggleCodeProjects}
                      leading={i === 0 ? modeSwitcher : undefined}
                      className={
                        mobile && pane.id !== workspace.activePaneId ? 'hidden' : undefined
                      }
                      style={{
                        flex: `${ratios[i] ?? 1 / paneCount} 1 0%`,
                        minWidth: paneCount > 1 && !mobile ? MIN_PANE_WIDTH_PX : 0,
                      }}
                    />
                  </Fragment>
                ))}
              </div>
              {sideOpen && (
                <aside
                  aria-label="Panneau latéral"
                  className="flex w-[310px] shrink-0 flex-col overflow-hidden border-l border-line/70 bg-panel max-md:hidden"
                >
                  {sideBody}
                </aside>
              )}
            </div>
            {mobileSideOpen && sideOpen && (
              <div
                data-testid="mobile-side-panel-sheet"
                className="fixed inset-0 z-50 flex items-end bg-bg/70 backdrop-blur-[2px] lumio-fade md:hidden"
                onClick={() => setMobileSideOpen(false)}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Orchestrateur et tâches"
                  className="lumy-sheet flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-line-strong bg-panel pb-[env(safe-area-inset-bottom)] shadow-[var(--shadow-pop)]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="relative flex shrink-0 items-center justify-end px-2 pt-2">
                    <span
                      aria-hidden
                      className="pointer-events-none absolute top-2 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full bg-line-strong"
                    />
                    <button
                      type="button"
                      onClick={() => setMobileSideOpen(false)}
                      aria-label="Fermer le panneau"
                      data-testid="mobile-side-panel-close"
                      className="flex size-10 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg [&_svg]:size-4"
                    >
                      <IconClose />
                    </button>
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col">{sideBody}</div>
                </div>
              </div>
            )}
            {/* Le panneau occupe toute la largeur de la zone : le diff côte à côte et le terminal ont besoin de place. */}
            <BottomPanel projectId={projectId} projectName={activeProjectName} />
            {orchConfigOpen && activeSession && (
              <OrchestratorConfigModal
                sessionEnabled={Boolean(activeSession.orchestratorEnabled)}
                working={activeSession.status === 'working' || activeSession.status === 'waiting'}
                config={settings.orchestrator}
                settings={settings}
                providers={providers}
                onToggleSession={(next) =>
                  void controller.setSessionTools(activeSession.id, { orchestratorEnabled: next })
                }
                onUpdateConfig={(next) => void app.updateSettings({ orchestrator: next })}
                onClose={() => setOrchConfigOpen(false)}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}
