import type {
  KanbanCiResult,
  KanbanColumn,
  KanbanPriority,
  KanbanTaskInfo,
  SessionInfo,
} from '@lumio/protocol';
import { useState, type DragEvent } from 'react';
import { ModelLogo, ProviderLogo } from '../app/BrandLogo';
import { PROVIDER_INFO } from '../app/providers-ui';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import {
  IconArrowLeft,
  IconArrowRight,
  IconBranch,
  IconExternal,
  IconPencil,
  IconPlay,
  IconPullRequest,
  IconReload,
  IconStop,
  IconTrash,
} from '../shell/icons';

export const KANBAN_DRAG_MIME = 'application/x-lumio-kanban-task';

const COLUMNS_ORDER: readonly KanbanColumn[] = ['idea', 'todo', 'in_progress', 'review', 'done'];

const COLUMN_LABEL: Record<KanbanColumn, string> = {
  idea: 'Idées',
  todo: 'Prêt',
  in_progress: 'En cours',
  review: 'À relire',
  done: 'Livré',
};

const SIZE_LABEL = {
  small: 'Petite tâche',
  medium: 'Tâche moyenne',
  large: 'Grosse tâche',
} as const;

const PRIORITY_STYLE: Record<KanbanPriority, { label: string; cls: string }> = {
  high: { label: 'Priorité haute', cls: 'bg-danger/15 text-danger border-danger/30' },
  medium: { label: 'Priorité moyenne', cls: 'bg-warn/15 text-warn border-warn/30' },
  low: { label: 'Priorité basse', cls: 'bg-panel-3 text-fg-2 border-line' },
};

const CI_STYLE: Record<KanbanCiResult['status'], string> = {
  passed: 'bg-ok/15 text-ok border-ok/30',
  failed: 'bg-danger/15 text-danger border-danger/30',
  pending: 'bg-warn/15 text-warn border-warn/30',
  none: 'bg-panel-3 text-fg-2 border-line',
};

const REVIEW_STYLE: Record<
  Exclude<KanbanTaskInfo['reviewStatus'], 'none'>,
  { label: string; cls: string }
> = {
  running: { label: '⏳ Relecture…', cls: 'border-accent/30 bg-accent/15 text-accent' },
  approved: { label: '✓ Relu', cls: 'border-ok/30 bg-ok/15 text-ok' },
  changes: { label: '✎ Remarques', cls: 'border-warn/30 bg-warn/15 text-warn' },
  failed: { label: 'Non relu', cls: 'border-line bg-panel-3 text-fg-2' },
};

export interface KanbanCardProps {
  task: KanbanTaskInfo;
  /** Affiché quand le tableau mélange plusieurs projets. */
  projectName?: string | undefined;
  /** Lumy est en train de cadrer cette carte. */
  triaging?: boolean;
  /** Lumy supervise ce projet. */
  supervised?: boolean;
  session?: SessionInfo | undefined;
  ci?: KanbanCiResult | undefined;
  busy?: string | undefined;
  disabled?: boolean;
  onStart: (task: KanbanTaskInfo) => void;
  onStop: (task: KanbanTaskInfo) => void;
  onEdit: (task: KanbanTaskInfo) => void;
  onDelete: (task: KanbanTaskInfo) => void;
  onMove: (task: KanbanTaskInfo, column: KanbanColumn) => void;
  onOpenSession: (sessionId: string, openDiff?: boolean) => void;
  onMerge: (task: KanbanTaskInfo) => void;
  onCreatePr: (task: KanbanTaskInfo) => void;
  onCheckCi: (task: KanbanTaskInfo) => void;
  onFixCi: (task: KanbanTaskInfo) => void;
  onRelease: (task: KanbanTaskInfo) => void;
}

export function KanbanCard({
  task,
  projectName,
  triaging,
  supervised,
  session,
  ci,
  busy,
  disabled,
  onStart,
  onStop,
  onEdit,
  onDelete,
  onMove,
  onOpenSession,
  onMerge,
  onCreatePr,
  onCheckCi,
  onFixCi,
  onRelease,
}: KanbanCardProps) {
  const [showOutput, setShowOutput] = useState(false);
  const [showBrief, setShowBrief] = useState(false);
  const [showReview, setShowReview] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const prio = PRIORITY_STYLE[task.priority];
  const colIdx = COLUMNS_ORDER.indexOf(task.column);
  const prevCol = colIdx > 0 ? COLUMNS_ORDER[colIdx - 1] : null;
  const nextCol = colIdx < COLUMNS_ORDER.length - 1 ? COLUMNS_ORDER[colIdx + 1] : null;

  // Une fois lancée, la carte montre ce qui tourne vraiment, pas ce qui était demandé.
  const provider = session?.provider ?? task.provider;
  const model = session?.model ?? task.model;

  const isAgentWorking =
    task.column === 'in_progress' &&
    (session?.status === 'working' ||
      session?.status === 'waiting' ||
      task.verifyStatus === 'running' ||
      task.reviewStatus === 'running');

  function onDragStart(e: DragEvent<HTMLElement>) {
    e.dataTransfer.setData(KANBAN_DRAG_MIME, task.id);
    e.dataTransfer.effectAllowed = 'move';
  }

  return (
    <article
      draggable={!disabled}
      onDragStart={onDragStart}
      data-testid="kanban-card"
      data-task-id={task.id}
      data-column={task.column}
      className={`group rounded-xl border bg-panel-2 p-3 transition ${
        isAgentWorking
          ? 'border-accent/60 shadow-[0_0_16px_-6px_var(--accent)]'
          : 'border-line hover:border-line-strong'
      }`}
    >
      {/* En-tête : priorité, ref GitHub, déplacement rapide */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {task.priority !== 'medium' && (
            <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${prio.cls}`}>
              {prio.label}
            </span>
          )}
          {task.externalRef && (
            <span
              className="rounded-md border border-line bg-panel-3 px-1.5 py-0.5 font-mono text-[10px] text-fg-2"
              title="Issue GitHub"
            >
              {task.externalRef}
            </span>
          )}
          {task.complexity && (
            <span
              data-testid="kanban-size-badge"
              title="Taille estimée par Lumy"
              className="rounded-md border border-line bg-panel-3 px-1.5 py-0.5 text-[10px] text-fg-2"
            >
              {SIZE_LABEL[task.complexity]}
            </span>
          )}
          {triaging && (
            <span className="flex items-center gap-1.5 rounded-md bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
              <span className="thinking-dot size-1.5 rounded-full bg-accent" />
              Lumy cadre…
            </span>
          )}
          {isAgentWorking && (
            <span className="flex items-center gap-1.5 rounded-md bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
              <span className="thinking-dot size-1.5 rounded-full bg-accent" />
              {task.verifyStatus === 'running'
                ? 'Vérification…'
                : task.reviewStatus === 'running'
                  ? 'Relecture…'
                  : 'En cours'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5 opacity-70 transition group-hover:opacity-100 max-md:opacity-100">
          {prevCol && (
            <button
              type="button"
              disabled={disabled || Boolean(busy)}
              onClick={() => onMove(task, prevCol)}
              aria-label={`Déplacer vers « ${COLUMN_LABEL[prevCol]} »`}
              title="Déplacer vers la colonne précédente"
              className="rounded p-1 text-fg-2 hover:bg-panel-3 hover:text-fg disabled:opacity-30 max-md:flex max-md:min-h-9 max-md:min-w-9 max-md:items-center max-md:justify-center max-md:p-2"
            >
              <IconArrowLeft />
            </button>
          )}
          {nextCol && (
            <button
              type="button"
              disabled={disabled || Boolean(busy)}
              onClick={() => onMove(task, nextCol)}
              aria-label={`Déplacer vers « ${COLUMN_LABEL[nextCol]} »`}
              title="Déplacer vers la colonne suivante"
              className="rounded p-1 text-fg-2 hover:bg-panel-3 hover:text-fg disabled:opacity-30 max-md:flex max-md:min-h-9 max-md:min-w-9 max-md:items-center max-md:justify-center max-md:p-2"
            >
              <IconArrowRight />
            </button>
          )}
        </div>
      </div>

      {/* Titre & extrait */}
      {projectName && <p className="mt-2 truncate text-[11px] text-fg-2">{projectName}</p>}
      <h3 className="mt-1 text-sm leading-snug font-medium text-fg">{task.title}</h3>
      {task.description && (
        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-fg-2">{task.description}</p>
      )}

      {task.lumyNote && (
        <p
          data-testid="kanban-lumy-note"
          className="mt-2 rounded-lg border border-warn/30 bg-warn/10 px-2.5 py-2 text-xs leading-relaxed text-fg"
        >
          <span className="font-medium text-warn">Lumy : </span>
          {task.lumyNote}
        </p>
      )}
      {task.brief && (
        <div className="mt-1.5">
          <button
            type="button"
            aria-expanded={showBrief}
            onClick={() => setShowBrief((v) => !v)}
            data-testid="kanban-brief-toggle"
            className="text-[11px] font-medium text-accent hover:underline max-md:min-h-9"
          >
            {showBrief ? 'Masquer le cadrage' : 'Voir le cadrage de Lumy'}
          </button>
          {showBrief && (
            <p className="mt-1 max-h-48 overflow-auto rounded-lg border border-line bg-bg p-2 text-[11px] leading-relaxed whitespace-pre-wrap text-fg-2">
              {task.brief}
            </p>
          )}
        </div>
      )}

      {/* Métadonnées : fournisseur/modèle & branche worktree */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px] text-fg-2">
        {(provider || model) && (
          <span className="inline-flex items-center gap-1 rounded bg-panel-3 px-1.5 py-0.5">
            <ModelLogo
              model={model}
              {...(provider ? { provider } : {})}
              className="size-3"
            />
            {provider ? PROVIDER_INFO[provider].short : 'Défaut'}
            {model ? ` · ${model}` : ''}
          </span>
        )}
        {task.relayProvider && (
          <span
            data-testid="kanban-relay-badge"
            title="Le fournisseur demandé était à sa limite : un autre a pris le relais"
            className="inline-flex items-center gap-1 rounded bg-accent/15 px-1.5 py-0.5 text-accent"
          >
            <ProviderLogo provider={task.relayProvider} className="size-3" />
            Relais {PROVIDER_INFO[task.relayProvider].short}
          </span>
        )}
        {task.column === 'todo' && task.resumeAt && (
          <span
            data-testid="kanban-resume-badge"
            title="Le travail déjà fait est conservé ; la file active reprendra la tâche à partir de cette heure"
            className="rounded bg-warn/15 px-1.5 py-0.5 text-warn"
          >
            En pause · reprise dès{' '}
            {new Date(task.resumeAt).toLocaleString('fr-FR', {
              weekday: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        )}
        {task.worktreeBranch && (
          <span
            className="inline-flex max-w-full items-center gap-1 truncate rounded bg-panel-3 px-1.5 py-0.5 font-mono text-accent"
            title={task.worktreeBranch}
          >
            <IconBranch />
            <span className="truncate">{task.worktreeBranch}</span>
          </span>
        )}
      </div>

      {/* Badge de vérification */}
      {task.verifyStatus !== 'none' && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => task.verifyOutput && setShowOutput((v) => !v)}
            data-testid="kanban-verify-badge"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
              task.verifyStatus === 'passed'
                ? 'border-ok/30 bg-ok/15 text-ok'
                : task.verifyStatus === 'running'
                  ? 'border-accent/30 bg-accent/15 text-accent'
                  : 'border-danger/30 bg-danger/15 text-danger'
            }`}
          >
            {task.verifyStatus === 'passed' && '✓ Tests OK'}
            {task.verifyStatus === 'running' && '⏳ Vérification…'}
            {task.verifyStatus === 'failed' &&
              `✕ Échec (${task.retryCount}/${task.maxRetries})`}
            {task.verifyOutput && (
              <span className="text-[10px] opacity-80">{showOutput ? '▲' : '▼'}</span>
            )}
          </button>
          {showOutput && task.verifyOutput && (
            <pre
              data-testid="kanban-verify-output"
              className="mt-1.5 max-h-40 overflow-auto rounded-lg border border-line bg-bg p-2 font-mono text-[10px] leading-relaxed whitespace-pre-wrap text-fg-2"
            >
              {task.verifyOutput}
            </pre>
          )}
        </div>
      )}

      {/* Relecture par un autre modèle */}
      {task.reviewStatus !== 'none' && (
        <div className="mt-2">
          <button
            type="button"
            aria-expanded={showReview}
            disabled={!task.reviewOutput}
            onClick={() => setShowReview((v) => !v)}
            data-testid="kanban-review-badge"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${REVIEW_STYLE[task.reviewStatus].cls}`}
          >
            {REVIEW_STYLE[task.reviewStatus].label}
            {task.reviewOutput && (
              <span className="text-[10px] opacity-80">{showReview ? '▲' : '▼'}</span>
            )}
          </button>
          {showReview && task.reviewOutput && (
            <p
              data-testid="kanban-review-output"
              className="mt-1.5 max-h-48 overflow-auto rounded-lg border border-line bg-bg p-2 text-[11px] leading-relaxed whitespace-pre-wrap text-fg-2"
            >
              {task.reviewOutput}
            </p>
          )}
        </div>
      )}

      {/* PR & CI */}
      {task.prUrl && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <a
            href={task.prUrl}
            target="_blank"
            rel="noreferrer"
            data-testid="kanban-pr-link"
            className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent hover:bg-accent/20"
          >
            <IconPullRequest />
            PR
            <IconExternal />
          </a>
          {ci && (
            <span
              data-testid="kanban-ci-badge"
              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${CI_STYLE[ci.status]}`}
            >
              {ci.summary}
            </span>
          )}
        </div>
      )}

      {/* Actions directes selon la colonne */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line/70 pt-2.5">
        {supervised && task.held && (
          <button
            type="button"
            disabled={disabled || Boolean(busy)}
            onClick={() => onRelease(task)}
            data-testid="kanban-release"
            title="Lumy ne touche pas à cette carte tant que tu ne la lui rends pas"
            className="inline-flex items-center gap-1 rounded-md bg-accent/15 px-2 py-1 text-xs font-medium text-accent hover:bg-accent/25 disabled:opacity-40 max-md:min-h-9 max-md:py-2"
          >
            Rendre à Lumy
          </button>
        )}
        {(task.column === 'todo' || task.column === 'idea') && (
          <>
            {task.column === 'todo' && (
              <button
                type="button"
                disabled={disabled || Boolean(busy)}
                onClick={() => onStart(task)}
                data-testid="kanban-start-task"
                className="inline-flex items-center gap-1 rounded-md bg-accent/15 px-2 py-1 text-xs font-medium text-accent transition hover:bg-accent/25 disabled:opacity-40 max-md:min-h-9 max-md:py-2"
              >
                <IconPlay />
                {busy === 'start' ? 'Démarrage…' : 'Lancer'}
              </button>
            )}
            <button
              type="button"
              disabled={disabled || Boolean(busy)}
              onClick={() => onEdit(task)}
              aria-label={`Modifier ${task.title}`}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-fg-2 hover:bg-panel-3 hover:text-fg disabled:opacity-40 max-md:min-h-9 max-md:py-2"
            >
              <IconPencil />
              Modifier
            </button>
            <button
              type="button"
              disabled={disabled || Boolean(busy)}
              onClick={() => setConfirmDelete(true)}
              aria-label={`Supprimer ${task.title}`}
              className="ml-auto rounded-md p-1 text-fg-2 hover:bg-panel-3 hover:text-danger disabled:opacity-40 max-md:min-h-9 max-md:py-2"
            >
              <IconTrash />
            </button>
          </>
        )}

        {task.column === 'in_progress' && (
          <>
            {task.sessionId && (
              <button
                type="button"
                onClick={() => onOpenSession(task.sessionId!, false)}
                data-testid="kanban-open-session"
                className="inline-flex items-center gap-1 rounded-md bg-panel-3 px-2 py-1 text-xs font-medium text-fg hover:bg-panel-3/80 max-md:min-h-9 max-md:py-2"
              >
                Ouvrir la session
              </button>
            )}
            <button
              type="button"
              disabled={disabled || Boolean(busy)}
              onClick={() => onStop(task)}
              data-testid="kanban-stop-task"
              className="ml-auto inline-flex items-center gap-1 rounded-md bg-danger/15 px-2 py-1 text-xs font-medium text-danger hover:bg-danger/25 disabled:opacity-40 max-md:min-h-9 max-md:py-2"
            >
              <IconStop />
              {busy === 'stop' ? 'Arrêt…' : 'Interrompre'}
            </button>
          </>
        )}

        {task.column === 'review' && (
          <>
            {task.sessionId && (
              <button
                type="button"
                onClick={() => onOpenSession(task.sessionId!, true)}
                data-testid="kanban-review-session"
                className="rounded-md bg-panel-3 px-2 py-1 text-xs text-fg hover:bg-panel-3/80 max-md:min-h-9 max-md:py-2"
              >
                Session / Diff
              </button>
            )}
            {task.worktreeBranch && (
              <button
                type="button"
                disabled={disabled || Boolean(busy)}
                onClick={() => onMerge(task)}
                data-testid="kanban-merge-task"
                className="rounded-md bg-ok/15 px-2 py-1 text-xs font-medium text-ok hover:bg-ok/25 disabled:opacity-40 max-md:min-h-9 max-md:py-2"
              >
                {busy === 'merge' ? 'Fusion…' : 'Fusionner'}
              </button>
            )}
            {!task.prUrl && task.worktreeBranch && (
              <button
                type="button"
                disabled={disabled || Boolean(busy)}
                onClick={() => onCreatePr(task)}
                data-testid="kanban-create-pr"
                className="inline-flex items-center gap-1 rounded-md bg-accent/15 px-2 py-1 text-xs font-medium text-accent hover:bg-accent/25 disabled:opacity-40 max-md:min-h-9 max-md:py-2"
              >
                <IconPullRequest />
                {busy === 'pr' ? 'Création…' : 'Créer PR'}
              </button>
            )}
            {task.prUrl && (
              <>
                <button
                  type="button"
                  disabled={disabled || Boolean(busy)}
                  onClick={() => onCheckCi(task)}
                  data-testid="kanban-check-ci"
                  title="Vérifier le statut CI GitHub"
                  className="inline-flex items-center gap-1 rounded-md bg-panel-3 px-2 py-1 text-xs text-fg-2 hover:text-fg disabled:opacity-40 max-md:min-h-9 max-md:py-2"
                >
                  <IconReload />
                  {busy === 'ci' ? 'CI…' : 'CI'}
                </button>
                {ci?.status === 'failed' && (
                  <button
                    type="button"
                    disabled={disabled || Boolean(busy)}
                    onClick={() => onFixCi(task)}
                    data-testid="kanban-fix-ci"
                    className="rounded-md bg-danger/15 px-2 py-1 text-xs font-medium text-danger hover:bg-danger/25 disabled:opacity-40 max-md:min-h-9 max-md:py-2"
                  >
                    {busy === 'fixCi' ? 'Correction…' : 'Corriger la CI'}
                  </button>
                )}
              </>
            )}
          </>
        )}

        {task.column === 'done' && (
          <>
            {task.sessionId && (
              <button
                type="button"
                onClick={() => onOpenSession(task.sessionId!, false)}
                className="rounded-md bg-panel-3 px-2 py-1 text-xs text-fg-2 hover:text-fg max-md:min-h-9 max-md:py-2"
              >
                Session archivée
              </button>
            )}
            <button
              type="button"
              disabled={disabled || Boolean(busy)}
              onClick={() => setConfirmDelete(true)}
              aria-label={`Supprimer ${task.title}`}
              className="ml-auto rounded-md p-1 text-fg-2 hover:bg-panel-3 hover:text-danger disabled:opacity-40 max-md:min-h-9 max-md:py-2"
            >
              <IconTrash />
            </button>
          </>
        )}
      </div>

      {confirmDelete && (
        <ConfirmDialog
          title="Supprimer cette tâche ?"
          text={`« ${task.title} » sera retirée du tableau Kanban.`}
          confirmLabel="Supprimer"
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            onDelete(task);
          }}
        />
      )}
    </article>
  );
}
