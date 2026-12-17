import { Button, Input, Select } from '@lumio/ui';
import {
  DEFAULT_LUMY_RULES,
  LumyHandle,
  type Effort,
  type LumyAutonomy,
  type LumyOrbStyle,
  type LumyProfile,
  type LumyProfilePatch,
  type Provider,
} from '@lumio/protocol';
import { useMemo, useState, type ReactNode } from 'react';
import {
  availableProviders,
  modelSelectOptions,
  modelsForProvider,
  PROVIDER_INFO,
} from '../app/providers-ui';
import { Field, Toggle, textareaCls } from '../agents/AgentsView';
import { useChat, useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { IconPlus, IconTrash } from '../shell/icons';
import { useLumy } from './hooks';
import { LumyOrb } from './LumyOrb';
import { errText } from './lumy-shared';

const ORB_STYLES: Array<{ id: LumyOrbStyle; label: string; hint: string }> = [
  { id: 'orb', label: 'Orbe', hint: 'Sphère lumineuse' },
  { id: 'spark', label: 'Étincelle', hint: 'Étoile à 4 branches' },
  { id: 'prism', label: 'Prisme', hint: 'Diamant à facettes' },
  { id: 'halo', label: 'Halo', hint: 'Anneaux orbitaux' },
];

const AUTONOMY: Array<{ id: LumyAutonomy; label: string; text: string; badge?: string }> = [
  {
    id: 'supervised',
    label: 'Supervisé',
    text: 'Lumy te demande avant toute action sensible. Idéal pour apprivoiser son fonctionnement.',
  },
  {
    id: 'balanced',
    label: 'Équilibré',
    text: 'Autonome en lecture ; validation requise pour les actions externes ou destructrices.',
    badge: 'Recommandé',
  },
  {
    id: 'autonomous',
    label: 'Autonome',
    text: 'Lumy exécute en continu selon tes règles, sans te solliciter à chaque étape.',
  },
];

const EFFORTS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Effort par défaut' },
  { value: 'low', label: 'Faible' },
  { value: 'medium', label: 'Moyen' },
  { value: 'high', label: 'Élevé' },
  { value: 'xhigh', label: 'Très élevé' },
  { value: 'max', label: 'Maximum' },
];

const MEMORY: Array<{ value: LumyProfile['memoryMode']; label: string }> = [
  { value: 'none', label: 'Aucun (isolée)' },
  { value: 'read', label: 'Lecture seule (recall)' },
  { value: 'read_write', label: 'Lecture et écriture' },
];

function Card({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-xl border border-line bg-panel p-5">
      <div>
        <h2 className="text-sm font-semibold text-fg">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-fg-2">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function sameRules(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((r, i) => r === b[i]);
}

function SettingsForm({ profile }: { profile: LumyProfile }) {
  const { lumy } = useRuntime();
  const status = useLumy((s) => s.snapshot?.status ?? 'idle');
  const providers = useChat((s) => s.providers);
  const settings = useChat((s) => s.settings);
  const projects = useChat((s) => s.projects);
  const projectList = useMemo(
    () => Object.values(projects).sort((a, b) => a.createdAt - b.createdAt),
    [projects],
  );
  const [form, setForm] = useState<LumyProfile>(profile);
  const [newRule, setNewRule] = useState('');
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [resetDone, setResetDone] = useState(false);

  const set = <K extends keyof LumyProfile>(k: K, v: LumyProfile[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setSaved(false);
  };

  const patch = useMemo<LumyProfilePatch>(() => {
    const p: Record<string, unknown> = {};
    const keys = [
      'name',
      'handle',
      'orbStyle',
      'tagline',
      'personality',
      'instructions',
      'autonomy',
      'provider',
      'model',
      'effort',
      'projectId',
      'memoryMode',
      'mcpEnabled',
    ] as const;
    for (const k of keys) if (form[k] !== profile[k]) p[k] = form[k];
    if (!sameRules(form.rules, profile.rules)) p.rules = form.rules;
    return p as LumyProfilePatch;
  }, [form, profile]);
  const dirty = Object.keys(patch).length > 0;
  const handleOk = LumyHandle.safeParse(form.handle).success;
  const valid = form.name.trim() !== '' && handleOk;

  const providerOptions = availableProviders(providers).map((p) => ({
    value: p,
    label: PROVIDER_INFO[p].name,
  }));
  const models = modelsForProvider(form.provider, providers, settings);
  const modelOptions = [
    { value: '', label: 'Modèle par défaut' },
    ...modelSelectOptions(models),
    ...(form.model && !models.some((m) => m.id === form.model)
      ? [{ value: form.model, label: form.model }]
      : []),
  ];

  async function save() {
    setError(null);
    try {
      await lumy.updateProfile({
        ...patch,
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.handle !== undefined ? { handle: patch.handle.trim() } : {}),
        ...(patch.model !== undefined ? { model: patch.model?.trim() || null } : {}),
      });
      setSaved(true);
    } catch (e) {
      setError(errText(e));
    }
  }

  function addRule() {
    const rule = newRule.trim();
    if (!rule || form.rules.length >= 40) return;
    set('rules', [...form.rules, rule]);
    setNewRule('');
  }

  return (
    <form
      className="mx-auto w-full max-w-3xl space-y-6 px-6 py-6 max-md:px-4"
      data-testid="lumy-settings"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && valid) void save();
      }}
    >
      <Card title="Identité & apparence" hint="Comment Lumy se présente à toi.">
        <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
          <Field label="Nom">
            <Input
              value={form.name}
              maxLength={60}
              data-testid="lumy-name"
              onChange={(e) => set('name', e.target.value)}
            />
          </Field>
          <Field label="Identifiant" hint="@pseudo">
            <Input
              value={form.handle}
              maxLength={33}
              className={handleOk ? '' : 'border-danger'}
              data-testid="lumy-handle"
              onChange={(e) => set('handle', e.target.value)}
            />
          </Field>
        </div>
        {!handleOk && (
          <p className="text-xs text-danger">
            Identifiant invalide : 2 à 32 caractères (lettres, chiffres, _ ou -).
          </p>
        )}
        <Field label="Accroche" hint="une phrase">
          <Input
            value={form.tagline}
            maxLength={160}
            placeholder="ex. Ta partenaire de réflexion, toujours là."
            onChange={(e) => set('tagline', e.target.value)}
          />
        </Field>
        <div>
          <span className="text-sm font-medium text-fg">Apparence</span>
          <div
            className="mt-1.5 grid grid-cols-4 gap-2 max-sm:grid-cols-2"
            role="radiogroup"
            aria-label="Style de l’orbe"
          >
            {ORB_STYLES.map((o) => {
              const on = form.orbStyle === o.id;
              return (
                <button
                  key={o.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-testid={`lumy-orb-${o.id}`}
                  onClick={() => set('orbStyle', o.id)}
                  className={`flex flex-col items-center gap-2 rounded-xl border px-2 py-3 text-center transition-colors ${
                    on
                      ? 'border-accent bg-accent/10'
                      : 'border-line hover:border-line-strong hover:bg-panel-3'
                  }`}
                >
                  <LumyOrb style={o.id} status={status} size="lg" />
                  <span className="text-sm font-medium text-fg">{o.label}</span>
                  <span className="text-xs text-fg-2">{o.hint}</span>
                </button>
              );
            })}
          </div>
        </div>
        <Field label="Personnalité" hint="ton, façon de s’exprimer, caractère">
          <textarea
            rows={4}
            className={textareaCls}
            value={form.personality}
            maxLength={10_000}
            placeholder="ex. Chaleureuse, directe, un brin d’humour. Tutoie toujours."
            onChange={(e) => set('personality', e.target.value)}
          />
        </Field>
        <Field label="Instructions persistantes" hint="appliquées à chaque conversation">
          <textarea
            rows={5}
            className={textareaCls}
            value={form.instructions}
            maxLength={40_000}
            placeholder="ex. Je travaille en freelance, mes priorités sont…"
            onChange={(e) => set('instructions', e.target.value)}
          />
        </Field>
      </Card>

      <Card
        title="Autonomie & garde-fous"
        hint="Jusqu’où Lumy peut agir sans te demander ton accord."
      >
        <div
          className="grid grid-cols-3 gap-3 max-md:grid-cols-1"
          role="radiogroup"
          aria-label="Niveau d’autonomie"
        >
          {AUTONOMY.map((a) => {
            const on = form.autonomy === a.id;
            return (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={on}
                data-testid={`lumy-autonomy-${a.id}`}
                onClick={() => set('autonomy', a.id)}
                className={`flex flex-col items-start gap-1.5 rounded-xl border p-3.5 text-left transition-colors ${
                  on
                    ? 'border-accent bg-accent/10'
                    : 'border-line hover:border-line-strong hover:bg-panel-3'
                }`}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-fg">{a.label}</span>
                  {a.badge && (
                    <span className="rounded-md border border-accent/35 bg-accent/10 px-1.5 text-[10px] font-medium text-accent">
                      {a.badge}
                    </span>
                  )}
                </span>
                <span className="text-xs text-fg-2">{a.text}</span>
              </button>
            );
          })}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-fg">Règles & limites</h3>
            <Button
              variant="ghost"
              size="sm"
              disabled={sameRules(form.rules, DEFAULT_LUMY_RULES)}
              onClick={() => set('rules', [...DEFAULT_LUMY_RULES])}
            >
              Restaurer les règles par défaut
            </Button>
          </div>
          {form.rules.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line px-3 py-3 text-xs text-fg-2">
              Aucune règle : Lumy ne suit que son niveau d’autonomie.
            </p>
          ) : (
            <ul
              className="divide-y divide-line rounded-lg border border-line"
              data-testid="lumy-rules"
            >
              {form.rules.map((rule, i) => (
                <li key={`${i}-${rule}`} className="flex items-start gap-2 px-3 py-2">
                  <span className="mt-0.5 font-mono text-xs text-fg-muted">{i + 1}.</span>
                  <span className="min-w-0 flex-1 text-sm text-fg">{rule}</span>
                  <button
                    type="button"
                    aria-label={`Retirer la règle ${i + 1}`}
                    onClick={() =>
                      set(
                        'rules',
                        form.rules.filter((_, j) => j !== i),
                      )
                    }
                    className="shrink-0 rounded-md p-1 text-fg-2 hover:text-danger"
                  >
                    <IconTrash />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Input
              value={newRule}
              maxLength={400}
              placeholder="Ajouter une règle, ex. Ne contacte jamais mes clients sans mon accord."
              aria-label="Nouvelle règle"
              data-testid="lumy-rule-input"
              onChange={(e) => setNewRule(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addRule();
                }
              }}
            />
            <Button
              variant="ghost"
              disabled={!newRule.trim() || form.rules.length >= 40}
              onClick={addRule}
            >
              <IconPlus />
              Ajouter
            </Button>
          </div>
        </div>
      </Card>

      <Card title="Moteur & connexions" hint="Le modèle qui anime Lumy et ce à quoi elle a accès.">
        <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
          <Field label="Fournisseur" hint="changer repart d’une conversation neuve">
            <Select
              ariaLabel="Fournisseur de Lumy"
              testId="lumy-provider"
              value={form.provider}
              options={providerOptions}
              className="w-full justify-between"
              onChange={(v) => {
                const p = v as Provider;
                const next = modelsForProvider(p, providers, settings);
                setForm((f) => ({
                  ...f,
                  provider: p,
                  model: f.model && next.some((m) => m.id === f.model) ? f.model : null,
                }));
                setSaved(false);
              }}
            />
          </Field>
          <Field label="Modèle">
            <Select
              ariaLabel="Modèle de Lumy"
              testId="lumy-model"
              value={form.model ?? ''}
              options={modelOptions}
              searchPlaceholder="Rechercher un modèle…"
              className="w-full justify-between"
              onChange={(v) => set('model', v || null)}
            />
          </Field>
          <Field label="Effort de réflexion">
            <Select
              ariaLabel="Effort de Lumy"
              value={form.effort ?? ''}
              options={EFFORTS}
              className="w-full justify-between"
              onChange={(v) => set('effort', (v || null) as Effort | null)}
            />
          </Field>
          <Field label="Mémoire persistante">
            <Select
              ariaLabel="Accès mémoire de Lumy"
              value={form.memoryMode}
              options={MEMORY}
              className="w-full justify-between"
              onChange={(v) => set('memoryMode', v as LumyProfile['memoryMode'])}
            />
          </Field>
        </div>
        <Field
          label="Projet de code lié"
          hint="facultatif — Lumy travaille alors dans ce projet, comme dans l’onglet Code"
        >
          <Select
            ariaLabel="Projet de code lié à Lumy"
            testId="lumy-project"
            value={form.projectId ?? ''}
            options={[
              { value: '', label: 'Aucun projet' },
              ...projectList.map((p) => ({ value: p.id, label: p.name })),
            ]}
            className="w-full justify-between"
            onChange={(v) => set('projectId', v || null)}
          />
        </Field>
        <Toggle
          checked={form.mcpEnabled}
          testId="lumy-mcp"
          onChange={(v) => set('mcpEnabled', v)}
          label="Connecteurs MCP"
          hint="Lumy peut utiliser tes serveurs MCP et le navigateur intégré (agenda, mails, web…)."
        />
      </Card>

      <div className="sticky bottom-0 z-10 flex items-center justify-end gap-3 border-t border-line bg-bg py-3">
        {error && <p className="mr-auto text-sm text-danger">{error}</p>}
        {saved && !dirty && <span className="text-xs text-fg-2">Enregistré</span>}
        <Button
          variant="ghost"
          disabled={!dirty}
          onClick={() => {
            setForm(profile);
            setError(null);
          }}
        >
          Annuler
        </Button>
        <Button type="submit" disabled={!dirty || !valid} data-testid="lumy-settings-save">
          Enregistrer
        </Button>
      </div>

      <Card title="Session" hint="La conversation principale de Lumy.">
        <p className="text-sm text-fg-2">
          Repartir d’une conversation neuve efface seulement le fil de discussion. Ta mémoire, les
          routines, les missions et les espaces sont conservés.
        </p>
        <div className="flex items-center gap-3">
          <Button
            variant="danger"
            data-testid="lumy-reset-session"
            onClick={() => setResetting(true)}
          >
            Nouvelle conversation principale
          </Button>
          {resetDone && <span className="text-xs text-ok">Nouvelle conversation créée.</span>}
        </div>
      </Card>
      {resetting && (
        <ConfirmDialog
          title="Nouvelle conversation principale ?"
          text="Le fil actuel de Lumy sera remplacé par une conversation vide. Mémoire, routines, missions et espaces sont conservés."
          confirmLabel="Repartir à neuf"
          onCancel={() => setResetting(false)}
          onConfirm={() => {
            setResetting(false);
            setResetDone(false);
            lumy
              .resetSession()
              .then(() => setResetDone(true))
              .catch((e: unknown) => setError(errText(e)));
          }}
        />
      )}
    </form>
  );
}

/** Onglet Identité & garde-fous : profil, autonomie, règles, moteur et session. */
export function LumySettingsTab() {
  const profile = useLumy((s) => s.snapshot?.profile);
  if (!profile) return <p className="p-6 text-sm text-fg-2">Chargement du profil…</p>;
  // Formulaire initialisé une fois : une diffusion du cœur n'écrase pas une saisie en cours.
  return <SettingsForm profile={profile} />;
}
