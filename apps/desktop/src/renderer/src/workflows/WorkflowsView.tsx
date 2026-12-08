import { Button, Input, Select, Tabs } from '@lumio/ui';
import {
  CRON_PRESETS,
  FORBIDDEN_HEADERS,
  WORKFLOW_MAX_STEPS,
  parseCron,
  type WorkflowDraftInput,
  type WorkflowInfo,
  type WorkflowPatch,
  type WorkflowRun,
  type WorkflowStep,
  type WorkflowTrigger,
} from '@lumio/protocol';
import { useEffect, useMemo, useState } from 'react';
import { Field, Modal, textareaCls } from '../agents/AgentsView';
import { describeCron } from '../agents/agents-controller';
import { formatWhen } from '../chat/groups';
import { useChat, useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { IconFlow, IconPlus, IconTrash } from '../shell/icons';
import { openMobileDetail, paneClasses, useMobilePane, useOpenDetailOn } from '../shell/mobile';
import { useWorkflows } from './hooks';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type StepType = WorkflowStep['type'];
const STEP_TYPES: Array<{ value: StepType; label: string; hint: string }> = [
  { value: 'ai', label: 'IA', hint: 'Une IA exécute une consigne (avec tes outils MCP)' },
  { value: 'agent', label: 'Agent', hint: 'Écrit à un de tes agents et attend sa réponse' },
  { value: 'http', label: 'Requête HTTP', hint: 'Appelle une URL, sans IA' },
  { value: 'condition', label: 'Condition', hint: 'Arrête le workflow si la condition est fausse' },
  {
    value: 'transform',
    label: 'Texte',
    hint: 'Assemble un texte à partir des sorties précédentes',
  },
];
const TYPE_LABEL = Object.fromEntries(STEP_TYPES.map((t) => [t.value, t.label])) as Record<
  StepType,
  string
>;

function newStep(type: StepType, taken: Set<string>): WorkflowStep {
  let n = 1;
  while (taken.has(`step${n}`)) n++;
  const id = `step${n}`;
  switch (type) {
    case 'ai':
      return { type, id, prompt: '', provider: 'claude', model: null, effort: null };
    case 'agent':
      return { type, id, agent: '', message: '' };
    case 'http':
      return { type, id, method: 'GET', url: '', headers: {}, body: '' };
    case 'condition':
      return { type, id, value: '{{last}}', operator: 'not_empty', operand: '' };
    case 'transform':
      return { type, id, template: '{{last}}' };
  }
}

/** Modèles de départ : un point de départ, tout reste modifiable. */
const TEMPLATES: Array<{ title: string; hint: string; draft: WorkflowDraftInput }> = [
  {
    title: 'Résumé quotidien',
    hint: 'Chaque matin, une IA prépare un résumé',
    draft: {
      name: 'Résumé quotidien',
      description: 'Chaque matin, une IA prépare un résumé.',
      trigger: { type: 'schedule', cron: '0 8 * * *' },
      steps: [
        { type: 'ai', id: 'resume', prompt: 'Fais le point sur ma journée ({{now}}) en 5 points.' },
      ],
    },
  },
  {
    title: 'Surveiller une page',
    hint: 'Récupère une URL, l’IA décide si quelque chose a changé',
    draft: {
      name: 'Surveillance de page',
      trigger: { type: 'schedule', cron: '0 * * * *' },
      steps: [
        { type: 'http', id: 'page', url: 'https://example.com' },
        {
          type: 'ai',
          id: 'analyse',
          prompt:
            'Voici une page web :\n{{steps.page.output}}\nRéponds ALERTE suivie d’un résumé s’il y a une nouveauté importante, sinon RAS.',
        },
        {
          type: 'condition',
          id: 'alerte',
          value: '{{last}}',
          operator: 'contains',
          operand: 'ALERTE',
        },
        { type: 'transform', id: 'message', template: '{{last}}' },
      ],
    },
  },
  {
    title: 'Vide (manuel)',
    hint: 'Tu ajoutes les étapes toi-même',
    draft: { name: 'Nouveau workflow', steps: [] },
  },
];

const STATUS: Record<string, { dot: string; label: string }> = {
  running: { dot: 'bg-accent animate-pulse', label: 'en cours' },
  success: { dot: 'bg-ok', label: 'réussi' },
  error: { dot: 'bg-danger', label: 'erreur' },
  stopped: { dot: 'bg-warn', label: 'arrêté par une condition' },
  idle: { dot: 'bg-fg-2/40', label: 'jamais lancé' },
};

const triggerLabel = (t: WorkflowTrigger) =>
  t.type === 'schedule' ? describeCron(t.cron) : 'manuel';

// ---------- éditeur d'une étape ----------

function StepEditor({
  step,
  index,
  count,
  onChange,
  onMove,
  onRemove,
}: {
  step: WorkflowStep;
  index: number;
  count: number;
  onChange: (s: WorkflowStep) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const agentNames = useAgentNames();
  const patch = (p: Partial<WorkflowStep>) => onChange({ ...step, ...p } as WorkflowStep);
  return (
    <li className="rounded-xl border border-line bg-panel-2 p-4" data-testid={`wf-step-${index}`}>
      <div className="mb-3 flex items-center gap-2">
        <span className="grid size-6 place-items-center rounded-full bg-accent/15 text-xs font-semibold text-accent">
          {index + 1}
        </span>
        <span className="text-sm font-medium">{TYPE_LABEL[step.type]}</span>
        <code
          className="rounded bg-panel-3 px-1.5 py-0.5 text-xs text-fg-2"
          title="Identifiant de l’étape"
        >
          {step.id}
        </code>
        <span className="ml-auto flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={index === 0}
            onClick={() => onMove(-1)}
            aria-label="Monter"
          >
            ↑
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={index === count - 1}
            onClick={() => onMove(1)}
            aria-label="Descendre"
          >
            ↓
          </Button>
          <Button size="sm" variant="ghost" onClick={onRemove} aria-label="Supprimer l’étape">
            <IconTrash />
          </Button>
        </span>
      </div>
      <div className="space-y-3">
        {step.type === 'ai' && (
          <>
            <Field
              label="Consigne"
              hint="variables : {{last}}, {{trigger.text}}, {{steps.id.output}}"
            >
              <textarea
                rows={4}
                className={textareaCls}
                value={step.prompt}
                placeholder="ex. Résume ce texte en 3 points : {{last}}"
                onChange={(e) => patch({ prompt: e.target.value })}
              />
            </Field>
            <Field label="Modèle" hint="vide = modèle par défaut du fournisseur Claude">
              <Input
                value={step.model ?? ''}
                maxLength={120}
                onChange={(e) => patch({ model: e.target.value.trim() || null })}
              />
            </Field>
          </>
        )}
        {step.type === 'agent' && (
          <>
            <Field label="Agent">
              <Select
                ariaLabel="Agent"
                value={step.agent}
                options={[
                  { value: '', label: 'Choisir un agent…' },
                  ...(step.agent && !agentNames.includes(step.agent)
                    ? [{ value: step.agent, label: `${step.agent} (introuvable)` }]
                    : []),
                  ...agentNames.map((n) => ({ value: n, label: n })),
                ]}
                onChange={(v) => patch({ agent: v })}
              />
            </Field>
            <Field label="Message">
              <textarea
                rows={3}
                className={textareaCls}
                value={step.message}
                onChange={(e) => patch({ message: e.target.value })}
              />
            </Field>
          </>
        )}
        {step.type === 'http' && (
          <>
            <div className="grid grid-cols-[8rem_1fr] gap-3 max-md:grid-cols-1">
              <Field label="Méthode">
                <Select
                  ariaLabel="Méthode"
                  value={step.method}
                  options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({
                    value: m,
                    label: m,
                  }))}
                  onChange={(v) => patch({ method: v as typeof step.method })}
                />
              </Field>
              <Field label="URL">
                <Input
                  value={step.url}
                  placeholder="https://…"
                  onChange={(e) => patch({ url: e.target.value })}
                />
              </Field>
            </div>
            {step.method !== 'GET' && (
              <Field label="Corps de la requête">
                <textarea
                  rows={3}
                  className={`${textareaCls} font-mono text-xs`}
                  value={step.body}
                  onChange={(e) => patch({ body: e.target.value })}
                />
              </Field>
            )}
            <Field
              label="En-têtes"
              hint={`un par ligne « Nom: valeur » — sans ${FORBIDDEN_HEADERS.join(', ')} (pas de secret ici : utilise un serveur MCP via une étape IA)`}
            >
              <textarea
                rows={2}
                className={`${textareaCls} font-mono text-xs`}
                defaultValue={Object.entries(step.headers)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join('\n')}
                onBlur={(e) =>
                  patch({
                    headers: Object.fromEntries(
                      e.target.value
                        .split('\n')
                        .map((l) => l.split(/:(.*)/s))
                        .filter((p) => p[0]?.trim())
                        .map((p) => [p[0]!.trim(), (p[1] ?? '').trim()]),
                    ),
                  })
                }
              />
            </Field>
          </>
        )}
        {step.type === 'condition' && (
          <>
            <Field label="Texte testé">
              <Input value={step.value} onChange={(e) => patch({ value: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
              <Field label="Condition">
                <Select
                  ariaLabel="Condition"
                  value={step.operator}
                  options={[
                    { value: 'contains', label: 'contient' },
                    { value: 'not_contains', label: 'ne contient pas' },
                    { value: 'equals', label: 'est égal à' },
                    { value: 'not_equals', label: 'est différent de' },
                    { value: 'matches', label: 'correspond à (regex)' },
                    { value: 'not_empty', label: 'n’est pas vide' },
                    { value: 'empty', label: 'est vide' },
                  ]}
                  onChange={(v) => patch({ operator: v as typeof step.operator })}
                />
              </Field>
              {step.operator !== 'empty' && step.operator !== 'not_empty' && (
                <Field label="Valeur">
                  <Input
                    value={step.operand}
                    onChange={(e) => patch({ operand: e.target.value })}
                  />
                </Field>
              )}
            </div>
            <p className="text-xs text-fg-2">
              Si la condition est fausse, le workflow s’arrête ici (sans erreur).
            </p>
          </>
        )}
        {step.type === 'transform' && (
          <Field label="Texte" hint="assemble des sorties précédentes">
            <textarea
              rows={3}
              className={textareaCls}
              value={step.template}
              onChange={(e) => patch({ template: e.target.value })}
            />
          </Field>
        )}
      </div>
    </li>
  );
}

function useAgentNames(): string[] {
  const { agents } = useRuntime();
  const [names, setNames] = useState<string[]>(() =>
    Object.values(agents.store.getState().agents).map((a) => a.name),
  );
  useEffect(() => {
    const read = () =>
      setNames(
        Object.values(agents.store.getState().agents)
          .map((a) => a.name)
          .sort((a, b) => a.localeCompare(b, 'fr')),
      );
    read();
    return agents.store.subscribe(read);
  }, [agents]);
  return names;
}

// ---------- éditeur du workflow ----------

function WorkflowEditor({ workflow }: { workflow: WorkflowInfo }) {
  const { workflows } = useRuntime();
  const [form, setForm] = useState({
    name: workflow.name,
    description: workflow.description,
    trigger: workflow.trigger,
    steps: workflow.steps,
  });
  const [custom, setCustom] = useState(
    () =>
      workflow.trigger.type === 'schedule' &&
      !CRON_PRESETS.some((p) => p.cron === (workflow.trigger as { cron: string }).cron),
  );
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Le parent remonte l'éditeur (`key`) quand le workflow change côté cœur : pas de resynchronisation ici.
  const base = workflow;
  const dirty = useMemo(
    () =>
      form.name !== base.name ||
      form.description !== base.description ||
      JSON.stringify(form.trigger) !== JSON.stringify(base.trigger) ||
      JSON.stringify(form.steps) !== JSON.stringify(base.steps),
    [form, base],
  );

  const cronOk = form.trigger.type !== 'schedule' || parseCron(form.trigger.cron) !== null;
  const set = (p: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...p }));
    setSaved(false);
  };
  const setStep = (i: number, s: WorkflowStep) =>
    set({ steps: form.steps.map((x, j) => (j === i ? s : x)) });
  const move = (i: number, dir: -1 | 1) => {
    const steps = [...form.steps];
    const [s] = steps.splice(i, 1);
    steps.splice(i + dir, 0, s!);
    set({ steps });
  };

  async function save() {
    setError(null);
    try {
      const patch: WorkflowPatch = {
        name: form.name,
        description: form.description,
        trigger: form.trigger,
        steps: form.steps,
      };
      await workflows.update(workflow.id, patch);
      setSaved(true);
    } catch (e) {
      setError(errText(e));
    }
  }

  const presetValue =
    form.trigger.type === 'schedule' && !custom
      ? form.trigger.cron
      : form.trigger.type === 'schedule'
        ? 'custom'
        : 'manual';

  return (
    <form
      className="mx-auto w-full max-w-3xl space-y-6 px-8 py-6 max-md:px-4 max-md:py-4"
      data-testid="wf-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && cronOk) void save();
      }}
    >
      <section className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
        <Field label="Nom">
          <Input
            value={form.name}
            maxLength={80}
            data-testid="wf-name"
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>
        <Field label="Description">
          <Input
            value={form.description}
            maxLength={2000}
            onChange={(e) => set({ description: e.target.value })}
          />
        </Field>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Déclencheur</h3>
        <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
          <Field label="Quand">
            <Select
              ariaLabel="Déclencheur"
              value={presetValue}
              options={[
                { value: 'manual', label: 'Manuellement (bouton Lancer)' },
                ...CRON_PRESETS.map((p) => ({ value: p.cron, label: p.label })),
                { value: 'custom', label: 'Personnalisé (cron)…' },
              ]}
              onChange={(v) => {
                if (v === 'manual') {
                  setCustom(false);
                  set({ trigger: { type: 'manual' } });
                } else if (v === 'custom') {
                  setCustom(true);
                  set({
                    trigger: {
                      type: 'schedule',
                      cron: form.trigger.type === 'schedule' ? form.trigger.cron : '0 8 * * *',
                    },
                  });
                } else {
                  setCustom(false);
                  set({ trigger: { type: 'schedule', cron: v } });
                }
              }}
            />
          </Field>
          {form.trigger.type === 'schedule' && custom && (
            <Field label="Expression cron" hint="min heure jour mois jour-semaine">
              <Input
                value={form.trigger.cron}
                className="font-mono"
                aria-invalid={!cronOk}
                data-testid="wf-cron"
                onChange={(e) => set({ trigger: { type: 'schedule', cron: e.target.value } })}
              />
            </Field>
          )}
        </div>
        {form.trigger.type === 'schedule' && (
          <p className="text-xs text-fg-2">
            {cronOk
              ? `Se déclenche ${describeCron(form.trigger.cron)} (heure locale), si le workflow est activé et Lumio ouvert.`
              : 'Expression cron invalide.'}
          </p>
        )}
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold">Étapes</h3>
        {form.steps.length === 0 && (
          <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-fg-2">
            Aucune étape. Ajoute-en une pour que le workflow fasse quelque chose.
          </p>
        )}
        <ol className="space-y-3">
          {form.steps.map((s, i) => (
            <StepEditor
              key={s.id}
              step={s}
              index={i}
              count={form.steps.length}
              onChange={(x) => setStep(i, x)}
              onMove={(d) => move(i, d)}
              onRemove={() => set({ steps: form.steps.filter((_, j) => j !== i) })}
            />
          ))}
        </ol>
        {form.steps.length < WORKFLOW_MAX_STEPS && (
          <div className="flex flex-wrap gap-2" data-testid="wf-add-step">
            {STEP_TYPES.map((t) => (
              <Button
                key={t.value}
                type="button"
                size="sm"
                variant="ghost"
                title={t.hint}
                onClick={() =>
                  set({
                    steps: [...form.steps, newStep(t.value, new Set(form.steps.map((s) => s.id)))],
                  })
                }
              >
                <IconPlus />
                {t.label}
              </Button>
            ))}
          </div>
        )}
        <p className="text-xs text-fg-2">
          Dans les textes : <code>{'{{last}}'}</code> sortie de l’étape précédente,{' '}
          <code>{'{{steps.step1.output}}'}</code> une étape précise,{' '}
          <code>{'{{trigger.text}}'}</code> consigne du lancement manuel, <code>{'{{now}}'}</code>{' '}
          date et heure.
        </p>
      </section>

      <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-line bg-bg py-3">
        {error && <p className="mr-auto text-sm text-danger">{error}</p>}
        {saved && !dirty && <span className="text-xs text-fg-2">Enregistré</span>}
        <Button
          type="button"
          variant="ghost"
          disabled={!dirty}
          onClick={() => {
            set({
              name: base.name,
              description: base.description,
              trigger: base.trigger,
              steps: base.steps,
            });
            setError(null);
          }}
        >
          Annuler
        </Button>
        <Button type="submit" disabled={!dirty || !cronOk} data-testid="wf-save">
          Enregistrer
        </Button>
      </div>
    </form>
  );
}

// ---------- historique ----------

function RunCard({ run, workflow }: { run: WorkflowRun; workflow: WorkflowInfo }) {
  const now = useChat((s) => s.now);
  const [open, setOpen] = useState(run.status === 'running' || run.status === 'error');
  const st = STATUS[run.status]!;
  const label = (id: string) => workflow.steps.find((s) => s.id === id)?.label || id;
  return (
    <li className="rounded-xl border border-line bg-panel-2">
      <button
        type="button"
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <span className={`size-2 shrink-0 rounded-full ${st.dot}`} />
        <span className="text-sm font-medium">{st.label}</span>
        <span className="text-xs text-fg-2">
          {formatWhen(run.startedAt, now)} ·{' '}
          {run.trigger === 'schedule'
            ? 'planifié'
            : run.trigger === 'ai'
              ? 'lancé par l’IA'
              : 'manuel'}
          {run.status === 'running' && run.currentStepId
            ? ` · étape ${label(run.currentStepId)}`
            : ''}
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-line px-4 py-3">
          {run.error && <p className="text-sm text-danger">{run.error}</p>}
          {run.results.map((r) => (
            <details
              key={r.stepId}
              open={r.status === 'error'}
              className="rounded-lg bg-panel-3 px-3 py-2"
            >
              <summary className="cursor-pointer text-sm">
                <span className="font-medium">{label(r.stepId)}</span>{' '}
                <span className="text-xs text-fg-2">
                  {r.status === 'success' ? '✓' : r.status === 'stopped' ? '■ arrêt' : '✗ erreur'} ·{' '}
                  {(r.durationMs / 1000).toFixed(1)} s
                </span>
              </summary>
              <pre className="mt-2 max-h-64 overflow-auto text-xs break-words whitespace-pre-wrap text-fg-2">
                {r.error ?? (r.output || '(vide)')}
              </pre>
            </details>
          ))}
        </div>
      )}
    </li>
  );
}

function History({ workflow }: { workflow: WorkflowInfo }) {
  const runs = useWorkflows((s) => s.runs[workflow.id]);
  return (
    <div className="mx-auto w-full max-w-3xl px-8 py-6 max-md:px-4" data-testid="wf-history">
      {!runs?.length ? (
        <p className="text-sm text-fg-2">Aucune exécution pour le moment.</p>
      ) : (
        <ul className="space-y-2">
          {runs.map((r) => (
            <RunCard key={r.id} run={r} workflow={workflow} />
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- page d'un workflow ----------

function WorkflowPage({ workflow }: { workflow: WorkflowInfo }) {
  const { workflows } = useRuntime();
  const runs = useWorkflows((s) => s.runs[workflow.id]);
  const running = runs?.[0]?.status === 'running' || workflow.lastStatus === 'running';
  const [tab, setTab] = useState<'steps' | 'history'>('steps');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const status = STATUS[running ? 'running' : (workflow.lastStatus ?? 'idle')]!;
  const needsReview = workflow.origin === 'ai' && !workflow.enabled;

  async function run() {
    setError(null);
    try {
      await workflows.run(workflow.id, text);
      setText('');
      setTab('history');
    } catch (e) {
      setError(errText(e));
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-start gap-3 border-b border-line px-6 py-4">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
          <IconFlow />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold" data-testid="wf-title">
            {workflow.name}
          </h1>
          <p className="flex items-center gap-2 truncate text-xs text-fg-2">
            <span className={`size-2 shrink-0 rounded-full ${status.dot}`} />
            {status.label}
            <span className="truncate">· {triggerLabel(workflow.trigger)}</span>
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="accent-[var(--color-accent)]"
            checked={workflow.enabled}
            data-testid="wf-enabled"
            onChange={(e) =>
              void workflows
                .update(workflow.id, { enabled: e.target.checked })
                .catch((x) => setError(errText(x)))
            }
          />
          Activé
        </label>
        <Button
          variant="ghost"
          onClick={() => setRemoving(true)}
          aria-label="Supprimer le workflow"
        >
          <IconTrash />
        </Button>
      </header>
      {needsReview && (
        <p
          className="border-b border-warn/40 bg-warn/10 px-6 py-2 text-sm text-fg"
          data-testid="wf-review"
        >
          Ce workflow a été créé ou modifié par une IA et reste désactivé. Relis les étapes, puis
          active-le : il s’exécutera ensuite sans demander de validation.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-6 py-2">
        <Tabs
          label="Sections du workflow"
          value={tab}
          onChange={(v) => setTab(v as 'steps' | 'history')}
          items={[
            { id: 'steps', label: 'Étapes' },
            { id: 'history', label: 'Historique' },
          ]}
        />
        <div className="ml-auto flex items-center gap-2">
          <Input
            className="w-56 max-md:hidden"
            value={text}
            placeholder="Consigne (facultatif)"
            aria-label="Consigne pour {{trigger.text}}"
            onChange={(e) => setText(e.target.value)}
          />
          <Button
            onClick={() => void run()}
            disabled={running || workflow.steps.length === 0}
            data-testid="wf-run"
          >
            {running ? 'En cours…' : 'Lancer'}
          </Button>
        </div>
      </div>
      {error && <p className="px-6 pt-2 text-sm text-danger">{error}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'steps' ? (
          <WorkflowEditor key={workflow.updatedAt} workflow={workflow} />
        ) : (
          <History workflow={workflow} />
        )}
      </div>
      {removing && (
        <ConfirmDialog
          title={`Supprimer « ${workflow.name} » ?`}
          text="Le workflow et son historique seront supprimés."
          confirmLabel="Supprimer"
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false);
            void workflows.remove(workflow.id).catch((x) => setError(errText(x)));
          }}
        />
      )}
    </div>
  );
}

// ---------- création et liste ----------

function CreateWorkflow({ onClose }: { onClose: () => void }) {
  const { workflows } = useRuntime();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const offline = useChat((st) => st.link !== 'open');

  async function create(draft: WorkflowDraftInput) {
    setBusy(true);
    setError(null);
    try {
      const names = new Set(
        Object.values(workflows.store.getState().workflows).map((w) => w.name.toLowerCase()),
      );
      let name = draft.name;
      for (let n = 2; names.has(name.toLowerCase()); n++) name = `${draft.name} ${n}`;
      const w = await workflows.create({ ...draft, name });
      onClose();
      openMobileDetail('workflows');
      await workflows.open(w.id);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Nouveau workflow" onClose={onClose}>
      <p className="mb-3 text-sm text-fg-2">
        Un workflow enchaîne des étapes (avec ou sans IA) après un déclencheur. Tu peux aussi
        demander à l’IA, dans une conversation Chat ou Code, d’en créer un pour toi.
      </p>
      <div className="space-y-2">
        {TEMPLATES.map((t) => (
          <button
            key={t.title}
            type="button"
            disabled={busy || offline}
            data-testid={`wf-template-${t.title}`}
            onClick={() => void create(t.draft)}
            className="block w-full rounded-lg border border-line px-3 py-2 text-left hover:border-line-strong hover:bg-panel-3"
          >
            <span className="block text-sm font-medium text-fg">{t.title}</span>
            <span className="block text-xs text-fg-2">{t.hint}</span>
          </button>
        ))}
      </div>
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      <div className="mt-4 flex justify-end">
        <Button type="button" variant="ghost" onClick={onClose}>
          Annuler
        </Button>
      </div>
    </Modal>
  );
}

function WorkflowItem({ workflow, active }: { workflow: WorkflowInfo; active: boolean }) {
  const { workflows } = useRuntime();
  const st = STATUS[workflow.lastStatus ?? 'idle']!;
  return (
    <li>
      <button
        type="button"
        aria-current={active ? 'true' : undefined}
        data-testid={`wf-item-${workflow.name}`}
        onClick={() => {
          openMobileDetail('workflows');
          void workflows.open(workflow.id);
        }}
        className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2 text-left ${active ? 'bg-panel-3' : 'hover:bg-panel-2'}`}
      >
        <span className={`mt-1.5 size-2 shrink-0 rounded-full ${st.dot}`} title={st.label} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-fg">{workflow.name}</span>
          <span className="block truncate text-xs text-fg-2">
            {workflow.enabled ? '' : workflow.origin === 'ai' ? '⚠ à valider · ' : 'désactivé · '}
            {triggerLabel(workflow.trigger)}
          </span>
        </span>
      </button>
    </li>
  );
}

export function WorkflowsView() {
  const all = useWorkflows((s) => s.workflows);
  const openId = useWorkflows((s) => s.openId);
  const loaded = useWorkflows((s) => s.loaded);
  const { workflows } = useRuntime();
  const [creating, setCreating] = useState(false);
  const list = useMemo(
    () => Object.values(all).sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    [all],
  );
  const open = openId ? all[openId] : undefined;
  useOpenDetailOn('workflows', openId);
  const cls = paneClasses(useMobilePane('workflows'));

  useEffect(() => {
    if (openId) void workflows.open(openId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <nav
        className={`flex w-64 shrink-0 flex-col border-r border-line bg-panel ${cls.list}`}
        aria-label="Liste des workflows"
      >
        <div className="flex items-center justify-between px-3 pt-3 pb-2">
          <h2 className="text-sm font-semibold">Workflows</h2>
          <Button size="sm" onClick={() => setCreating(true)} data-testid="wf-new">
            <IconPlus />
            Nouveau
          </Button>
        </div>
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3" data-testid="wf-list">
          {list.map((w) => (
            <WorkflowItem key={w.id} workflow={w} active={w.id === openId} />
          ))}
        </ul>
      </nav>
      <main className={`flex min-w-0 flex-1 flex-col bg-bg ${cls.detail}`} aria-label="Workflow">
        {open ? (
          <WorkflowPage key={open.id} workflow={open} />
        ) : (
          <div className="m-auto max-w-md px-6 text-center">
            <div className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-accent/15 text-accent">
              <IconFlow />
            </div>
            <h1 className="text-lg font-semibold">
              {loaded && list.length === 0 ? 'Crée ton premier workflow' : 'Choisis un workflow'}
            </h1>
            <p className="mt-2 text-sm text-fg-2">
              Un déclencheur (bouton ou horaire) lance des étapes l’une après l’autre : appel d’une
              IA ou d’un agent, requête HTTP, condition, texte. Demande-le aussi à l’IA depuis le
              Chat ou le Code.
            </p>
            <Button className="mt-5" onClick={() => setCreating(true)}>
              <IconPlus />
              Nouveau workflow
            </Button>
          </div>
        )}
      </main>
      {creating && <CreateWorkflow onClose={() => setCreating(false)} />}
    </>
  );
}
