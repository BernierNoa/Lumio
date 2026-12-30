import { Button } from '@lumio/ui';
import type { KanbanColumn, KanbanQueueConfig, KanbanTaskInfo } from '@lumio/protocol';
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { useStore } from 'zustand';
import { useChat, useRuntime } from '../../chat/runtime';
import {
  IconPause,
  IconPlay,
  IconPlus,
  IconSettings,
} from '../../shell/icons';
import { useIsMobile } from '../../shell/mobile';
import { KANBAN_DRAG_MIME, KanbanCard } from './KanbanCard';
import { KanbanConfigPopover } from './KanbanConfigPopover';
import { KanbanTaskModal, type KanbanTaskFormValues } from './KanbanTaskModal';

const COLUMNS: readonly { id: KanbanColumn; title: string; dot: string }[] = [
  { id: 'todo', title: 'À faire', dot: 'bg-fg-2' },
  { id: 'in_progress', title: 'En cours', dot: 'bg-accent' },
  { id: 'review', title: 'À relire', dot: 'bg-warn' },
  { id: 'done', title: 'Terminé', dot: 'bg-ok' },
];

export function KanbanBoard({
  projectId,
  onSelectProject,
  onOpenSession,
}: {
  projectId: string | null;
  onSelectProject: (projectId: string) => void;
  onOpenSession: (sessionId: string, openDiff?: boolean) => void;
}) {
  const { kanban } = useRuntime();
  const projects = useChat((s) => s.projects);
  const sessions = useChat((s) => s.sessions);
  const link = useChat((s) => s.link);
  const mobile = useIsMobile();

  const tasksByProject = useStore(kanban.store, (s) => s.tasksByProject);
  const queueByProject = useStore(kanban.store, (s) => s.queueByProject);
  const ciByTask = useStore(kanban.store, (s) => s.ciByTask);
  const busyTasks = useStore(kanban.store, (s) => s.busyTasks);

  const projectList = useMemo(
    () => Object.values(projects).sort((a, b) => a.createdAt - b.createdAt),
    [projects],
  );
  const activeProject = projectId ? projects[projectId] : projectList[0];
  const effectiveProjectId = activeProject?.id ?? null;

  const [mobileCol, setMobileCol] = useState<KanbanColumn>('todo');
  const [dragOverCol, setDragOverCol] = useState<KanbanColumn | null>(null);
  const [editingTask, setEditingTask] = useState<KanbanTaskInfo | 'new' | null>(null);
  const [configOpen, setConfigOpen] = useState(false);

  useEffect(() => {
    if (effectiveProjectId && link === 'open') {
      void kanban.load(effectiveProjectId);
    }
  }, [effectiveProjectId, link, kanban]);

  const tasks = useMemo(
    () => (effectiveProjectId ? (tasksByProject[effectiveProjectId] ?? []) : []),
    [effectiveProjectId, tasksByProject],
  );

  const queue: KanbanQueueConfig = useMemo(() => {
    if (effectiveProjectId && queueByProject[effectiveProjectId]) {
      return queueByProject[effectiveProjectId]!;
    }
    return {
      projectId: effectiveProjectId ?? '',
      verifyCommand: activeProject?.verifyCommand ?? null,
      maxConcurrentTasks: activeProject?.maxConcurrentTasks ?? 2,
      queueActive: Boolean(activeProject?.queueActive),
      webhookConfigured: Boolean(activeProject?.kanbanWebhookConfigured),
      reviewProvider: null,
      reviewModel: null,
    };
  }, [effectiveProjectId, queueByProject, activeProject]);

  const byColumn = useMemo(() => {
    const map: Record<KanbanColumn, KanbanTaskInfo[]> = {
      todo: [],
      in_progress: [],
      review: [],
      done: [],
    };
    for (const t of tasks) {
      map[t.column].push(t);
    }
    for (const list of Object.values(map)) {
      list.sort((a, b) => a.position - b.position || a.createdAt - b.createdAt);
    }
    return map;
  }, [tasks]);

  const activeCount = byColumn.in_progress.length;
  const offline = link !== 'open';

  if (!activeProject || !effectiveProjectId) {
    return (
      <div
        className="flex flex-1 flex-col items-center justify-center p-8 text-center text-sm text-fg-2"
        data-testid="kanban-no-project"
      >
        <p className="font-medium text-fg">Aucun projet sélectionné</p>
        <p className="mt-1 max-w-sm text-xs">
          Ajoute un projet Git dans la colonne de gauche pour utiliser le tableau Kanban et la file
          autonome.
        </p>
      </div>
    );
  }

  function handleDrop(column: KanbanColumn, e: DragEvent<HTMLElement>) {
    e.preventDefault();
    setDragOverCol(null);
    const taskId = e.dataTransfer.getData(KANBAN_DRAG_MIME);
    if (!taskId) return;
    const task = tasks.find((t) => t.id === taskId);
    if (!task || task.column === column) return;
    if (column === 'in_progress' && task.column === 'todo' && !task.sessionId) {
      void kanban.startTask(task.id);
    } else {
      void kanban.move(task.id, column);
    }
  }

  async function handleSaveTask(values: KanbanTaskFormValues) {
    if (!effectiveProjectId) return;
    if (editingTask === 'new') {
      await kanban.create({
        projectId: effectiveProjectId,
        title: values.title,
        description: values.description,
        priority: values.priority,
        provider: values.provider,
        model: values.model,
        effort: values.effort,
        maxRetries: values.maxRetries,
      });
    } else if (editingTask) {
      await kanban.update(editingTask.id, {
        title: values.title,
        description: values.description,
        priority: values.priority,
        provider: values.provider,
        model: values.model,
        effort: values.effort,
        maxRetries: values.maxRetries,
      });
    }
    setEditingTask(null);
  }

  const visibleColumns = mobile ? COLUMNS.filter((c) => c.id === mobileCol) : COLUMNS;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg" data-testid="kanban-board">
      {/* Barre supérieure du projet */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-panel px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {projectList.length > 1 ? (
            <select
              aria-label="Projet Kanban"
              value={effectiveProjectId}
              onChange={(e) => onSelectProject(e.target.value)}
              data-testid="kanban-project-select"
              className="h-8 max-w-[200px] truncate rounded-lg border border-line bg-panel-2 px-2.5 text-sm font-semibold text-fg max-md:min-h-10 max-md:text-base"
            >
              {projectList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          ) : (
            <h2 className="truncate text-sm font-semibold text-fg">{activeProject.name}</h2>
          )}

          {/* Compteur d'agents actifs */}
          <span
            data-testid="kanban-active-counter"
            title="Agents actifs / parallélisme maximal"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-xs ${
              activeCount > 0
                ? 'border-accent/40 bg-accent/15 text-accent'
                : 'border-line bg-panel-2 text-fg-2'
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                activeCount > 0 ? 'thinking-dot bg-accent' : 'bg-fg-2/60'
              }`}
            />
            {activeCount}/{queue.maxConcurrentTasks}
          </span>

          {queue.verifyCommand && (
            <span
              className="hidden truncate rounded-md border border-line bg-panel-2 px-2 py-0.5 font-mono text-[11px] text-fg-2 lg:inline-block lg:max-w-[260px]"
              title={`Commande de vérification : ${queue.verifyCommand}`}
            >
              ✓ {queue.verifyCommand}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={queue.queueActive ? 'primary' : 'ghost'}
            size="sm"
            disabled={offline || !activeProject.available}
            data-testid="kanban-toggle-queue"
            className="max-md:min-h-10"
            onClick={() =>
              void kanban.setQueue(effectiveProjectId, { queueActive: !queue.queueActive })
            }
          >
            {queue.queueActive ? <IconPause /> : <IconPlay />}
            {queue.queueActive ? 'Pause file' : 'Lancer la file'}
          </Button>

          <Button
            variant="primary"
            size="sm"
            disabled={offline}
            data-testid="kanban-new-task"
            className="max-md:min-h-10"
            onClick={() => setEditingTask('new')}
          >
            <IconPlus />
            Nouvelle tâche
          </Button>

          <button
            type="button"
            disabled={offline}
            onClick={() => setConfigOpen(true)}
            aria-label="Configurer la file autonome du projet"
            title="Configuration : vérification, parallélisme, webhook GitHub"
            data-testid="kanban-config-open"
            className="flex h-8 items-center gap-1.5 rounded-lg border border-line bg-panel-2 px-2.5 text-xs text-fg-2 transition hover:border-line-strong hover:text-fg disabled:opacity-40 max-md:min-h-10"
          >
            <IconSettings />
            <span className="max-sm:hidden">Config</span>
          </button>
        </div>
      </header>

      {/* Mobile : onglets par colonne */}
      {mobile && (
        <div
          role="tablist"
          aria-label="Colonnes Kanban"
          className="grid grid-cols-4 border-b border-line bg-panel px-1.5 py-1.5"
        >
          {COLUMNS.map((col) => {
            const active = mobileCol === col.id;
            const count = byColumn[col.id].length;
            return (
              <button
                key={col.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMobileCol(col.id)}
                className={`flex flex-col items-center rounded-lg px-1 py-1 text-[11px] font-medium transition max-md:min-h-10 max-md:justify-center max-md:px-3 ${
                  active ? 'bg-panel-3 text-accent' : 'text-fg-2 hover:text-fg'
                }`}
              >
                <span className="truncate">{col.title}</span>
                <span className="font-mono text-[10px] opacity-80">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Colonnes */}
      <div className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden p-3">
        <div
          className={
            mobile
              ? 'flex h-full flex-col'
              : 'grid h-full min-w-[820px] grid-cols-4 gap-3'
          }
        >
          {visibleColumns.map((col) => {
            const list = byColumn[col.id];
            const isDropTarget = dragOverCol === col.id;
            return (
              <section
                key={col.id}
                aria-label={col.title}
                data-testid={`kanban-col-${col.id}`}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(KANBAN_DRAG_MIME)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  setDragOverCol(col.id);
                }}
                onDragLeave={() => setDragOverCol((cur) => (cur === col.id ? null : cur))}
                onDrop={(e) => handleDrop(col.id, e)}
                className={`flex min-h-0 flex-1 flex-col rounded-xl border bg-panel/70 transition ${
                  isDropTarget ? 'border-accent ring-1 ring-accent/60' : 'border-line'
                }`}
              >
                <div className="flex shrink-0 items-center justify-between border-b border-line/70 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className={`size-2 rounded-full ${col.dot}`} />
                    <h3 className="text-xs font-semibold tracking-wide text-fg uppercase">
                      {col.title}
                    </h3>
                  </div>
                  <span className="rounded-full bg-panel-3 px-2 py-0.5 font-mono text-[11px] text-fg-2">
                    {list.length}
                  </span>
                </div>

                <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
                  {list.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-line/80 px-3 py-6 text-center text-xs text-fg-2/70">
                      {col.id === 'todo'
                        ? 'Aucune tâche en attente.'
                        : col.id === 'in_progress'
                          ? 'Aucun agent actif.'
                          : col.id === 'review'
                            ? 'Rien à relire.'
                            : 'Aucune tâche terminée.'}
                    </div>
                  ) : (
                    list.map((task) => (
                      <KanbanCard
                        key={task.id}
                        task={task}
                        session={task.sessionId ? sessions[task.sessionId] : undefined}
                        ci={ciByTask[task.id]}
                        busy={busyTasks[task.id]}
                        disabled={offline}
                        onStart={(t) => void kanban.startTask(t.id)}
                        onStop={(t) => void kanban.stopTask(t.id)}
                        onEdit={(t) => setEditingTask(t)}
                        onDelete={(t) => void kanban.remove(t.id)}
                        onMove={(t, target) => void kanban.move(t.id, target)}
                        onOpenSession={onOpenSession}
                        onMerge={(t) => void kanban.mergeTask(t.id)}
                        onCreatePr={(t) => void kanban.createPr(t.id)}
                        onCheckCi={(t) => void kanban.checkCi(t.id)}
                        onFixCi={(t) => void kanban.fixCi(t.id)}
                      />
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {editingTask && (
        <KanbanTaskModal
          initial={editingTask === 'new' ? null : editingTask}
          onCancel={() => setEditingTask(null)}
          onSave={handleSaveTask}
        />
      )}

      {configOpen && (
        <KanbanConfigPopover
          projectId={effectiveProjectId}
          projectName={activeProject.name}
          queue={queue}
          onClose={() => setConfigOpen(false)}
        />
      )}
    </div>
  );
}
