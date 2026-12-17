import { Button, Input } from '@lumio/ui';
import type {
  LumyApproval,
  LumyApprovalRisk,
  LumyInboxItem,
  LumyInboxKind,
  LumyTask,
  LumyTaskPriority,
  LumyTaskStatus,
} from '@lumio/protocol';
import { useMemo, useState, type ReactNode } from 'react';
import { Field, textareaCls } from '../agents/AgentsView';
import { Markdown } from '../chat/Markdown';
import { useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import {
  IconArchive,
  IconCheck,
  IconChevron,
  IconPlay,
  IconPlus,
  IconSend,
  IconStop,
  IconTrash,
} from '../shell/icons';
import { useLumy } from './hooks';
import {
  Badge,
  CronPicker,
  EmptyState,
  Pill,
  Section,
  errText,
  fmtDateTime,
  fmtRelative,
  type Tone,
} from './lumy-shared';

/** Filtre de l'onglet Activité : quelle section afficher. */
export type LumyActivityView = 'all' | 'approvals' | 'tasks' | 'inbox';

const RISK: Record<LumyApprovalRisk, { label: string; tone: Tone }> = {
  low: { label: 'Faible', tone: 'ok' },
  medium: { label: 'Moyen', tone: 'warn' },
  high: { label: 'Élevé', tone: 'danger' },
};

/** Liseré gauche selon le risque : signale en un coup d'œil les validations urgentes. */
const RISK_EDGE: Record<LumyApprovalRisk, string> = {
  low: 'border-l-ok',
  medium: 'border-l-warn',
  high: 'border-l-danger',
};

const TASK_STATUS: Record<LumyTaskStatus, { label: string; tone: Tone }> = {
  queued: { label: 'En file', tone: 'neutral' },
  running: { label: 'En cours', tone: 'accent' },
  waiting_approval: { label: 'Attente validation', tone: 'warn' },
  completed: { label: 'Terminée', tone: 'ok' },
  failed: { label: 'Échec', tone: 'danger' },
  cancelled: { label: 'Annulée', tone: 'neutral' },
};

const PRIORITY: Record<LumyTaskPriority, string> = {
  low: 'Priorité basse',
  medium: 'Priorité normale',
  high: 'Priorité haute',
};

const INBOX_KIND: Record<LumyInboxKind, { label: string; tone: Tone }> = {
  briefing: { label: 'Briefing', tone: 'accent' },
  task_done: { label: 'Mission', tone: 'ok' },
  routine_report: { label: 'Routine', tone: 'neutral' },
  alert: { label: 'Alerte', tone: 'danger' },
  approval: { label: 'Approbation', tone: 'warn' },
  insight: { label: 'Insight', tone: 'accent' },
};

const APPROVAL_DECIDED: Record<
  Exclude<LumyApproval['status'], 'pending'>,
  { label: string; tone: Tone }
> = {
  approved: { label: 'Approuvée', tone: 'ok' },
  rejected: { label: 'Refusée', tone: 'danger' },
  expired: { label: 'Expirée', tone: 'neutral' },
};

const ACTIVE_TASK_STATUSES: readonly LumyTaskStatus[] = ['queued', 'running', 'waiting_approval'];

// --- Données dérivées (partagées entre la barre de filtres et les sections) ---

function pendingApprovalsOf(approvals: LumyApproval[] | undefined): LumyApproval[] {
  return (approvals ?? [])
    .filter((a) => a.status === 'pending')
    .sort((a, b) => b.createdAt - a.createdAt);
}

function activeTasksOf(tasks: LumyTask[] | undefined): LumyTask[] {
  return [...(tasks ?? [])]
    .filter((t) => ACTIVE_TASK_STATUSES.includes(t.status))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

function visibleInboxOf(inbox: LumyInboxItem[] | undefined): LumyInboxItem[] {
  return (inbox ?? []).filter((i) => !i.archived);
}

/** Exécute une action asynchrone en exposant l'erreur à afficher. */
function useAction() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function run(fn: () => Promise<unknown>): Promise<boolean> {
    setPending(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError(errText(e));
      return false;
    } finally {
      setPending(false);
    }
  }
  return { error, pending, run };
}

/** Bouton de section repliable (historique, livrable, passées…). */
function Disclosure({
  open,
  onToggle,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="flex items-center gap-1 rounded-md text-xs font-medium text-fg-2 hover:text-fg max-md:min-h-9 max-md:px-1"
    >
      <span className={`transition-transform ${open ? 'rotate-90' : ''}`}>
        <IconChevron />
      </span>
      {children}
    </button>
  );
}

/** Compteur discret affiché dans une pastille de filtre (rien si 0). */
function CountBadge({ n, tone = 'accent' }: { n: number; tone?: 'accent' | 'warn' }) {
  if (n <= 0) return null;
  return (
    <span
      className={`ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] leading-4 font-semibold tabular-nums ${
        tone === 'warn' ? 'bg-warn/20 text-warn' : 'bg-accent/20 text-accent'
      }`}
    >
      {n}
    </span>
  );
}

// --- Approbations ---

function ApprovalCard({ approval }: { approval: LumyApproval }) {
  const { lumy } = useRuntime();
  const { error, pending, run } = useAction();
  const [note, setNote] = useState('');
  const [showPayload, setShowPayload] = useState(false);
  const risk = RISK[approval.riskLevel];
  return (
    <article
      data-testid="lumy-approval"
      className={`rounded-xl border border-warn/50 border-l-[3px] bg-panel p-4 shadow-[var(--shadow-card)] ${RISK_EDGE[approval.riskLevel]}`}
    >
      <header className="flex flex-wrap items-start gap-2">
        <h3 className="min-w-0 flex-1 text-sm font-semibold break-words text-fg">
          {approval.title}
        </h3>
        <Badge tone={risk.tone}>Risque {risk.label.toLowerCase()}</Badge>
      </header>
      <p className="mt-2 rounded-lg bg-panel-2 px-3 py-2 font-mono text-xs break-all text-fg">
        {approval.action}
      </p>
      {approval.reason && <p className="mt-2 text-sm text-fg-2">{approval.reason}</p>}
      {approval.payload && (
        <div className="mt-2">
          <Disclosure open={showPayload} onToggle={() => setShowPayload((v) => !v)}>
            Aperçu des données
          </Disclosure>
          {showPayload && (
            <pre className="mt-1.5 max-h-48 overflow-auto rounded-lg bg-panel-2 p-3 font-mono text-xs whitespace-pre-wrap text-fg-2">
              {approval.payload}
            </pre>
          )}
        </div>
      )}
      <div className="mt-3 space-y-2.5">
        <Input
          value={note}
          maxLength={4000}
          placeholder="Note facultative pour Lumy…"
          aria-label="Note pour Lumy"
          onChange={(e) => setNote(e.target.value)}
        />
        <p className="text-xs text-fg-2">
          Demandée {fmtRelative(approval.createdAt)}
          {approval.expiresAt ? ` · expire ${fmtRelative(approval.expiresAt)}` : ''}
        </p>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
          <Button
            variant="danger"
            size="sm"
            className="w-full max-md:min-h-11 sm:w-auto"
            disabled={pending}
            data-testid="lumy-approval-reject"
            onClick={() => void run(() => lumy.decideApproval(approval.id, 'rejected', note))}
          >
            Refuser
          </Button>
          <Button
            size="sm"
            className="w-full max-md:min-h-11 sm:w-auto"
            disabled={pending}
            data-testid="lumy-approval-approve"
            onClick={() => void run(() => lumy.decideApproval(approval.id, 'approved', note))}
          >
            <IconCheck />
            Approuver
          </Button>
        </div>
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    </article>
  );
}

function ApprovalsSection({ view }: { view: LumyActivityView }) {
  const approvals = useLumy((s) => s.snapshot?.approvals);
  const [history, setHistory] = useState(false);
  const pending = useMemo(() => pendingApprovalsOf(approvals), [approvals]);
  const decided = useMemo(
    () =>
      (approvals ?? [])
        .filter(
          (a): a is LumyApproval & { status: 'approved' | 'rejected' | 'expired' } =>
            a.status !== 'pending',
        )
        .sort((a, b) => (b.decidedAt ?? b.createdAt) - (a.decidedAt ?? a.createdAt))
        .slice(0, 20),
    [approvals],
  );

  const historyBlock =
    decided.length > 0 ? (
      <div>
        <Disclosure open={history} onToggle={() => setHistory((v) => !v)}>
          Historique des décisions ({decided.length})
        </Disclosure>
        {history && (
          <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
            {decided.map((a) => {
              const st = APPROVAL_DECIDED[a.status];
              return (
                <li key={a.id} className="flex items-start gap-3 px-3 py-2">
                  <Badge tone={st.tone}>{st.label}</Badge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-fg">{a.title}</p>
                    <p className="truncate text-xs text-fg-2">
                      {a.action}
                      {a.decisionNote ? ` — « ${a.decisionNote} »` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-fg-2">
                    {fmtDateTime(a.decidedAt ?? a.createdAt)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    ) : null;

  // Vue « Tout » sans validation : une simple ligne discrète au lieu d'une grande boîte vide,
  // pour que missions et boîte de réception restent visibles sans défilement.
  if (view === 'all' && pending.length === 0) {
    return (
      <section className="space-y-3" data-testid="lumy-approvals-idle">
        <div className="flex items-center gap-2.5 rounded-xl border border-line bg-panel/40 px-3.5 py-2.5">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-ok/10 text-ok">
            <IconCheck />
          </span>
          <p className="mr-auto text-sm text-fg-2">Aucune validation en attente</p>
          {decided.length > 0 && (
            <Disclosure open={history} onToggle={() => setHistory((v) => !v)}>
              Historique
            </Disclosure>
          )}
        </div>
        {history && historyBlock}
      </section>
    );
  }

  return (
    <Section
      title="Approbations en attente"
      hint="Lumy te demande ton accord avant les actions sensibles."
      count={pending.length}
    >
      {pending.length === 0 ? (
        <EmptyState>Rien à valider pour le moment.</EmptyState>
      ) : (
        <div className="space-y-3">
          {pending.map((a) => (
            <ApprovalCard key={a.id} approval={a} />
          ))}
        </div>
      )}
      {historyBlock}
    </Section>
  );
}

// --- Missions ---

/** Formulaire de création de mission (inline dans l'onglet, ou en fenêtre depuis l'en-tête). */
export function MissionForm({ onDone, onCancel }: { onDone?: () => void; onCancel?: () => void }) {
  const { lumy } = useRuntime();
  const { error, pending, run } = useAction();
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [priority, setPriority] = useState<LumyTaskPriority>('medium');
  const [startNow, setStartNow] = useState(true);
  const ok = title.trim() !== '' && prompt.trim() !== '';
  return (
    <form
      className="space-y-3"
      data-testid="lumy-mission-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        void run(async () => {
          await lumy.createTask({ title, prompt, priority, startNow });
          setTitle('');
          setPrompt('');
          onDone?.();
        });
      }}
    >
      <Field label="Titre">
        <Input
          autoFocus
          value={title}
          maxLength={160}
          placeholder="ex. Préparer le comparatif des offres"
          data-testid="lumy-mission-title"
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      <Field label="Consigne" hint="ce que Lumy doit accomplir en arrière-plan">
        <textarea
          rows={4}
          className={textareaCls}
          value={prompt}
          data-testid="lumy-mission-prompt"
          placeholder="Décris l’objectif, le résultat attendu et les contraintes."
          onChange={(e) => setPrompt(e.target.value)}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1.5" role="group" aria-label="Priorité">
          {(['low', 'medium', 'high'] as const).map((p) => (
            <Pill key={p} active={priority === p} onClick={() => setPriority(p)}>
              {p === 'low' ? 'Basse' : p === 'medium' ? 'Normale' : 'Haute'}
            </Pill>
          ))}
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-fg">
          <input
            type="checkbox"
            className="accent-[var(--color-accent)]"
            checked={startNow}
            onChange={(e) => setStartNow(e.target.checked)}
          />
          Lancer tout de suite
        </label>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
        )}
        <Button type="submit" disabled={!ok || pending} data-testid="lumy-mission-submit">
          {startNow ? 'Créer et lancer' : 'Créer la mission'}
        </Button>
      </div>
    </form>
  );
}

function TaskCard({
  task,
  onOpenSession,
}: {
  task: LumyTask;
  onOpenSession: (task: LumyTask) => void;
}) {
  const { lumy } = useRuntime();
  const { error, pending, run } = useAction();
  const [steer, setSteer] = useState('');
  const [result, setResult] = useState(false);
  const [promoting, setPromoting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [routineName, setRoutineName] = useState(task.title);
  const [cron, setCron] = useState('0 8 * * *');
  const st = TASK_STATUS[task.status];
  const active = task.status === 'running' || task.status === 'waiting_approval';
  const finished =
    task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled';
  const cronOk = cron.trim() !== '' && routineName.trim() !== '';

  return (
    <article
      data-testid="lumy-task"
      data-status={task.status}
      className="rounded-xl border border-line bg-panel p-4"
    >
      <header className="flex flex-wrap items-start gap-2">
        <h3
          className="min-w-0 flex-1 text-sm font-semibold text-fg max-sm:line-clamp-2 max-sm:break-words sm:truncate"
          title={task.title}
        >
          {task.title}
        </h3>
        <Badge tone={st.tone}>{st.label}</Badge>
      </header>
      <p className="mt-1 text-xs text-fg-2">
        {PRIORITY[task.priority]}
        {task.source !== 'user'
          ? ` · lancée par ${task.source === 'lumy' ? 'Lumy' : task.source === 'routine' ? 'une routine' : 'le heartbeat'}`
          : ''}
        {' · '}
        {task.completedAt
          ? `terminée ${fmtRelative(task.completedAt)}`
          : task.startedAt
            ? `démarrée ${fmtRelative(task.startedAt)}`
            : `créée ${fmtRelative(task.createdAt)}`}
      </p>

      {(active || task.status === 'queued' || task.progress > 0) && (
        <div
          className="mt-3 h-1.5 overflow-hidden rounded-full bg-panel-3"
          role="progressbar"
          aria-valuenow={task.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Progression de la mission"
        >
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-500"
            style={{ width: `${task.progress}%` }}
          />
        </div>
      )}
      {task.statusNote && <p className="mt-2 text-sm text-fg-2">{task.statusNote}</p>}

      {active && (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!steer.trim()) return;
            void run(async () => {
              await lumy.steerTask(task.id, steer);
              setSteer('');
            });
          }}
        >
          <Input
            value={steer}
            className="min-w-0 flex-1"
            placeholder="Guider / ajuster : précise une consigne en cours de route…"
            aria-label="Guider la mission"
            data-testid="lumy-task-steer"
            onChange={(e) => setSteer(e.target.value)}
          />
          <Button
            type="submit"
            size="md"
            aria-label="Guider la mission"
            className="max-sm:size-10 max-sm:shrink-0 max-sm:p-0"
            disabled={!steer.trim() || pending}
          >
            <IconSend />
            <span className="max-sm:hidden">Guider</span>
          </Button>
        </form>
      )}

      {task.result && (
        <div className="mt-3">
          <Disclosure open={result} onToggle={() => setResult((v) => !v)}>
            Livrable
          </Disclosure>
          {result && (
            <div className="mt-2 max-h-96 overflow-y-auto rounded-lg border border-line bg-panel-2 p-3 text-sm">
              <Markdown text={task.result} />
            </div>
          )}
        </div>
      )}

      {promoting && (
        <form
          className="mt-3 space-y-3 rounded-lg border border-line bg-panel-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!cronOk) return;
            void run(async () => {
              await lumy.promoteTaskToRoutine(task.id, routineName.trim(), cron.trim());
              setPromoting(false);
            });
          }}
        >
          <p className="text-xs font-medium text-fg">Promouvoir en routine</p>
          <Input
            value={routineName}
            maxLength={80}
            aria-label="Nom de la routine"
            placeholder="Nom de la routine"
            onChange={(e) => setRoutineName(e.target.value)}
          />
          <CronPicker value={cron} onChange={setCron} />
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="max-md:min-h-9"
              onClick={() => setPromoting(false)}
            >
              Annuler
            </Button>
            <Button
              type="submit"
              size="sm"
              className="max-md:min-h-9"
              disabled={!cronOk || pending}
            >
              Créer la routine
            </Button>
          </div>
        </form>
      )}

      {error && <p className="mt-2 text-xs text-danger">{error}</p>}

      <footer className="mt-3 flex flex-wrap items-center gap-2">
        {task.sessionId && (
          <Button
            variant="ghost"
            size="sm"
            className="max-md:min-h-9"
            onClick={() => onOpenSession(task)}
          >
            Voir le fil
          </Button>
        )}
        {task.status === 'queued' && (
          <Button
            size="sm"
            className="max-md:min-h-9"
            disabled={pending}
            onClick={() => void run(() => lumy.runTask(task.id))}
          >
            <IconPlay />
            Lancer
          </Button>
        )}
        {(active || task.status === 'queued') && (
          <Button
            variant="danger"
            size="sm"
            className="max-md:min-h-9"
            disabled={pending}
            data-testid="lumy-task-cancel"
            onClick={() => void run(() => lumy.cancelTask(task.id))}
          >
            <IconStop />
            Annuler
          </Button>
        )}
        {finished && (
          <Button
            variant="ghost"
            size="sm"
            className="max-md:min-h-9"
            disabled={pending}
            onClick={() => void run(() => lumy.runTask(task.id))}
          >
            Relancer
          </Button>
        )}
        {task.status === 'completed' && !promoting && (
          <Button
            variant="ghost"
            size="sm"
            className="max-md:min-h-9"
            onClick={() => setPromoting(true)}
          >
            Promouvoir en routine
          </Button>
        )}
        {finished && (
          <button
            type="button"
            aria-label="Supprimer la mission"
            onClick={() => setRemoving(true)}
            className="ml-auto grid size-9 place-items-center rounded-md text-fg-2 hover:text-danger"
          >
            <IconTrash />
          </button>
        )}
      </footer>
      {removing && (
        <ConfirmDialog
          title="Supprimer cette mission ?"
          text={`« ${task.title} » et son livrable seront supprimés.`}
          confirmLabel="Supprimer"
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false);
            void run(() => lumy.removeTask(task.id));
          }}
        />
      )}
    </article>
  );
}

function TasksSection({
  view,
  onOpenSession,
}: {
  view: LumyActivityView;
  onOpenSession: (task: LumyTask) => void;
}) {
  const tasks = useLumy((s) => s.snapshot?.tasks);
  const [creating, setCreating] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const current = useMemo(() => activeTasksOf(tasks), [tasks]);
  const past = useMemo(
    () =>
      [...(tasks ?? [])]
        .filter((t) => ['completed', 'failed', 'cancelled'].includes(t.status))
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [tasks],
  );
  return (
    <Section
      title="Missions en arrière-plan"
      hint="Des objectifs que tu délègues à Lumy : elle les mène seule et te prévient."
      count={current.length}
      action={
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={creating}
          data-testid="lumy-mission-new"
          onClick={() => setCreating((v) => !v)}
        >
          <IconPlus />
          Nouvelle mission
        </Button>
      }
    >
      {creating && (
        <div className="rounded-xl border border-accent/40 bg-panel p-4">
          <MissionForm onDone={() => setCreating(false)} onCancel={() => setCreating(false)} />
        </div>
      )}
      {current.length === 0 && !creating ? (
        <EmptyState compact={view === 'all'}>
          Aucune mission en cours. Délègue-lui un objectif avec « Nouvelle mission ».
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {current.map((t) => (
            <TaskCard key={t.id} task={t} onOpenSession={onOpenSession} />
          ))}
        </div>
      )}
      {past.length > 0 && (
        <div>
          <Disclosure open={showDone} onToggle={() => setShowDone((v) => !v)}>
            Missions terminées ({past.length})
          </Disclosure>
          {showDone && (
            <div className="mt-2 space-y-3">
              {past.map((t) => (
                <TaskCard key={t.id} task={t} onOpenSession={onOpenSession} />
              ))}
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

// --- Boîte de réception ---

type InboxFilter = 'all' | 'unread' | 'pinned';

function InboxCard({ item }: { item: LumyInboxItem }) {
  const { lumy } = useRuntime();
  const { error, run } = useAction();
  const kind = INBOX_KIND[item.kind];
  return (
    <article
      data-testid="lumy-inbox-item"
      data-unread={item.unread}
      className={`rounded-xl border bg-panel p-4 ${item.unread ? 'border-accent/50' : 'border-line'}`}
    >
      <header className="flex flex-wrap items-start gap-2">
        {item.unread && (
          <span
            className="mt-1.5 size-2 shrink-0 rounded-full bg-accent sm:mt-1"
            aria-label="Non lu"
          />
        )}
        <Badge tone={kind.tone}>{kind.label}</Badge>
        <h3 className="min-w-0 flex-1 text-sm font-semibold text-fg max-sm:line-clamp-2 max-sm:break-words sm:truncate">
          {item.title}
        </h3>
        <span className="shrink-0 text-xs text-fg-2">{fmtRelative(item.createdAt)}</span>
      </header>
      {item.body && (
        <div className="mt-2 text-sm">
          <Markdown text={item.body} />
        </div>
      )}
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      <footer className="mt-3 flex flex-wrap items-center gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          className="max-md:min-h-9"
          aria-pressed={item.pinned}
          onClick={() => void run(() => lumy.updateInbox(item.id, { pinned: !item.pinned }))}
        >
          {item.pinned ? 'Désépingler' : 'Épingler'}
        </Button>
        {item.unread && (
          <Button
            variant="ghost"
            size="sm"
            className="max-md:min-h-9"
            onClick={() => void run(() => lumy.markInboxRead(item.id))}
          >
            <IconCheck />
            Marquer comme lu
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="max-md:min-h-9"
          onClick={() => void run(() => lumy.updateInbox(item.id, { archived: true }))}
        >
          <IconArchive />
          Archiver
        </Button>
        <button
          type="button"
          aria-label="Supprimer le message"
          onClick={() => void run(() => lumy.removeInbox(item.id))}
          className="ml-auto grid size-9 place-items-center rounded-md text-fg-2 hover:text-danger"
        >
          <IconTrash />
        </button>
      </footer>
    </article>
  );
}

function InboxSection({ view }: { view: LumyActivityView }) {
  const inbox = useLumy((s) => s.snapshot?.inbox);
  const { lumy } = useRuntime();
  const [filter, setFilter] = useState<InboxFilter>('all');
  const { error, pending, run } = useAction();
  const visible = useMemo(() => visibleInboxOf(inbox), [inbox]);
  const unread = visible.filter((i) => i.unread).length;
  const items = useMemo(
    () =>
      visible
        .filter((i) => (filter === 'unread' ? i.unread : filter === 'pinned' ? i.pinned : true))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt),
    [visible, filter],
  );
  return (
    <Section
      title="Boîte de réception"
      hint="Ce que Lumy a préparé de son côté : briefings, résultats, alertes."
      count={unread}
      action={
        <Button
          variant="ghost"
          size="sm"
          disabled={unread === 0 || pending}
          data-testid="lumy-inbox-read-all"
          onClick={() => void run(() => lumy.markInboxRead(undefined, true))}
        >
          <IconCheck />
          Tout marquer lu
        </Button>
      }
    >
      <div
        className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1"
        role="group"
        aria-label="Filtrer la boîte de réception"
      >
        <Pill active={filter === 'all'} onClick={() => setFilter('all')}>
          Tous
        </Pill>
        <Pill active={filter === 'unread'} onClick={() => setFilter('unread')}>
          Non lus
        </Pill>
        <Pill active={filter === 'pinned'} onClick={() => setFilter('pinned')}>
          Épinglés
        </Pill>
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
      {items.length === 0 ? (
        <EmptyState compact={view === 'all'}>
          {filter === 'all' ? 'Ta boîte de réception est vide.' : 'Aucun message dans ce filtre.'}
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {items.map((i) => (
            <InboxCard key={i.id} item={i} />
          ))}
        </div>
      )}
    </Section>
  );
}

const VIEW_LABEL: Record<Exclude<LumyActivityView, 'all'>, string> = {
  approvals: 'À valider',
  tasks: 'Missions',
  inbox: 'Boîte de réception',
};

/** Onglet Activité : validations en attente, missions de fond et boîte de réception proactive. */
export function LumyActivityTab({
  onOpenTaskSession,
}: {
  onOpenTaskSession: (task: LumyTask) => void;
}) {
  const [view, setView] = useState<LumyActivityView>('all');
  const approvals = useLumy((s) => s.snapshot?.approvals);
  const tasks = useLumy((s) => s.snapshot?.tasks);
  const inbox = useLumy((s) => s.snapshot?.inbox);
  const pendingCount = useMemo(() => pendingApprovalsOf(approvals).length, [approvals]);
  const activeCount = useMemo(() => activeTasksOf(tasks).length, [tasks]);
  const unreadCount = useMemo(() => visibleInboxOf(inbox).filter((i) => i.unread).length, [inbox]);

  return (
    <div
      className="mx-auto w-full max-w-3xl space-y-6 px-6 py-5 pb-8 max-md:px-3.5 max-md:py-4"
      data-testid="lumy-activity"
    >
      <div
        className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1"
        role="group"
        aria-label="Filtrer l'activité"
      >
        <Pill active={view === 'all'} onClick={() => setView('all')}>
          Tout
        </Pill>
        <Pill active={view === 'approvals'} onClick={() => setView('approvals')}>
          {VIEW_LABEL.approvals}
          <CountBadge n={pendingCount} tone="warn" />
        </Pill>
        <Pill active={view === 'tasks'} onClick={() => setView('tasks')}>
          {VIEW_LABEL.tasks}
          <CountBadge n={activeCount} />
        </Pill>
        <Pill active={view === 'inbox'} onClick={() => setView('inbox')}>
          {VIEW_LABEL.inbox}
          <CountBadge n={unreadCount} />
        </Pill>
      </div>

      {(view === 'all' || view === 'approvals') && <ApprovalsSection view={view} />}
      {(view === 'all' || view === 'tasks') && (
        <TasksSection view={view} onOpenSession={onOpenTaskSession} />
      )}
      {(view === 'all' || view === 'inbox') && <InboxSection view={view} />}
    </div>
  );
}
