import { Button, Input, Select, Tabs } from '@lumio/ui';
import {
  CRON_PRESETS,
  parseCron,
  type AgentDraftInput,
  type AgentInfo,
  type AgentPatch,
  type Provider,
} from '@lumio/protocol';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  availableProviders,
  modelSelectOptions,
  modelsForProvider,
  PROVIDER_INFO,
} from '../app/providers-ui';
import { StatusBanners } from '../chat/ChatView';
import { ConversationView } from '../chat/ConversationView';
import { CodeConversation } from '../code/CodeConversation';
import { formatWhen } from '../chat/groups';
import { useChat, useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { IconBot, IconClose, IconPlus, IconSend, IconTrash } from '../shell/icons';
import {
  buildCron,
  describeCron,
  parseSchedule,
  WEEK_DAYS,
  type ScheduleMode,
  type ScheduleSpec,
} from './agents-controller';
import { useAgents } from './hooks';
import { openMobileDetail, paneClasses, useMobilePane, useOpenDetailOn } from '../shell/mobile';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Modèles d'agents proposés à la création : un point de départ, tout reste modifiable. */
const TEMPLATES: Array<{ title: string; draft: AgentDraftInput }> = [
  {
    title: 'Veille quotidienne',
    draft: {
      name: 'Veille',
      role: 'Surveille un sujet et résume les nouveautés',
      mission:
        'Cherche les nouveautés importantes sur les sujets de ton contexte et fais-en un résumé de 5 points maximum, avec les sources.',
      schedule: '0 8 * * *',
    },
  },
  {
    title: 'Revue de fin de journée',
    draft: {
      name: 'Bilan',
      role: 'Fait le point sur la journée et prépare le lendemain',
      mission:
        'Fais le bilan de la journée à partir de tes outils (agenda, tâches, mails) et propose les 3 priorités de demain.',
      schedule: '0 19 * * 1-5',
    },
  },
  {
    title: 'Coordinateur',
    draft: {
      name: 'Coordinateur',
      role: 'Répartit le travail entre les autres agents et assemble leurs réponses',
      instructions:
        'Découpe chaque demande en sous-tâches, confie chacune à l’agent le plus compétent avec ask_agent, puis synthétise.',
    },
  },
];

const STATUS: Record<string, { dot: string; label: string }> = {
  working: { dot: 'bg-accent animate-pulse', label: 'au travail' },
  waiting: { dot: 'bg-warn', label: 'attend ta réponse' },
  error: { dot: 'bg-danger', label: 'erreur' },
  idle: { dot: 'bg-fg-2/40', label: 'au repos' },
};

function AgentProviderSelect({
  value,
  onChange,
}: {
  value: Provider;
  onChange: (p: Provider) => void;
}) {
  const providers = useChat((s) => s.providers);
  const options = availableProviders(providers).map((p) => ({
    value: p,
    label: PROVIDER_INFO[p].name,
  }));
  return (
    <Select
      ariaLabel="Fournisseur"
      testId="agent-provider"
      value={value}
      options={options}
      onChange={(v) => onChange(v as Provider)}
      className="w-full justify-between"
    />
  );
}

function AgentModelSelect({
  provider,
  value,
  onChange,
}: {
  provider: Provider;
  value: string | null;
  onChange: (model: string | null) => void;
}) {
  const providers = useChat((s) => s.providers);
  const settings = useChat((s) => s.settings);
  const models = modelsForProvider(provider, providers, settings);
  const options = [
    { value: '', label: 'Modèle par défaut' },
    ...modelSelectOptions(models),
    ...(value && !models.some((m) => m.id === value) ? [{ value, label: value }] : []),
  ];
  return (
    <Select
      ariaLabel="Modèle"
      testId="agent-model"
      value={value ?? ''}
      options={options}
      searchPlaceholder="Rechercher un modèle…"
      onChange={(v) => onChange(v || null)}
      className="w-full justify-between"
    />
  );
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-bg/70 p-0 backdrop-blur-[2px] lumio-fade md:items-center md:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex w-full flex-col border-t border-line-strong bg-panel p-5 shadow-[var(--shadow-pop)] lumio-pop max-md:max-h-[92dvh] max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1rem)] lumy-sheet md:max-h-[85dvh] md:max-w-lg md:rounded-2xl md:border"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          aria-hidden
          className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-line-strong md:hidden"
        />
        <div className="mb-4 flex shrink-0 items-center justify-between gap-3">
          <h2 className="text-base font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="-mr-1.5 inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg"
          >
            <IconClose />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-fg">{label}</span>
      {hint && <span className="ml-2 text-xs text-fg-2">{hint}</span>}
      <div className="mt-1.5">{children}</div>
    </label>
  );
}

export const textareaCls =
  'w-full resize-y rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-fg placeholder:text-fg-2/80 hover:border-line-strong focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/25';

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  testId,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint: string;
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={`flex min-h-11 items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5 ${
        disabled ? 'opacity-60' : 'cursor-pointer hover:bg-panel-3'
      }`}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-fg">{label}</span>
        <span className="block text-xs text-fg-2">{hint}</span>
      </span>
      <span className="relative inline-flex h-5.5 w-10 shrink-0 items-center">
        <input
          type="checkbox"
          className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          checked={checked}
          disabled={disabled}
          data-testid={testId}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span
          aria-hidden
          className="pointer-events-none inline-flex h-5.5 w-10 shrink-0 items-center rounded-full border border-line-strong bg-panel-3 transition-colors peer-checked:border-accent-btn peer-checked:bg-accent-btn peer-focus-visible:ring-2 peer-focus-visible:ring-accent/35 peer-checked:[&>span]:translate-x-5 peer-checked:[&>span]:bg-ink"
        >
          <span className="size-4 translate-x-0.5 rounded-full bg-fg-2 transition-transform" />
        </span>
      </span>
    </label>
  );
}

function CreateAgent({ onClose }: { onClose: () => void }) {
  const { agents } = useRuntime();
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Au démarrage, le cœur peut ne pas être encore joint : on attend plutôt que d'échouer.
  const offline = useChat((st) => st.link !== 'open');

  async function create(draft: AgentDraftInput) {
    setBusy(true);
    setError(null);
    try {
      const agent = await agents.create(draft);
      onClose();
      await agents.open(agent.id);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Nouvel agent" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && !offline) void create({ name, role });
        }}
      >
        <Field label="Nom">
          <Input
            autoFocus
            value={name}
            maxLength={60}
            placeholder="ex. Veille, Comptable, Coach…"
            data-testid="agent-new-name"
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Rôle" hint="une phrase, visible des autres agents">
          <Input value={role} maxLength={300} onChange={(e) => setRole(e.target.value)} />
        </Field>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button
            type="submit"
            disabled={!name.trim() || busy || offline}
            data-testid="agent-new-submit"
          >
            Créer
          </Button>
        </div>
      </form>
      <div className="mt-6 border-t border-line pt-4">
        <p className="mb-2 text-xs font-medium tracking-wide text-fg-2 uppercase">
          Ou partir d’un modèle
        </p>
        <div className="space-y-2">
          {TEMPLATES.map((t) => (
            <button
              key={t.title}
              type="button"
              disabled={busy || offline}
              onClick={() => void create(t.draft)}
              className="block w-full rounded-lg border border-line px-3 py-2 text-left hover:border-line-strong hover:bg-panel-3"
            >
              <span className="block text-sm font-medium text-fg">{t.title}</span>
              <span className="block text-xs text-fg-2">{t.draft.role}</span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

/** Formulaire de configuration : enregistrement explicite (les champs longs ne partent pas à chaque frappe). */
function AgentConfig({ agent }: { agent: AgentInfo }) {
  const { agents } = useRuntime();
  const providers = useChat((s) => s.providers);
  const settings = useChat((s) => s.settings);
  const projects = useChat((s) => s.projects);
  const projectList = useMemo(
    () => Object.values(projects).sort((a, b) => a.createdAt - b.createdAt),
    [projects],
  );
  const [form, setForm] = useState(agent);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [spec, setSpec] = useState<ScheduleSpec>(() => parseSchedule(agent.schedule));
  // Formulaire initialisé une fois par agent (AgentPage a `key={agent.id}`) : une diffusion du cœur n'écrase pas
  // une saisie en cours.

  const set = <K extends keyof AgentInfo>(k: K, v: AgentInfo[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setSaved(false);
  };
  const cronOk = !form.schedule || parseCron(form.schedule) !== null;
  const patch = useMemo<AgentPatch>(() => {
    const keys = [
      'name',
      'role',
      'instructions',
      'mission',
      'context',
      'provider',
      'model',
      'mcp',
      'talk',
      'memoryMode',
      'projectId',
      'schedule',
      'scheduleEnabled',
      'freshSessionOnCron',
    ] as const;
    const p: Record<string, unknown> = {};
    for (const k of keys) if (form[k] !== agent[k]) p[k] = form[k];
    return p as AgentPatch;
  }, [form, agent]);
  const dirty = Object.keys(patch).length > 0;

  async function save() {
    setError(null);
    try {
      await agents.update(agent.id, {
        ...patch,
        ...(patch.model !== undefined ? { model: patch.model?.trim() || null } : {}),
      });
      setSaved(true);
    } catch (e) {
      setError(errText(e));
    }
  }

  const scheduleOptions: Array<{ value: ScheduleMode; label: string }> = [
    { value: 'hourly', label: 'Toutes les heures' },
    { value: 'daily', label: 'Tous les jours' },
    { value: 'weekdays', label: 'Jours ouvrés (lun–ven)' },
    { value: 'weekly', label: 'Certains jours de la semaine' },
    { value: 'monthly', label: 'Une fois par mois' },
    { value: 'custom', label: 'Personnalisée (cron)…' },
  ];
  const updateSpec = (change: Partial<ScheduleSpec>) => {
    const next = { ...spec, ...change };
    setSpec(next);
    const cron = buildCron(next);
    if (cron) set('schedule', cron);
  };
  const timeValue = `${String(spec.hour).padStart(2, '0')}:${String(spec.minute).padStart(2, '0')}`;

  return (
    <form
      className="mx-auto w-full max-w-3xl space-y-6 px-8 pt-6 pb-24 max-md:px-4 max-md:pt-4 max-md:pb-20"
      data-testid="agent-config"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && cronOk) void save();
      }}
    >
      <section className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
        <Field label="Nom">
          <Input value={form.name} maxLength={60} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="Rôle">
          <Input value={form.role} maxLength={300} onChange={(e) => set('role', e.target.value)} />
        </Field>
      </section>
      <Field label="Mission" hint="ce que l’agent accomplit à chaque exécution">
        <textarea
          rows={3}
          className={textareaCls}
          value={form.mission}
          data-testid="agent-mission"
          placeholder="ex. Chaque matin, résume mes mails non lus et signale ce qui est urgent."
          onChange={(e) => set('mission', e.target.value)}
        />
      </Field>
      <Field label="Instructions" hint="ton, règles, limites">
        <textarea
          rows={4}
          className={textareaCls}
          value={form.instructions}
          placeholder="ex. Réponds en français, sois bref, ne supprime jamais rien sans me demander."
          onChange={(e) => set('instructions', e.target.value)}
        />
      </Field>
      <Field label="Contexte" hint="connaissances, notes, informations utiles">
        <textarea
          rows={6}
          className={`${textareaCls} font-mono text-xs`}
          value={form.context}
          placeholder="Colle ici ce que l’agent doit savoir."
          onChange={(e) => set('context', e.target.value)}
        />
      </Field>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Moteur et outils</h3>
        <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
          <Field label="Fournisseur" hint="changer repart d’une conversation neuve">
            <AgentProviderSelect
              value={form.provider}
              onChange={(v) => {
                setForm((f) => {
                  const nextModels = modelsForProvider(v, providers, settings);
                  const keepModel =
                    f.model && nextModels.some((m) => m.id === f.model) ? f.model : null;
                  return { ...f, provider: v, model: keepModel };
                });
                setSaved(false);
              }}
            />
          </Field>
          <Field label="Modèle" hint="selon le fournisseur choisi">
            <AgentModelSelect
              provider={form.provider}
              value={form.model}
              onChange={(m) => set('model', m)}
            />
          </Field>
        </div>
        <Toggle
          checked={form.mcp}
          onChange={(v) => set('mcp', v)}
          label="Accès aux serveurs MCP"
          hint="Les serveurs MCP globaux et le navigateur intégré ; leurs outils sont acceptés automatiquement."
        />
        <Toggle
          checked={form.projectId !== null}
          testId="agent-code"
          onChange={(v) => set('projectId', v ? (projectList[0]?.id ?? null) : null)}
          label="Agent code"
          hint={
            projectList.length
              ? 'L’agent travaille dans un projet : il lit, cherche, modifie le code et lance des commandes, comme dans l’onglet Code. Ses actions sont acceptées automatiquement.'
              : 'Ajoute d’abord un projet dans l’onglet Code pour pouvoir en confier un à l’agent.'
          }
          disabled={!projectList.length && form.projectId === null}
        />
        {form.projectId !== null && (
          <Field label="Projet" hint="changer repart d’une conversation neuve">
            <Select
              ariaLabel="Projet de l’agent"
              value={form.projectId}
              options={projectList.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(v) => set('projectId', v)}
            />
          </Field>
        )}
        <Toggle
          checked={form.talk}
          onChange={(v) => set('talk', v)}
          label="Discussion avec les autres agents"
          hint="L’agent peut écrire aux autres (outil ask_agent) et recevoir leurs messages."
        />
        <Field
          label="Accès à la mémoire persistante"
          hint="Contrôle si l’agent reçoit ta mémoire et peut y lire ou enregistrer ses propres faits."
        >
          <Select
            ariaLabel="Accès mémoire de l’agent"
            testId="agent-memory-mode"
            value={form.memoryMode}
            options={[
              { value: 'none', label: 'Aucun (isolé)' },
              { value: 'read', label: 'Lecture seule (recall)' },
              { value: 'read_write', label: 'Lecture et écriture (mémoire propre incluse)' },
            ]}
            onChange={(v) => set('memoryMode', v as AgentInfo['memoryMode'])}
          />
        </Field>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Planification</h3>
        <Toggle
          checked={form.scheduleEnabled}
          testId="agent-schedule-enabled"
          onChange={(v) => {
            set('scheduleEnabled', v);
            if (v && !form.schedule) set('schedule', CRON_PRESETS[1]!.cron);
          }}
          label="Agir seul selon un horaire"
          hint="Lumio doit être ouvert (ou le cœur lancé sur un serveur) pour que l’agent se réveille."
        />
        {form.scheduleEnabled && (
          <>
            <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
              <Field label="Fréquence">
                <Select
                  ariaLabel="Fréquence"
                  value={spec.mode}
                  options={scheduleOptions}
                  onChange={(v) => updateSpec({ mode: v as ScheduleMode })}
                />
              </Field>
              {spec.mode === 'hourly' && (
                <Field label="À la minute">
                  <Input
                    type="number"
                    min={0}
                    max={59}
                    value={spec.minute}
                    data-testid="agent-minute"
                    onChange={(e) =>
                      updateSpec({ minute: Math.min(59, Math.max(0, Number(e.target.value) || 0)) })
                    }
                  />
                </Field>
              )}
              {spec.mode !== 'hourly' && spec.mode !== 'custom' && (
                <Field label="Heure d’exécution">
                  <Input
                    type="time"
                    value={timeValue}
                    data-testid="agent-time"
                    onChange={(e) => {
                      const [h, m] = e.target.value.split(':').map(Number);
                      if (h !== undefined && m !== undefined && !Number.isNaN(h + m))
                        updateSpec({ hour: h, minute: m });
                    }}
                  />
                </Field>
              )}
              {spec.mode === 'monthly' && (
                <Field label="Jour du mois" hint="Les mois plus courts sont ignorés (ex. 31)">
                  <Input
                    type="number"
                    min={1}
                    max={31}
                    value={spec.dayOfMonth}
                    data-testid="agent-dom"
                    onChange={(e) =>
                      updateSpec({
                        dayOfMonth: Math.min(31, Math.max(1, Number(e.target.value) || 1)),
                      })
                    }
                  />
                </Field>
              )}
              {spec.mode === 'custom' && (
                <Field label="Expression cron" hint="min heure jour mois jour-semaine">
                  <Input
                    value={form.schedule ?? ''}
                    placeholder="*/30 9-18 * * 1-5"
                    className={cronOk ? '' : 'border-danger'}
                    data-testid="agent-cron"
                    onChange={(e) => set('schedule', e.target.value || null)}
                  />
                </Field>
              )}
            </div>
            {spec.mode === 'weekly' && (
              <div className="flex flex-wrap gap-2" role="group" aria-label="Jours de la semaine">
                {WEEK_DAYS.map((d) => {
                  const on = spec.days.includes(d.value);
                  return (
                    <button
                      key={d.value}
                      type="button"
                      aria-pressed={on}
                      aria-label={d.label}
                      title={d.label}
                      data-testid={`agent-day-${d.value}`}
                      className={`h-8 w-8 rounded-full border text-xs font-medium ${on ? 'border-accent bg-accent text-white' : 'border-line text-fg-2 hover:bg-line/40'}`}
                      onClick={() => {
                        const days = on
                          ? spec.days.filter((x) => x !== d.value)
                          : [...spec.days, d.value];
                        updateSpec({ days: days.length ? days : spec.days });
                      }}
                    >
                      {d.short}
                    </button>
                  );
                })}
              </div>
            )}
            <Toggle
              checked={form.freshSessionOnCron}
              testId="agent-fresh-cron"
              onChange={(v) => set('freshSessionOnCron', v)}
              label="Contexte léger à chaque exécution planifiée"
              hint="Garde tout l’historique affiché, mais ne renvoie au modèle que le résumé du dernier compte rendu (économise fortement les tokens)."
            />
          </>
        )}
        {form.scheduleEnabled && form.schedule && cronOk && (
          <p className="text-xs text-fg-2">
            {describeCron(form.schedule)}
            {agent.nextRunAt && !dirty
              ? ` — prochaine exécution ${new Date(agent.nextRunAt).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}`
              : ''}
          </p>
        )}
        {!cronOk && <p className="text-xs text-danger">Expression cron invalide.</p>}
      </section>

      <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-line bg-bg py-3">
        {error && <p className="mr-auto text-sm text-danger">{error}</p>}
        {saved && !dirty && <span className="text-xs text-fg-2">Enregistré</span>}
        <Button
          type="button"
          variant="ghost"
          disabled={!dirty}
          onClick={() => {
            setForm(agent);
            setError(null);
          }}
        >
          Annuler
        </Button>
        <Button type="submit" disabled={!dirty || !cronOk} data-testid="agent-save">
          Enregistrer
        </Button>
      </div>
    </form>
  );
}

function AgentPage({ agent }: { agent: AgentInfo }) {
  const { agents } = useRuntime();
  const session = useChat((s) => (agent.sessionId ? s.sessions[agent.sessionId] : undefined));
  const [tab, setTab] = useState<'conversation' | 'config'>(() =>
    agent.mission || agent.instructions ? 'conversation' : 'config',
  );
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const busy = session?.status === 'working' || session?.status === 'waiting';
  const status = STATUS[session?.status ?? 'idle'] ?? STATUS['idle']!;

  async function run() {
    setError(null);
    try {
      await agents.run(agent.id, note);
      setNote('');
      setTab('conversation');
    } catch (e) {
      setError(errText(e));
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-start gap-3 border-b border-line px-6 py-4">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
          <IconBot />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold" data-testid="agent-title">
            {agent.name}
          </h1>
          <p className="flex items-center gap-2 truncate text-xs text-fg-2">
            <span className={`size-2 shrink-0 rounded-full ${status.dot}`} />
            {status.label}
            {agent.role && <span className="truncate">· {agent.role}</span>}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Input
            value={note}
            placeholder="Consigne pour cette fois (facultatif)"
            aria-label="Consigne pour cette exécution"
            className="w-64"
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !busy) void run();
            }}
          />
          <Button onClick={() => void run()} disabled={busy} data-testid="agent-run">
            <IconSend />
            Lancer
          </Button>
          <button
            type="button"
            aria-label="Supprimer l’agent"
            onClick={() => setRemoving(true)}
            className="rounded-md p-2 text-fg-2 hover:text-danger"
          >
            <IconTrash />
          </button>
        </div>
      </header>
      {error && <p className="px-6 pt-2 text-sm text-danger">{error}</p>}
      <div className="border-b border-line px-6">
        <Tabs
          label="Vue de l’agent"
          value={tab}
          onChange={(id) => setTab(id as 'conversation' | 'config')}
          items={[
            { id: 'conversation', label: 'Conversation' },
            { id: 'config', label: 'Configuration' },
          ]}
        />
      </div>
      {tab === 'conversation' ? (
        <div className="flex min-h-0 flex-1 flex-col" aria-label="Conversation de l’agent">
          <StatusBanners />
          {agent.projectId ? (
            <CodeConversation sessionId={agent.sessionId} />
          ) : (
            <ConversationView />
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <AgentConfig agent={agent} />
        </div>
      )}
      {removing && (
        <ConfirmDialog
          title="Supprimer cet agent ?"
          text={`« ${agent.name} » et toute sa conversation seront supprimés définitivement.`}
          confirmLabel="Supprimer"
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false);
            void agents.remove(agent.id).catch(() => undefined);
          }}
        />
      )}
    </div>
  );
}

function AgentItem({ agent, active }: { agent: AgentInfo; active: boolean }) {
  const { agents } = useRuntime();
  const session = useChat((s) => (agent.sessionId ? s.sessions[agent.sessionId] : undefined));
  const now = useChat((s) => s.now);
  const status = STATUS[session?.status ?? 'idle'] ?? STATUS['idle']!;
  const next =
    agent.scheduleEnabled && agent.schedule
      ? describeCron(agent.schedule)
      : agent.lastRunAt
        ? `actif ${formatWhen(agent.lastRunAt, now)}`
        : 'à la demande';
  return (
    <li>
      <button
        type="button"
        aria-current={active ? 'true' : undefined}
        data-testid={`agent-item-${agent.name}`}
        onClick={() => {
          openMobileDetail('agents');
          void agents.open(agent.id);
        }}
        className={`flex w-full items-start gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-all max-md:min-h-12 ${active ? 'bg-accent/12 text-fg ring-1 ring-inset ring-accent/25' : 'hover:bg-panel-3/65'}`}
      >
        <span
          className={`mt-1.5 size-2 shrink-0 rounded-full ${status.dot}`}
          title={status.label}
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-fg">{agent.name}</span>
          <span className="block truncate text-xs text-fg-2">
            {agent.scheduleEnabled ? '⏱ ' : ''}
            {next}
          </span>
        </span>
      </button>
    </li>
  );
}

/** Onglet Agents : IA autonomes avec mission, contexte, outils MCP, échanges entre agents et planification. */
export function AgentsView() {
  const all = useAgents((s) => s.agents);
  const openId = useAgents((s) => s.openId);
  const loaded = useAgents((s) => s.loaded);
  const { agents } = useRuntime();
  const [creating, setCreating] = useState(false);
  const list = useMemo(
    () => Object.values(all).sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    [all],
  );
  const open = openId ? all[openId] : undefined;
  useOpenDetailOn('agents', openId);
  const cls = paneClasses(useMobilePane('agents'));

  // Revenir sur l'onglet : la conversation de l'agent ouvert redevient la conversation affichée.
  useEffect(() => {
    if (openId) void agents.open(openId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <nav
        className={`studio-sidebar flex w-[276px] shrink-0 flex-col overflow-hidden max-md:border-r max-md:border-line/75 ${cls.list}`}
        aria-label="Liste des agents"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line/70 px-3.5">
          <h2 className="font-display text-sm font-bold tracking-tight text-fg">Agents</h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setCreating(true)}
            data-testid="agent-new"
            className="h-7 gap-1 px-2 text-xs max-md:min-h-10 max-md:px-3"
          >
            <IconPlus />
            Nouveau
          </Button>
        </div>
        <ul
          className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2"
          data-testid="agent-list"
        >
          {list.map((a) => (
            <AgentItem key={a.id} agent={a} active={a.id === openId} />
          ))}
        </ul>
      </nav>
      <main
        className={`studio-pane flex min-w-0 flex-1 flex-col overflow-hidden ${cls.detail}`}
        aria-label="Agent"
      >
        {open ? (
          <AgentPage key={open.id} agent={open} />
        ) : (
          <div className="m-auto max-w-md px-6 text-center">
            <div className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-accent/15 text-accent">
              <IconBot />
            </div>
            <h1 className="text-lg font-semibold">
              {loaded && list.length === 0 ? 'Crée ton premier agent' : 'Choisis un agent'}
            </h1>
            <p className="mt-2 text-sm text-fg-2">
              Un agent a son rôle, ses instructions, une mission et son propre contexte. Il utilise
              tes serveurs MCP, discute avec les autres agents et peut agir seul selon un horaire.
            </p>
            <Button className="mt-5" onClick={() => setCreating(true)}>
              <IconPlus />
              Nouvel agent
            </Button>
          </div>
        )}
      </main>
      {creating && <CreateAgent onClose={() => setCreating(false)} />}
    </>
  );
}
