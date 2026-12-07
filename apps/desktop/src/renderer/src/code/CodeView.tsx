import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { StatusBanners } from '../chat/ChatView';
import { useChat, useRuntime } from '../chat/runtime';
import { BottomPanel } from './panel/BottomPanel';
import { CodePane } from './CodePane';
import { ProjectList } from './ProjectList';
import { TodoPanel } from './TodoPanel';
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

/** Onglet Code : projets à gauche (repliable), 1 à 3 volets de sessions côte à côte, tâches et Diff/Terminal en bas. */
export function CodeView() {
  const { store, panel } = useRuntime();
  const panelOpen = useChat((s) => s.panel.open);
  const workspace = useChat((s) => s.codeWorkspace);
  const sessions = useChat((s) => s.sessions);
  const projects = useChat((s) => s.projects);
  const events = useChat((s) => (s.selectedCodeId ? s.events[s.selectedCodeId] : undefined));
  const projectId = useChat((s) =>
    s.selectedCodeId ? (s.sessions[s.selectedCodeId]?.projectId ?? null) : null,
  );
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

  // Le panneau des tâches n'occupe de la place que si l'agent du volet actif a établi un plan.
  const hasTodos = latestTodos(events ?? []).length > 0;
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

  return (
    <>
      {(!projectsCollapsed || mobile) && (
        <ProjectList onCollapse={toggleCodeProjects} className={cls.list} />
      )}
      <main className={`flex min-w-0 flex-1 flex-col bg-bg ${cls.detail}`} aria-label="Espace Code">
        <StatusBanners />
        <div className={`flex min-h-0 flex-1 ${mobile && panelOpen ? 'hidden' : ''}`}>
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
                    className="group relative w-1 shrink-0 cursor-col-resize bg-line transition hover:bg-accent/60 focus-visible:bg-accent"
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
                  className={mobile && pane.id !== workspace.activePaneId ? 'hidden' : undefined}
                  style={{
                    flex: `${ratios[i] ?? 1 / paneCount} 1 0%`,
                    minWidth: paneCount > 1 && !mobile ? MIN_PANE_WIDTH_PX : 0,
                  }}
                />
              </Fragment>
            ))}
          </div>
          {hasTodos && (
            <aside
              aria-label="Panneau latéral"
              className="flex w-[280px] shrink-0 flex-col overflow-y-auto border-l border-line bg-panel max-md:hidden"
            >
              <TodoPanel events={events} />
            </aside>
          )}
        </div>
        {/* Le panneau occupe toute la largeur de la zone : le diff côte à côte et le terminal ont besoin de place. */}
        <BottomPanel projectId={projectId} projectName={activeProjectName} />
      </main>
    </>
  );
}
