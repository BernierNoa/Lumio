import { Button, Input } from '@lumio/ui';
import { parseCron, type LumyRoutine, type LumyRoutineRunStatus } from '@lumio/protocol';
import { useMemo, useState } from 'react';
import { Field, Modal, Toggle, textareaCls } from '../agents/AgentsView';
import { useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { IconPencil, IconPlay, IconPlus, IconTrash } from '../shell/icons';
import { useLumy } from './hooks';
import {
  Badge,
  CronPicker,
  DOT_CLS,
  EmptyState,
  HEARTBEAT_PRESETS,
  LumySwitch,
  Section,
  describeSchedule,
  errText,
  fmtDateTime,
  fmtRelative,
  type Tone,
} from './lumy-shared';

const RUN_STATUS: Record<LumyRoutineRunStatus, { label: string; tone: Tone } | null> = {
  idle: null,
  running: { label: 'En cours', tone: 'accent' },
  ok: { label: 'OK', tone: 'ok' },
  error: { label: 'Erreur', tone: 'danger' },
};

// --- Heartbeat ---

function HeartbeatCard() {
  const { lumy } = useRuntime();
  const profile = useLumy((s) => s.snapshot?.profile);
  const [cron, setCron] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [launched, setLaunched] = useState(false);
  if (!profile) return null;
  const value = cron ?? profile.heartbeatCron;
  const valid = value.trim() === '' || parseCron(value) !== null;
  const dirty = cron !== null && cron.trim() !== profile.heartbeatCron;

  async function save(patch: { heartbeatEnabled?: boolean; heartbeatCron?: string }) {
    setError(null);
    try {
      await lumy.updateProfile(patch);
      if (patch.heartbeatCron !== undefined) setCron(null);
    } catch (e) {
      setError(errText(e));
    }
  }

  return (
    <section
      className="rounded-xl border border-line bg-panel p-4 max-md:p-3.5"
      data-testid="lumy-heartbeat"
      aria-label="Heartbeat proactif"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-fg">Heartbeat proactif</h2>
            <Badge
              tone={profile.heartbeatEnabled ? 'ok' : 'neutral'}
              testId="lumy-heartbeat-status"
            >
              <span
                aria-hidden
                className={`size-1.5 rounded-full ${profile.heartbeatEnabled ? DOT_CLS.ok : DOT_CLS.neutral}`}
              />
              {profile.heartbeatEnabled ? 'Actif' : 'Désactivé'}
            </Badge>
          </div>
          <p className="mt-1 max-w-xl text-xs text-fg-2">
            À intervalles réguliers, Lumy fait le point toute seule : elle regarde tes tâches, tes
            routines et ce qui mérite ton attention, puis dépose un message dans ta boîte de
            réception.
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={launching}
          data-testid="lumy-heartbeat-run"
          className="max-sm:w-full max-md:min-h-10"
          onClick={() => {
            setLaunching(true);
            setError(null);
            lumy
              .runHeartbeat()
              .then(() => setLaunched(true))
              .catch((e: unknown) => setError(errText(e)))
              .finally(() => setLaunching(false));
          }}
        >
          <IconPlay />
          Lancer un heartbeat
        </Button>
      </div>
      <div className="mt-4 space-y-3">
        <Toggle
          checked={profile.heartbeatEnabled}
          testId="lumy-heartbeat-enabled"
          onChange={(v) => void save({ heartbeatEnabled: v })}
          label="Heartbeat actif"
          hint="Lumio doit être ouvert (ou le cœur lancé sur un serveur) pour que Lumy se réveille."
        />
        {profile.heartbeatEnabled && (
          <>
            <CronPicker
              value={value}
              presets={HEARTBEAT_PRESETS}
              testId="lumy-heartbeat-cron"
              onChange={(c) => {
                setCron(c);
                if (HEARTBEAT_PRESETS.some((p) => p.cron === c)) void save({ heartbeatCron: c });
              }}
            />
            {dirty && (
              <div className="flex justify-end">
                <Button
                  size="sm"
                  className="max-sm:w-full max-md:min-h-10"
                  disabled={!valid || value.trim() === ''}
                  onClick={() => void save({ heartbeatCron: value.trim() })}
                >
                  Enregistrer la fréquence
                </Button>
              </div>
            )}
          </>
        )}
        <dl className="grid grid-cols-2 gap-2.5 text-xs max-sm:grid-cols-1">
          <div className="rounded-lg border border-line/70 bg-panel-2 px-3 py-2">
            <dt className="text-fg-2">Dernier heartbeat</dt>
            <dd className="mt-0.5 text-sm text-fg">{fmtDateTime(profile.lastHeartbeatAt)}</dd>
          </div>
          <div className="rounded-lg border border-line/70 bg-panel-2 px-3 py-2">
            <dt className="text-fg-2">Prochain heartbeat</dt>
            <dd className="mt-0.5 text-sm text-fg">
              {profile.heartbeatEnabled ? fmtDateTime(profile.nextHeartbeatAt) : 'Désactivé'}
            </dd>
          </div>
        </dl>
        {launched && (
          <p className="text-xs text-ok">Heartbeat lancé : le résultat arrivera dans l’activité.</p>
        )}
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    </section>
  );
}

// --- Routines ---

interface RoutineForm {
  name: string;
  description: string;
  prompt: string;
  schedule: string;
  enabled: boolean;
  freshSession: boolean;
  requireApproval: boolean;
}

const EMPTY_FORM: RoutineForm = {
  name: '',
  description: '',
  prompt: '',
  schedule: '0 8 * * *',
  enabled: true,
  freshSession: true,
  requireApproval: false,
};

function RoutineEditor({ routine, onClose }: { routine: LumyRoutine | null; onClose: () => void }) {
  const { lumy } = useRuntime();
  const [form, setForm] = useState<RoutineForm>(
    routine
      ? {
          name: routine.name,
          description: routine.description,
          prompt: routine.prompt,
          schedule: routine.schedule,
          enabled: routine.enabled,
          freshSession: routine.freshSession,
          requireApproval: routine.requireApproval,
        }
      : EMPTY_FORM,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof RoutineForm>(k: K, v: RoutineForm[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const ok =
    form.name.trim() !== '' && form.prompt.trim() !== '' && parseCron(form.schedule) !== null;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const payload = { ...form, name: form.name.trim(), schedule: form.schedule.trim() };
      if (routine) await lumy.updateRoutine(routine.id, payload);
      else await lumy.createRoutine(payload);
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={routine ? 'Modifier la routine' : 'Nouvelle routine'} onClose={onClose}>
      <form
        className="space-y-4"
        data-testid="lumy-routine-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) void submit();
        }}
      >
        <Field label="Nom">
          <Input
            autoFocus
            value={form.name}
            maxLength={80}
            placeholder="ex. Revue de presse du matin"
            data-testid="lumy-routine-name"
            onChange={(e) => set('name', e.target.value)}
          />
        </Field>
        <Field label="Description" hint="facultative">
          <Input
            value={form.description}
            maxLength={400}
            onChange={(e) => set('description', e.target.value)}
          />
        </Field>
        <Field label="Consigne" hint="ce que Lumy fait à chaque exécution">
          <textarea
            rows={4}
            className={textareaCls}
            value={form.prompt}
            data-testid="lumy-routine-prompt"
            placeholder="ex. Résume mes mails non lus et signale ce qui est urgent."
            onChange={(e) => set('prompt', e.target.value)}
          />
        </Field>
        <div>
          <span className="text-sm font-medium text-fg">Planification</span>
          <div className="mt-1.5">
            <CronPicker
              value={form.schedule}
              onChange={(c) => set('schedule', c)}
              testId="lumy-routine-cron"
            />
          </div>
        </div>
        <div className="space-y-2">
          <Toggle
            checked={form.enabled}
            onChange={(v) => set('enabled', v)}
            label="Routine active"
            hint="Désactivée, elle ne s’exécute plus seule (mais reste lançable à la main)."
          />
          <Toggle
            checked={form.freshSession}
            onChange={(v) => set('freshSession', v)}
            label="Session fraîche à chaque exécution"
            hint="Repart d’un contexte neuf : plus économe en tokens, sans mémoire des exécutions passées."
          />
          <Toggle
            checked={form.requireApproval}
            onChange={(v) => set('requireApproval', v)}
            label="Demander approbation avant action sensible"
            hint="Les actions sensibles de la routine attendent ton accord dans l’onglet Activité."
          />
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" disabled={!ok || busy} data-testid="lumy-routine-save">
            {routine ? 'Enregistrer' : 'Créer la routine'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RoutineCard({
  routine,
  onEdit,
}: {
  routine: LumyRoutine;
  onEdit: (r: LumyRoutine) => void;
}) {
  const { lumy } = useRuntime();
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [running, setRunning] = useState(false);
  const status = RUN_STATUS[routine.lastStatus];

  const act = (fn: () => Promise<unknown>) => {
    setError(null);
    return fn().catch((e: unknown) => setError(errText(e)));
  };

  return (
    <article
      data-testid="lumy-routine"
      className={`rounded-xl border border-line bg-panel p-4 max-md:p-3.5 ${routine.enabled ? '' : 'opacity-75'}`}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{routine.name}</h3>
        {status && <Badge tone={status.tone}>{status.label}</Badge>}
        <LumySwitch
          compact
          checked={routine.enabled}
          ariaLabel={`Routine ${routine.name} active`}
          label={routine.enabled ? 'Active' : 'En pause'}
          onChange={(v) => void act(() => lumy.updateRoutine(routine.id, { enabled: v }))}
        />
      </header>
      {routine.description && <p className="mt-1 text-xs text-fg-2">{routine.description}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-fg">
        <span>{describeSchedule(routine.schedule)}</span>
        <span className="rounded-md border border-line bg-panel-2 px-1.5 py-0.5 font-mono text-[11px] text-fg-2">
          {routine.schedule}
        </span>
      </div>
      <p className="mt-1 text-xs text-fg-2">
        {routine.runCount} exécution{routine.runCount > 1 ? 's' : ''}
        {routine.lastRunAt ? ` · dernière ${fmtRelative(routine.lastRunAt)}` : ''}
        {routine.enabled && routine.nextRunAt
          ? ` · prochaine ${fmtDateTime(routine.nextRunAt)}`
          : ''}
      </p>
      {(routine.freshSession || routine.requireApproval) && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {routine.freshSession && <Badge>Session fraîche</Badge>}
          {routine.requireApproval && <Badge tone="warn">Avec approbation</Badge>}
        </div>
      )}
      {routine.lastStatus === 'error' && routine.lastError && (
        <p className="mt-2 text-xs text-danger">{routine.lastError}</p>
      )}
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      <footer className="mt-3 flex flex-wrap items-center gap-2 max-sm:flex-wrap">
        <Button
          variant="ghost"
          size="sm"
          className="max-md:min-h-9"
          disabled={running || routine.lastStatus === 'running'}
          data-testid="lumy-routine-run"
          onClick={() => {
            setRunning(true);
            void act(() => lumy.runRoutine(routine.id)).finally(() => setRunning(false));
          }}
        >
          <IconPlay />
          Exécuter
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="max-md:min-h-9"
          onClick={() => onEdit(routine)}
        >
          <IconPencil />
          Modifier
        </Button>
        <button
          type="button"
          aria-label={`Supprimer la routine ${routine.name}`}
          onClick={() => setRemoving(true)}
          className="ml-auto grid size-9 place-items-center rounded-md text-fg-2 hover:text-danger"
        >
          <IconTrash />
        </button>
      </footer>
      {removing && (
        <ConfirmDialog
          title="Supprimer cette routine ?"
          text={`« ${routine.name} » ne s’exécutera plus. Ses résultats déjà reçus sont conservés.`}
          confirmLabel="Supprimer"
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false);
            void act(() => lumy.removeRoutine(routine.id));
          }}
        />
      )}
    </article>
  );
}

/** Onglet Routines : heartbeat proactif et tâches planifiées récurrentes. */
export function LumyRoutinesTab() {
  const routines = useLumy((s) => s.snapshot?.routines);
  const [editing, setEditing] = useState<LumyRoutine | null | 'new'>(null);
  const list = useMemo(
    () => [...(routines ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    [routines],
  );
  return (
    <div
      className="mx-auto w-full max-w-3xl space-y-8 px-6 py-5 pb-8 max-md:px-3.5 max-md:py-4"
      data-testid="lumy-routines"
    >
      <HeartbeatCard />
      <Section
        title="Routines planifiées"
        hint="Des tâches que Lumy répète seule, à l’heure voulue."
        count={list.length}
        action={
          <Button
            variant="ghost"
            size="sm"
            data-testid="lumy-routine-new"
            onClick={() => setEditing('new')}
          >
            <IconPlus />
            Nouvelle routine
          </Button>
        }
      >
        {list.length === 0 ? (
          <EmptyState>
            Aucune routine pour l’instant. Crée-en une, ou promeus une mission terminée.
          </EmptyState>
        ) : (
          <div className="space-y-3">
            {list.map((r) => (
              <RoutineCard key={r.id} routine={r} onEdit={setEditing} />
            ))}
          </div>
        )}
      </Section>
      {editing !== null && (
        <RoutineEditor
          key={editing === 'new' ? 'new' : editing.id}
          routine={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
