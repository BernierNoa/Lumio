import { Button, Input, Select } from '@lumio/ui';
import type { KanbanColumn, KanbanTaskInfo, LumyKanbanSettings } from '@lumio/protocol';
import { useEffect, useMemo, useState, type DragEvent, type FormEvent } from 'react';
import { useStore } from 'zustand';
import { enabledProviderList } from '../app/providers-ui';
import { useChat, useRuntime } from '../chat/runtime';
import { useLumy } from '../lumy/hooks';
import { navigate } from '../router';
import { IconPause, IconPlay, IconPlus, IconSettings } from '../shell/icons';
import { openMobileDetail, useIsMobile } from '../shell/mobile';
import { KANBAN_DRAG_MIME, KanbanCard } from './KanbanCard';
import { KanbanConfigPopover } from './KanbanConfigPopover';
import { KanbanTaskModal, type KanbanTaskFormValues } from './KanbanTaskModal';
import { LumyActivationModal } from './LumyActivationModal';
import { LumySupervisorBar } from './LumySupervisorBar';
import { LumySupervisorSettings } from './LumySupervisorSettings';

const COLUMNS: readonly { id: KanbanColumn; title: string; dot: string; empty: string }[] = [
  { id: 'idea', title: 'Idées', dot: 'bg-fg-2/60', empty: 'Note une idée, même en une ligne.' },
  { id: 'todo', title: 'Prêt', dot: 'bg-fg-2', empty: 'Aucune tâche en attente.' },
  { id: 'in_progress', title: 'En cours', dot: 'bg-accent', empty: 'Aucun agent actif.' },
  { id: 'review', title: 'À relire', dot: 'bg-warn', empty: 'Rien à relire.' },
  { id: 'done', title: 'Livré', dot: 'bg-ok', empty: 'Aucune tâche terminée.' },
];

/** Page Kanban : les idées de tous les projets, menées par Lumy jusqu'à la branche principale. */
export function KanbanView() {
  const { kanban, store, controller, panel, app } = useRuntime();
  const projects = useChat((s) => s.projects);
  const sessions = useChat((s) => s.sessions);
  const settings = useChat((s) => s.settings);
  const providers = useChat((s) => s.providers);
  const offline = useChat((s) => s.link) !== 'open';
  const filter = useChat((s) => s.kanbanProjectId);
  const orbStyle = useLumy((s) => s.snapshot?.profile.orbStyle) ?? 'orb';
  const mobile = useIsMobile();

  const tasksByProject = useStore(kanban.store, (s) => s.tasksByProject);
  const queueByProject = useStore(kanban.store, (s) => s.queueByProject);
  const ciByTask = useStore(kanban.store, (s) => s.ciByTask);
  const busyTasks = useStore(kanban.store, (s) => s.busyTasks);
  const supervisor = useStore(kanban.store, (s) => s.supervisor);

  const projectList = useMemo(
    () => Object.values(projects).sort((a, b) => a.createdAt - b.createdAt),
    [projects],
  );
  const project = filter ? projects[filter] : undefined;
  const queue = project ? queueByProject[project.id] : undefined;
  const config = settings.lumyKanban;

  const [ideaTitle, setIdeaTitle] = useState('');
  const [ideaProject, setIdeaProject] = useState<string | null>(null);
  const [mobileCol, setMobileCol] = useState<KanbanColumn>('idea');
  const [dragOverCol, setDragOverCol] = useState<KanbanColumn | null>(null);
  const [editingTask, setEditingTask] = useState<KanbanTaskInfo | 'new' | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [lumyOpen, setLumyOpen] = useState(false);
  const [activateOpen, setActivateOpen] = useState(false);

  useEffect(() => {
    if (!offline) void kanban.load();
  }, [offline, kanban]);

  const tasks = useMemo(
    () =>
      (project ? [project] : projectList)
        .flatMap((p) => tasksByProject[p.id] ?? [])
        .sort((a, b) => a.position - b.position || a.createdAt - b.createdAt),
    [project, projectList, tasksByProject],
  );

  const targetProjectId =
    project?.id ??
    (ideaProject && projects[ideaProject] ? ideaProject : undefined) ??
    projectList[0]?.id;

  if (!targetProjectId) {
    return (
      <div
        className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
        data-testid="kanban-no-project"
      >
        <p className="text-sm font-medium text-fg">Ajoute d’abord un projet</p>
        <p className="max-w-sm text-xs text-fg-2">
          Le Kanban réalise tes idées dans tes projets Git. Ajoute un dossier depuis l’onglet Code.
        </p>
        <Button size="sm" variant="primary" onClick={() => navigate('code')}>
          Ouvrir Code
        </Button>
      </div>
    );
  }

  const configure = (patch: Partial<LumyKanbanSettings>) =>
    void app.updateSettings({ lumyKanban: { ...config, ...patch } });

  async function addIdea(e: FormEvent) {
    e.preventDefault();
    const title = ideaTitle.trim();
    if (!title || !targetProjectId) return;
    setIdeaTitle('');
    const created = await kanban.create({
      projectId: targetProjectId,
      title: title.slice(0, 300),
      // Une idée dictée peut dépasser la taille d'un titre : rien n'est perdu.
      ...(title.length > 300 ? { description: title } : {}),
      column: 'idea',
    });
    if (!created) setIdeaTitle((cur) => cur || title);
  }

  /** « En cours » veut dire qu'un agent travaille : y déposer une carte la lance. */
  function moveTask(task: KanbanTaskInfo, column: KanbanColumn) {
    if (task.column === column) return;
    if (column === 'in_progress' && (task.column === 'todo' || task.column === 'idea'))
      void kanban.startTask(task.id);
    else if (task.column === 'in_progress' && column === 'todo') void kanban.stopTask(task.id);
    else void kanban.move(task.id, column);
  }

  function handleDrop(column: KanbanColumn, e: DragEvent<HTMLElement>) {
    e.preventDefault();
    setDragOverCol(null);
    const id = e.dataTransfer.getData(KANBAN_DRAG_MIME);
    const task = tasks.find((t) => t.id === id);
    if (task) moveTask(task, column);
  }

  async function handleSaveTask({ projectId, ...values }: KanbanTaskFormValues) {
    if (editingTask === 'new') await kanban.create({ projectId, ...values });
    else if (editingTask) await kanban.update(editingTask.id, values);
    setEditingTask(null);
  }

  function openSession(sessionId: string, openDiff?: boolean) {
    navigate('code');
    openMobileDetail('code');
    void controller.selectCode(sessionId);
    if (openDiff) panel.show('diff');
  }

  const visibleColumns = mobile ? COLUMNS.filter((c) => c.id === mobileCol) : COLUMNS;
  const countOf = (id: KanbanColumn) => tasks.filter((t) => t.column === id).length;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg" data-testid="kanban-board">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-2.5">
        <Select
          ariaLabel="Projet affiché"
          testId="kanban-project-filter"
          value={project?.id ?? ''}
          options={[
            { value: '', label: 'Tous les projets' },
            ...projectList.map((p) => ({ value: p.id, label: p.name })),
          ]}
          onChange={(v) => store.actions.setKanbanProject(v || null)}
          className="h-9 max-w-52"
        />
        <form
          onSubmit={(e) => void addIdea(e)}
          className="flex min-w-0 flex-1 basis-80 items-center gap-2 max-md:order-last max-md:basis-full"
        >
          <Input
            aria-label="Nouvelle idée"
            value={ideaTitle}
            onChange={(e) => setIdeaTitle(e.target.value)}
            disabled={offline}
            placeholder="Une idée ? Écris-la, Lumy s’occupe de la suite"
            data-testid="kanban-idea-input"
            className="min-w-0 flex-1 max-md:text-base"
          />
          {!project && projectList.length > 1 && (
            <Select
              ariaLabel="Projet de l’idée"
              testId="kanban-idea-project"
              value={targetProjectId}
              options={projectList.map((p) => ({ value: p.id, label: p.name }))}
              onChange={setIdeaProject}
              className="h-9 max-w-40"
            />
          )}
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={offline || !ideaTitle.trim()}
            data-testid="kanban-idea-add"
            className="max-md:min-h-10"
          >
            Ajouter
          </Button>
        </form>
        <Button
          variant="ghost"
          size="sm"
          disabled={offline}
          data-testid="kanban-new-task"
          className="max-md:min-h-10"
          onClick={() => setEditingTask('new')}
        >
          <IconPlus />
          Tâche détaillée
        </Button>
        {project && queue && (
          <>
            {!config.enabled && (
              <Button
                variant="ghost"
                size="sm"
                disabled={offline || !project.available}
                data-testid="kanban-toggle-queue"
                className="max-md:min-h-10"
                title="Lance les tâches prêtes de ce projet sans Lumy, avec le modèle par défaut"
                onClick={() =>
                  void kanban.setQueue(project.id, { queueActive: !queue.queueActive })
                }
              >
                {queue.queueActive ? <IconPause /> : <IconPlay />}
                {queue.queueActive ? 'Pause file' : 'Lancer la file'}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={offline}
              onClick={() => setConfigOpen(true)}
              title="Vérification, relecteur, parallélisme et webhook GitHub de ce projet"
              data-testid="kanban-config-open"
              className="max-md:min-h-10"
            >
              <IconSettings />
              Projet
            </Button>
          </>
        )}
      </header>

      {supervisor && (
        <LumySupervisorBar
          config={config}
          supervisor={supervisor}
          disabled={offline}
          onToggle={(enabled) => {
            if (enabled) setActivateOpen(true);
            else configure({ enabled: false });
          }}
          onSettings={() => setLumyOpen(true)}
        />
      )}

      {mobile && (
        <div
          role="tablist"
          aria-label="Colonnes Kanban"
          className="grid shrink-0 grid-cols-5 border-b border-line bg-panel px-1.5 py-1.5"
        >
          {COLUMNS.map((col) => (
            <button
              key={col.id}
              type="button"
              role="tab"
              aria-selected={mobileCol === col.id}
              onClick={() => setMobileCol(col.id)}
              className={`flex min-h-10 flex-col items-center justify-center rounded-lg text-[11px] font-medium transition ${
                mobileCol === col.id ? 'bg-panel-3 text-accent' : 'text-fg-2 hover:text-fg'
              }`}
            >
              {col.title}
              <span className="text-[10px] tabular-nums opacity-80">{countOf(col.id)}</span>
            </button>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-x-auto overflow-y-hidden p-3">
        <div className={mobile ? 'flex h-full flex-col' : 'grid h-full min-w-[1080px] grid-cols-5 gap-3'}>
          {visibleColumns.map((col) => {
            const list = tasks.filter((t) => t.column === col.id);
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
                className={`flex min-h-0 min-w-0 flex-1 flex-col rounded-xl border bg-panel/70 transition ${
                  dragOverCol === col.id ? 'border-accent ring-1 ring-accent/60' : 'border-line'
                }`}
              >
                <div className="flex shrink-0 items-center gap-2 border-b border-line/70 px-3 py-2">
                  <span aria-hidden className={`size-2 rounded-full ${col.dot}`} />
                  <h2 className="flex-1 text-sm font-semibold text-fg">{col.title}</h2>
                  <span className="text-xs text-fg-2 tabular-nums">{list.length}</span>
                </div>
                <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
                  {list.length === 0 && (
                    <p className="px-3 py-6 text-center text-xs text-fg-2">{col.empty}</p>
                  )}
                  {list.map((task) => (
                    <KanbanCard
                      key={task.id}
                      task={task}
                      projectName={project ? undefined : projects[task.projectId]?.name}
                      triaging={supervisor?.triagingTaskId === task.id}
                      supervised={config.enabled && !config.pausedProjects.includes(task.projectId)}
                      session={task.sessionId ? sessions[task.sessionId] : undefined}
                      ci={ciByTask[task.id]}
                      busy={busyTasks[task.id]}
                      disabled={offline}
                      onStart={(t) => void kanban.startTask(t.id)}
                      onStop={(t) => void kanban.stopTask(t.id)}
                      onEdit={(t) => setEditingTask(t)}
                      onDelete={(t) => void kanban.remove(t.id)}
                      onMove={moveTask}
                      onOpenSession={openSession}
                      onMerge={(t) => void kanban.mergeTask(t.id)}
                      onCreatePr={(t) => void kanban.createPr(t.id)}
                      onCheckCi={(t) => void kanban.checkCi(t.id)}
                      onFixCi={(t) => void kanban.fixCi(t.id)}
                      onRelease={(t) => void kanban.update(t.id, { held: false })}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      {editingTask && (
        <KanbanTaskModal
          initial={editingTask === 'new' ? null : editingTask}
          projects={projectList}
          defaultProjectId={targetProjectId}
          supervised={config.enabled}
          onCancel={() => setEditingTask(null)}
          onSave={handleSaveTask}
        />
      )}
      {configOpen && project && queue && (
        <KanbanConfigPopover
          projectId={project.id}
          projectName={project.name}
          queue={queue}
          onClose={() => setConfigOpen(false)}
        />
      )}
      {lumyOpen && (
        <LumySupervisorSettings
          config={config}
          candidates={enabledProviderList(settings, providers)}
          projects={projectList}
          onChange={configure}
          onClose={() => setLumyOpen(false)}
        />
      )}
      {activateOpen && (
        <LumyActivationModal
          config={config}
          orbStyle={orbStyle}
          onCancel={() => setActivateOpen(false)}
          onConfirm={(patch) => {
            configure(patch);
            setActivateOpen(false);
          }}
        />
      )}
    </div>
  );
}
