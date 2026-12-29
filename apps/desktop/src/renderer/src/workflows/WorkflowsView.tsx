import { Button, Input, Select, Tabs } from '@lumio/ui';
import {
  CRON_PRESETS,
  FORBIDDEN_HEADERS,
  WORKFLOW_MAX_DEPTH,
  WORKFLOW_MAX_STEPS,
  WORKFLOW_MAX_TOTAL_STEPS,
  flattenSteps,
  parseCron,
  type WorkflowDraftInput,
  type WorkflowInfo,
  type WorkflowPatch,
  type WorkflowRun,
  type WorkflowStepParsed,
  type WorkflowStepResult,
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

type Step = WorkflowStepParsed & { id: string };
type StepType = Step['type'];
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
  { value: 'branch', label: 'Si / sinon', hint: 'Exécute des étapes selon une condition' },
  { value: 'parallel', label: 'Parallèle', hint: 'Exécute plusieurs étapes en même temps' },
  {
    value: 'approval',
    label: 'Validation humaine',
    hint: 'Met le workflow en pause jusqu’à ce que tu approuves ou rejettes',
  },
];
const TYPE_LABEL = Object.fromEntries(STEP_TYPES.map((t) => [t.value, t.label])) as Record<
  StepType,
  string
>;

const OPERATORS = [
  { value: 'contains', label: 'contient' },
  { value: 'not_contains', label: 'ne contient pas' },
  { value: 'equals', label: 'est égal à' },
  { value: 'not_equals', label: 'est différent de' },
  { value: 'matches', label: 'correspond à (regex)' },
  { value: 'not_empty', label: 'n’est pas vide' },
  { value: 'empty', label: 'est vide' },
  { value: 'gt', label: '> (nombre)' },
  { value: 'gte', label: '≥ (nombre)' },
  { value: 'lt', label: '< (nombre)' },
  { value: 'lte', label: '≤ (nombre)' },
];

const allIdsOf = (steps: readonly Step[]): Set<string> =>
  new Set(flattenSteps(steps).map((f) => f.step.id ?? ''));

function newStep(type: StepType, taken: Set<string>): Step {
  let n = 1;
  while (taken.has(`step${n}`)) n++;
  const id = `step${n}`;
  taken.add(id);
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
    case 'branch':
      return {
        type,
        id,
        value: '{{last}}',
        operator: 'not_empty',
        operand: '',
        then: [],
        else: [],
      };
    case 'parallel':
      return { type, id, failFast: false, steps: [] };
    case 'approval':
      return {
        type,
        id,
        prompt: 'Confirmer ?',
        content: '{{last}}',
        editable: true,
        timeoutMinutes: 1440,
      };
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
    title: 'Webhook entrant',
    hint: 'Un service externe appelle une URL ; une IA résume le contenu reçu',
    draft: {
      name: 'Webhook entrant',
      trigger: { type: 'webhook', responseMode: 'async' },
      steps: [
        {
          type: 'ai',
          id: 'analyse',
          prompt: 'Résume cet événement reçu :\n{{trigger.body}}',
          outputSchema: {
            type: 'object',
            properties: { summary: { type: 'string' }, urgent: { type: 'boolean' } },
            required: ['summary', 'urgent'],
          },
        },
        {
          type: 'branch',
          id: 'tri',
          value: '{{steps.analyse.json.urgent}}',
          operator: 'equals',
          operand: 'true',
          then: [
            {
              type: 'transform',
              id: 'alerte',
              template: 'URGENT : {{steps.analyse.json.summary}}',
            },
          ],
          else: [{ type: 'transform', id: 'note', template: '{{steps.analyse.json.summary}}' }],
        },
      ],
    },
  },
  {
    title: 'Validation avant envoi',
    hint: 'Une IA rédige, tu relis et approuves (ou édites) avant la suite',
    draft: {
      name: 'Validation avant envoi',
      steps: [
        { type: 'ai', id: 'brouillon', prompt: 'Rédige un court message sur : {{trigger.text}}' },
        {
          type: 'approval',
          id: 'relecture',
          prompt: 'Valider ce message ?',
          content: '{{last}}',
          editable: true,
        },
        { type: 'transform', id: 'final', template: '{{steps.relecture.output}}' },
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
  waiting_approval: { dot: 'bg-warn animate-pulse', label: 'en attente de validation' },
  cancelled: { dot: 'bg-fg-2/40', label: 'annulé (rejeté)' },
  timed_out: { dot: 'bg-warn', label: 'validation expirée' },
  idle: { dot: 'bg-fg-2/40', label: 'jamais lancé' },
};

const triggerLabel = (t: WorkflowTrigger) =>
  t.type === 'schedule' ? describeCron(t.cron) : t.type === 'webhook' ? 'webhook' : 'manuel';

/** Texte lisible d'un objet JSON (échappé par React : jamais interprété comme du HTML). */
const prettyJson = (v: unknown): string => {
  const t = JSON.stringify(v, null, 2) ?? '';
  return t.length > 20_000 ? `${t.slice(0, 20_000)}\n…[tronqué]` : t;
};

const stepLabel = (steps: readonly WorkflowStepParsed[], id: string): string =>
  flattenSteps(steps).find((f) => f.step.id === id)?.step.label || id;

// ---------- éditeur d'une étape ----------

/** Schéma JSON saisi en texte : l'objet n'est transmis que s'il est valide. */
function SchemaField({
  value,
  onChange,
}: {
  value: Record<string, unknown> | undefined;
  onChange: (v: Record<string, unknown> | undefined) => void;
}) {
  const [text, setText] = useState(() => (value ? JSON.stringify(value, null, 2) : ''));
  const [bad, setBad] = useState<string | null>(null);
  return (
    <Field
      label="Sortie structurée (JSON Schema, facultatif)"
      hint="l’IA répond en JSON conforme ; lisible via {{steps.id.json.champ}}"
    >
      <textarea
        rows={4}
        className={`${textareaCls} font-mono text-xs`}
        value={text}
        aria-invalid={!!bad}
        placeholder={
          '{"type":"object","properties":{"summary":{"type":"string"}},"required":["summary"]}'
        }
        data-testid="wf-output-schema"
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          if (!t.trim()) {
            setBad(null);
            onChange(undefined);
            return;
          }
          try {
            const v = JSON.parse(t) as unknown;
            if (!v || typeof v !== 'object' || Array.isArray(v))
              throw new Error('un objet est attendu');
            setBad(null);
            onChange(v as Record<string, unknown>);
          } catch (x) {
            setBad(errText(x));
          }
        }}
      />
      {bad && <span className="mt-1 block text-xs text-danger">JSON invalide : {bad}</span>}
    </Field>
  );
}

function ConditionFields({
  step,
  patch,
}: {
  step: Extract<Step, { type: 'condition' | 'branch' }>;
  patch: (p: Partial<Step>) => void;
}) {
  return (
    <>
      <Field label="Texte testé">
        <Input value={step.value} onChange={(e) => patch({ value: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <Field label="Condition">
          <Select
            ariaLabel="Condition"
            value={step.operator}
            options={OPERATORS}
            onChange={(v) => patch({ operator: v as typeof step.operator })}
          />
        </Field>
        {step.operator !== 'empty' && step.operator !== 'not_empty' && (
          <Field label="Valeur">
            <Input value={step.operand} onChange={(e) => patch({ operand: e.target.value })} />
          </Field>
        )}
      </div>
    </>
  );
}

/** Liste d'étapes éditable ; récursive pour `branch` et `parallel` (profondeur et total bornés comme côté cœur). */
function StepList({
  steps,
  onChange,
  depth,
  allIds,
  total,
  inParallel,
  testid,
}: {
  steps: Step[];
  onChange: (steps: Step[]) => void;
  /** Nombre de conteneurs (`branch`/`parallel`) au-dessus de cette liste. */
  depth: number;
  allIds: Set<string>;
  total: number;
  inParallel: boolean;
  testid?: string;
}) {
  const move = (i: number, dir: -1 | 1) => {
    const next = [...steps];
    const [s] = next.splice(i, 1);
    next.splice(i + dir, 0, s!);
    onChange(next);
  };
  const full =
    total >= WORKFLOW_MAX_TOTAL_STEPS || (depth === 0 && steps.length >= WORKFLOW_MAX_STEPS);
  const types = STEP_TYPES.filter(
    (t) =>
      !(t.value === 'approval' && inParallel) &&
      !((t.value === 'branch' || t.value === 'parallel') && depth + 1 > WORKFLOW_MAX_DEPTH),
  );
  return (
    <div className="space-y-3">
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <StepEditor
            key={s.id}
            step={s}
            index={i}
            count={steps.length}
            depth={depth}
            allIds={allIds}
            total={total}
            inParallel={inParallel}
            onChange={(x) => onChange(steps.map((y, j) => (j === i ? x : y)))}
            onMove={(d) => move(i, d)}
            onRemove={() => onChange(steps.filter((_, j) => j !== i))}
          />
        ))}
      </ol>
      {!full && (
        <div className="flex flex-wrap gap-2" data-testid={testid}>
          {types.map((t) => (
            <Button
              key={t.value}
              type="button"
              size="sm"
              variant="ghost"
              title={t.hint}
              onClick={() => onChange([...steps, newStep(t.value, allIds)])}
            >
              <IconPlus />
              {t.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

function StepEditor({
  step,
  index,
  count,
  depth,
  allIds,
  total,
  inParallel,
  onChange,
  onMove,
  onRemove,
}: {
  step: Step;
  index: number;
  count: number;
  depth: number;
  allIds: Set<string>;
  total: number;
  inParallel: boolean;
  onChange: (s: Step) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const agentNames = useAgentNames();
  const patch = (p: Partial<Step>) => onChange({ ...step, ...p } as Step);
  const sub = (list: unknown) => list as Step[];
  const setSchema = (v: Record<string, unknown> | undefined) => {
    const next: Step & { outputSchema?: unknown } = { ...step };
    if (v) next.outputSchema = v;
    else delete next.outputSchema;
    onChange(next);
  };
  return (
    <li
      className="rounded-xl border border-line bg-panel-2 p-4"
      data-testid={depth === 0 ? `wf-step-${index}` : `wf-substep-${step.id}`}
    >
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
              hint="variables : {{last}}, {{trigger.text}}, {{steps.id.output}}, {{steps.id.json.champ}}"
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
            <SchemaField value={step.outputSchema} onChange={setSchema} />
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
            <SchemaField value={step.outputSchema} onChange={setSchema} />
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
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-[var(--color-accent)]"
                checked={!!step.parseJson}
                onChange={(e) => patch({ parseJson: e.target.checked })}
              />
              Analyser la réponse comme du JSON
              <span className="text-xs text-fg-2">{`({{steps.${step.id}.json.champ}})`}</span>
            </label>
          </>
        )}
        {step.type === 'condition' && (
          <>
            <ConditionFields step={step} patch={patch} />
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
        {step.type === 'branch' && (
          <>
            <ConditionFields step={step} patch={patch} />
            <div className="space-y-2 rounded-lg border border-line p-3">
              <h4 className="text-xs font-semibold text-ok">Alors (condition vraie)</h4>
              <StepList
                steps={sub(step.then)}
                onChange={(then) => patch({ then } as Partial<Step>)}
                depth={depth + 1}
                allIds={allIds}
                total={total}
                inParallel={inParallel}
                testid={`wf-add-then-${step.id}`}
              />
            </div>
            <div className="space-y-2 rounded-lg border border-line p-3">
              <h4 className="text-xs font-semibold text-warn">Sinon (facultatif)</h4>
              <StepList
                steps={sub(step.else ?? [])}
                onChange={(els) => patch({ else: els } as Partial<Step>)}
                depth={depth + 1}
                allIds={allIds}
                total={total}
                inParallel={inParallel}
                testid={`wf-add-else-${step.id}`}
              />
            </div>
            <p className="text-xs text-fg-2">
              {'{{last}}'} après ce bloc = sortie de la dernière étape de la branche exécutée.
            </p>
          </>
        )}
        {step.type === 'parallel' && (
          <>
            <div className="space-y-2 rounded-lg border border-line p-3">
              <StepList
                steps={sub(step.steps)}
                onChange={(steps) => patch({ steps } as Partial<Step>)}
                depth={depth + 1}
                allIds={allIds}
                total={total}
                inParallel
                testid={`wf-add-par-${step.id}`}
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-[var(--color-accent)]"
                checked={step.failFast}
                onChange={(e) => patch({ failFast: e.target.checked } as Partial<Step>)}
              />
              Arrêter dès la première erreur
            </label>
            <p className="text-xs text-fg-2">
              Chaque sous-étape reste lisible via {'{{steps.<id>.output}}'} ; la sortie du bloc est
              un objet JSON {'{id: sortie}'}.
            </p>
          </>
        )}
        {step.type === 'approval' && (
          <>
            <Field label="Question posée">
              <Input value={step.prompt} onChange={(e) => patch({ prompt: e.target.value })} />
            </Field>
            <Field label="Contenu à valider" hint="devient la sortie de l’étape une fois approuvé">
              <textarea
                rows={3}
                className={textareaCls}
                value={step.content}
                onChange={(e) => patch({ content: e.target.value })}
              />
            </Field>
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="accent-[var(--color-accent)]"
                  checked={step.editable}
                  onChange={(e) => patch({ editable: e.target.checked })}
                />
                Contenu modifiable avant d’approuver
              </label>
              <label className="flex items-center gap-2 text-sm">
                Expire après
                <Input
                  type="number"
                  min={1}
                  max={43200}
                  className="w-24"
                  value={step.timeoutMinutes}
                  onChange={(e) =>
                    patch({
                      timeoutMinutes: Math.min(43_200, Math.max(1, Number(e.target.value) || 1)),
                    })
                  }
                />
                min
              </label>
            </div>
            <p className="text-xs text-fg-2">
              Le workflow s’arrête ici jusqu’à ta décision ; rejet ou expiration : la suite n’est
              pas exécutée.
            </p>
          </>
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

// ---------- webhook ----------

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          })
          .catch(() => undefined);
      }}
    >
      {done ? 'Copié' : 'Copier'}
    </Button>
  );
}

function WebhookPanel({
  workflow,
  responseMode,
  onMode,
  changed,
}: {
  workflow: WorkflowInfo;
  responseMode: 'async' | 'sync';
  onMode: (m: 'async' | 'sync') => void;
  /** Le déclencheur vient d'être choisi et n'est pas encore enregistré. */
  changed: boolean;
}) {
  const { workflows } = useRuntime();
  const secret = useWorkflows((s) => s.webhookSecrets[workflow.id]);
  const [rotating, setRotating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = workflow.webhook ? `${workflows.webhookBase}${workflow.webhook.path}` : null;
  return (
    <div
      className="space-y-3 rounded-xl border border-line bg-panel-2 p-4"
      data-testid="wf-webhook"
    >
      <Field label="Réponse">
        <Select
          ariaLabel="Mode de réponse du webhook"
          value={responseMode}
          options={[
            { value: 'async', label: 'Asynchrone : répond 202 avec l’identifiant d’exécution' },
            { value: 'sync', label: 'Synchrone : attend la sortie finale (30 s max)' },
          ]}
          onChange={(v) => onMode(v as 'async' | 'sync')}
        />
      </Field>
      {changed || !url ? (
        <p className="text-xs text-fg-2">
          Enregistre le workflow : l’URL et le secret du webhook seront alors générés.
        </p>
      ) : (
        <>
          <Field label="URL (méthode POST)">
            <div className="flex items-center gap-2">
              <code
                className="min-w-0 flex-1 truncate rounded bg-panel-3 px-2 py-1.5 text-xs"
                data-testid="wf-webhook-url"
              >
                {url}
              </code>
              <CopyButton text={url} label="Copier l’URL du webhook" />
            </div>
          </Field>
          {secret ? (
            <div className="rounded-lg border border-warn/40 bg-warn/10 p-3">
              <p className="mb-2 text-xs text-fg">
                Secret du webhook — copie-le maintenant : il ne sera plus affiché (Lumio n’en garde
                que l’empreinte).
              </p>
              <div className="flex items-center gap-2">
                <code
                  className="min-w-0 flex-1 truncate rounded bg-panel-3 px-2 py-1.5 text-xs"
                  data-testid="wf-webhook-secret"
                >
                  {secret}
                </code>
                <CopyButton text={secret} label="Copier le secret du webhook" />
              </div>
            </div>
          ) : (
            <p className="text-xs text-fg-2">
              Le secret n’est affiché qu’à la création ou à la régénération.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setRotating(true)}
              data-testid="wf-webhook-rotate"
            >
              Régénérer le secret
            </Button>
            {error && <span className="text-xs text-danger">{error}</span>}
          </div>
          <p className="text-xs text-fg-2">
            Envoie le secret dans l’en-tête <code>X-Lumio-Secret</code> ou{' '}
            <code>Authorization: Bearer …</code>. Le workflow doit être activé. L’adresse est celle
            du cœur Lumio : expose-la via ton reverse proxy HTTPS pour un service externe.
          </p>
        </>
      )}
      {rotating && (
        <ConfirmDialog
          title="Régénérer le secret ?"
          text="L’ancien secret cessera immédiatement de fonctionner : mets à jour les services qui appellent ce webhook."
          confirmLabel="Régénérer"
          onCancel={() => setRotating(false)}
          onConfirm={() => {
            setRotating(false);
            setError(null);
            void workflows.rotateWebhook(workflow.id).catch((x) => setError(errText(x)));
          }}
        />
      )}
    </div>
  );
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
  const allIds = allIdsOf(form.steps);
  const total = allIds.size;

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
        : form.trigger.type === 'webhook'
          ? 'webhook'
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
                { value: 'webhook', label: 'Webhook (appel HTTP entrant)' },
                ...CRON_PRESETS.map((p) => ({ value: p.cron, label: p.label })),
                { value: 'custom', label: 'Personnalisé (cron)…' },
              ]}
              onChange={(v) => {
                if (v === 'manual') {
                  setCustom(false);
                  set({ trigger: { type: 'manual' } });
                } else if (v === 'webhook') {
                  setCustom(false);
                  set({ trigger: { type: 'webhook', responseMode: 'async' } });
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
        {form.trigger.type === 'webhook' && (
          <WebhookPanel
            workflow={workflow}
            responseMode={form.trigger.responseMode}
            onMode={(responseMode) => set({ trigger: { type: 'webhook', responseMode } })}
            changed={base.trigger.type !== 'webhook'}
          />
        )}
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
        <StepList
          steps={form.steps}
          onChange={(steps) => set({ steps })}
          depth={0}
          allIds={allIds}
          total={total}
          inParallel={false}
          testid="wf-add-step"
        />
        {total >= WORKFLOW_MAX_TOTAL_STEPS && (
          <p className="text-xs text-warn">
            Limite atteinte : {WORKFLOW_MAX_TOTAL_STEPS} étapes au total (sous-étapes comprises).
          </p>
        )}
        <p className="text-xs text-fg-2">
          Dans les textes : <code>{'{{last}}'}</code> sortie de l’étape précédente,{' '}
          <code>{'{{steps.step1.output}}'}</code> une étape précise,{' '}
          <code>{'{{trigger.text}}'}</code> consigne du lancement manuel, <code>{'{{now}}'}</code>{' '}
          date et heure. JSON : <code>{'{{steps.step1.json.a.0.b}}'}</code>,{' '}
          <code>{'{{last.json.champ}}'}</code> ; webhook : <code>{'{{trigger.body}}'}</code>,{' '}
          <code>{'{{trigger.json.champ}}'}</code>, <code>{'{{trigger.query.clé}}'}</code>.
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

// ---------- validation humaine ----------

/** Bandeau d'une exécution en attente : Approuver / Éditer & approuver / Rejeter. */
function ApprovalBanner({ run, workflow }: { run: WorkflowRun; workflow: WorkflowInfo }) {
  const { workflows } = useRuntime();
  const now = useChat((s) => s.now);
  const w = run.waiting!;
  const [mode, setMode] = useState<'view' | 'edit' | 'reject'>('view');
  const [content, setContent] = useState(w.content);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minutes = Math.max(0, Math.round((w.expiresAt - now) / 60_000));

  async function resolve(
    decision: { action: 'approve'; content?: string } | { action: 'reject'; reason?: string },
  ) {
    setBusy(true);
    setError(null);
    try {
      await workflows.resolveApproval(run.id, decision);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="border-b border-warn/40 bg-warn/10 px-6 py-3"
      aria-label="Validation humaine en attente"
      data-testid="wf-approval"
    >
      <p className="text-sm font-medium text-fg">
        ⏸ {w.prompt}{' '}
        <span className="text-xs font-normal text-fg-2">
          · étape « {stepLabel(workflow.steps, w.stepId)} » · expire dans{' '}
          {minutes >= 90 ? `${Math.round(minutes / 60)} h` : `${minutes} min`}
        </span>
      </p>
      {mode === 'edit' ? (
        <textarea
          rows={5}
          className={`${textareaCls} mt-2 font-mono text-xs`}
          value={content}
          aria-label="Contenu à valider"
          data-testid="wf-approval-content"
          onChange={(e) => setContent(e.target.value)}
        />
      ) : (
        <pre
          className="mt-2 max-h-48 overflow-auto rounded-lg bg-panel-3 px-3 py-2 text-xs break-words whitespace-pre-wrap"
          data-testid="wf-approval-preview"
        >
          {w.content || '(vide)'}
        </pre>
      )}
      {mode === 'reject' && (
        <Input
          className="mt-2"
          value={reason}
          maxLength={2000}
          placeholder="Motif du rejet (facultatif)"
          aria-label="Motif du rejet"
          onChange={(e) => setReason(e.target.value)}
        />
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {mode === 'reject' ? (
          <>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void resolve({ action: 'reject', reason })}
              data-testid="wf-approval-confirm-reject"
            >
              Confirmer le rejet
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setMode('view')}>
              Annuler
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void resolve(
                  mode === 'edit' ? { action: 'approve', content } : { action: 'approve' },
                )
              }
              data-testid="wf-approve"
            >
              {mode === 'edit' ? 'Approuver la version éditée' : 'Approuver'}
            </Button>
            {w.editable && mode === 'view' && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => setMode('edit')}
                data-testid="wf-approval-edit"
              >
                Éditer &amp; approuver
              </Button>
            )}
            {mode === 'edit' && (
              <Button size="sm" variant="ghost" onClick={() => setMode('view')}>
                Annuler l’édition
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setMode('reject')}
              data-testid="wf-reject"
            >
              Rejeter
            </Button>
          </>
        )}
        {error && <span className="text-xs text-danger">{error}</span>}
      </div>
    </section>
  );
}

// ---------- historique ----------

const RESULT_MARK: Record<string, string> = {
  success: '✓',
  stopped: '■ arrêt',
  error: '✗ erreur',
  running: '… en cours',
  waiting: '⏸ en attente',
};

/** Résultats d'un niveau de l'arbre ; les sous-étapes d'un `branch`/`parallel` sont imbriquées sous leur conteneur. */
function ResultRows({
  results,
  parent,
  steps,
}: {
  results: WorkflowStepResult[];
  parent: string | null;
  steps: readonly WorkflowStepParsed[];
}) {
  const kind = (id: string) => flattenSteps(steps).find((f) => f.step.id === id)?.step.type;
  return (
    <>
      {results
        .filter((r) => (r.parentId ?? null) === parent)
        .map((r) => {
          const children = results.some((c) => c.parentId === r.stepId);
          const type = kind(r.stepId);
          return (
            <details
              key={r.stepId}
              open={r.status === 'error' || r.status === 'waiting' || children}
              className="rounded-lg bg-panel-3 px-3 py-2"
              data-testid={`wf-result-${r.stepId}`}
            >
              <summary className="cursor-pointer text-sm">
                <span className="font-medium">{stepLabel(steps, r.stepId)}</span>{' '}
                <span className="text-xs text-fg-2">
                  {RESULT_MARK[r.status] ?? r.status} · {(r.durationMs / 1000).toFixed(1)} s
                  {type === 'parallel' ? ' · en parallèle' : ''}
                  {r.branch ? ` · branche « ${r.branch === 'then' ? 'alors' : 'sinon'} »` : ''}
                </span>
              </summary>
              {children && (
                <div className="mt-2 space-y-2 border-l-2 border-line pl-3">
                  <ResultRows results={results} parent={r.stepId} steps={steps} />
                </div>
              )}
              {r.error ? (
                <pre className="mt-2 max-h-64 overflow-auto text-xs break-words whitespace-pre-wrap text-danger">
                  {r.error}
                </pre>
              ) : r.json !== undefined ? (
                <div className="mt-2">
                  <span className="text-[10px] font-semibold tracking-wide text-fg-2 uppercase">
                    JSON
                  </span>
                  <pre
                    className="max-h-64 overflow-auto text-xs break-words whitespace-pre-wrap text-fg-2"
                    data-testid={`wf-json-${r.stepId}`}
                  >
                    {prettyJson(r.json)}
                  </pre>
                </div>
              ) : (
                <pre className="mt-2 max-h-64 overflow-auto text-xs break-words whitespace-pre-wrap text-fg-2">
                  {r.output || '(vide)'}
                </pre>
              )}
            </details>
          );
        })}
    </>
  );
}

function RunCard({ run, workflow }: { run: WorkflowRun; workflow: WorkflowInfo }) {
  const now = useChat((s) => s.now);
  const [open, setOpen] = useState(
    run.status === 'running' || run.status === 'error' || run.status === 'waiting_approval',
  );
  const st = STATUS[run.status]!;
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
              : run.trigger === 'webhook'
                ? 'webhook'
                : 'manuel'}
          {run.status === 'running' && run.currentStepId
            ? ` · étape ${stepLabel(workflow.steps, run.currentStepId)}`
            : ''}
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-line px-4 py-3">
          {run.error && <p className="text-sm text-danger">{run.error}</p>}
          <ResultRows results={run.results} parent={null} steps={workflow.steps} />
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
  const waitingRuns = (runs ?? []).filter((r) => r.status === 'waiting_approval' && r.waiting);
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
            {
              id: 'history',
              label: workflow.pendingApprovals
                ? `Historique (${workflow.pendingApprovals} à valider)`
                : 'Historique',
            },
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
      {waitingRuns.map((r) => (
        <ApprovalBanner key={r.id} run={r} workflow={workflow} />
      ))}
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
        className={`flex w-full items-start gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-all max-md:min-h-12 ${active ? 'bg-accent/12 text-fg ring-1 ring-inset ring-accent/25' : 'hover:bg-panel-3/65'}`}
      >
        <span className={`mt-1.5 size-2 shrink-0 rounded-full ${st.dot}`} title={st.label} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-fg">{workflow.name}</span>
          <span className="block truncate text-xs text-fg-2">
            {workflow.enabled ? '' : workflow.origin === 'ai' ? '⚠ à valider · ' : 'désactivé · '}
            {triggerLabel(workflow.trigger)}
          </span>
        </span>
        {!!workflow.pendingApprovals && (
          <span
            className="mt-0.5 grid min-w-4 shrink-0 place-items-center rounded-full bg-warn px-1 text-[10px] leading-4 font-semibold text-bg"
            title={`${workflow.pendingApprovals} validation(s) en attente`}
            data-testid={`wf-pending-${workflow.name}`}
          >
            {workflow.pendingApprovals}
          </span>
        )}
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
        className={`studio-sidebar flex w-[276px] shrink-0 flex-col overflow-hidden max-md:border-r max-md:border-line/75 ${cls.list}`}
        aria-label="Liste des workflows"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line/70 px-3.5">
          <h2 className="font-display text-sm font-bold tracking-tight text-fg">Workflows</h2>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setCreating(true)}
            data-testid="wf-new"
            className="h-7 gap-1 px-2 text-xs max-md:min-h-10 max-md:px-3"
          >
            <IconPlus />
            Nouveau
          </Button>
        </div>
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2" data-testid="wf-list">
          {list.map((w) => (
            <WorkflowItem key={w.id} workflow={w} active={w.id === openId} />
          ))}
        </ul>
      </nav>
      <main
        className={`studio-pane flex min-w-0 flex-1 flex-col overflow-hidden ${cls.detail}`}
        aria-label="Workflow"
      >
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
              Un déclencheur (bouton, horaire ou webhook) lance des étapes : appel d’une IA ou d’un
              agent, requête HTTP, condition, si/sinon, parallèle, validation humaine, texte.
              Demande-le aussi à l’IA depuis le Chat ou le Code.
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
