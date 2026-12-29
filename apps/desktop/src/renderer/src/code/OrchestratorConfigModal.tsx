import {
  DEFAULT_ORCHESTRATOR_CONFIG,
  type AppSettings,
  type Effort,
  type OrchestratorConfig,
  type OrchestratorCostTier,
  type OrchestratorWorker,
  type OrchestratorWorkerPermission,
  type Provider,
  type ProviderStatus,
} from '@lumio/protocol';
import { Button, Input } from '@lumio/ui';
import { useState, type FormEvent } from 'react';
import {
  PROVIDER_INFO,
  enabledProviderList,
  modelsForProvider,
} from '../app/providers-ui';
import { Toggle } from '../app/settings-ui';
import { IconClose, IconPlus, IconTrash } from '../shell/icons';

const COST_TIERS: ReadonlyArray<{ id: OrchestratorCostTier; label: string; cls: string }> = [
  { id: 'free', label: 'Gratuit', cls: 'border-ok/40 text-ok' },
  { id: 'low', label: 'Éco', cls: 'border-code/40 text-code' },
  { id: 'medium', label: 'Standard', cls: 'border-accent/40 text-accent' },
  { id: 'high', label: 'Puissant', cls: 'border-warn/40 text-warn' },
];

const EFFORT_OPTIONS: ReadonlyArray<{ value: '' | Effort; label: string }> = [
  { value: '', label: 'Effort par défaut' },
  { value: 'low', label: 'Faible' },
  { value: 'medium', label: 'Moyen' },
  { value: 'high', label: 'Élevé' },
];

export function costTierMeta(tier: OrchestratorCostTier) {
  return COST_TIERS.find((t) => t.id === tier) ?? COST_TIERS[1]!;
}

/** Génère un identifiant court unique (`haiku`, `gpt-5-4-mini-2`, …) à partir du modèle ou du libellé. */
export function slugifyWorkerId(base: string, existing: ReadonlySet<string>): string {
  const clean =
    base
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'worker';
  const safe = /^[a-z0-9]/.test(clean) ? clean : `w-${clean}`;
  if (!existing.has(safe)) return safe;
  for (let i = 2; i < 100; i++) {
    const cand = `${safe.slice(0, 42)}-${i}`;
    if (!existing.has(cand)) return cand;
  }
  return `${safe.slice(0, 38)}-${Date.now().toString(36).slice(-4)}`;
}

export interface OrchestratorPoolEditorProps {
  config: OrchestratorConfig;
  settings: AppSettings;
  providers: readonly ProviderStatus[];
  onChange: (next: OrchestratorConfig) => void | Promise<void>;
}

/**
 * Éditeur réutilisable du pool de modèles ouvriers, du parallélisme et des permissions
 * (utilisé dans la modale de session Code et dans la section Réglages).
 */
export function OrchestratorPoolEditor({
  config,
  settings,
  providers,
  onChange,
}: OrchestratorPoolEditorProps) {
  const enabledProviders = enabledProviderList(settings, providers);
  const [adding, setAdding] = useState(false);
  const [provider, setProvider] = useState<Provider>(enabledProviders[0] ?? 'claude');
  const providerModels = modelsForProvider(provider, providers, settings);
  const [modelChoice, setModelChoice] = useState<string>(providerModels[0]?.id ?? '');
  const [customModel, setCustomModel] = useState('');
  const [label, setLabel] = useState('');
  const [effort, setEffort] = useState<'' | Effort>('');
  const [costTier, setCostTier] = useState<OrchestratorCostTier>('low');
  const [role, setRole] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const selectCls =
    'h-8 rounded-lg border border-line bg-panel-2 px-2.5 text-xs text-fg outline-none focus:border-accent';

  function onProviderChange(nextProvider: Provider) {
    setProvider(nextProvider);
    const models = modelsForProvider(nextProvider, providers, settings);
    const first = models[0];
    setModelChoice(first?.id ?? '__custom__');
    setCustomModel('');
    if (first?.tier === 'free' || nextProvider === 'ollama') setCostTier('free');
    else setCostTier('low');
  }

  function updateConfig(patch: Partial<OrchestratorConfig>) {
    void onChange({ ...config, ...patch });
  }

  function toggleWorker(id: string) {
    updateConfig({
      workers: config.workers.map((w) => (w.id === id ? { ...w, enabled: !w.enabled } : w)),
    });
  }

  function removeWorker(id: string) {
    updateConfig({ workers: config.workers.filter((w) => w.id !== id) });
  }

  function addWorker(e: FormEvent) {
    e.preventDefault();
    const resolvedModel = (modelChoice === '__custom__' ? customModel : modelChoice).trim();
    if (!resolvedModel) {
      setFormError('Choisis ou saisis un identifiant de modèle.');
      return;
    }
    if (config.workers.length >= 20) {
      setFormError('Maximum 20 modèles ouvriers configurés.');
      return;
    }
    const knownInfo = providerModels.find((m) => m.id === resolvedModel);
    const resolvedLabel = (label.trim() || knownInfo?.label || resolvedModel).slice(0, 80);
    const existingIds = new Set(config.workers.map((w) => w.id));
    const worker: OrchestratorWorker = {
      id: slugifyWorkerId(resolvedLabel, existingIds),
      label: resolvedLabel,
      provider,
      model: resolvedModel,
      effort: effort || null,
      role: role.trim().slice(0, 300),
      costTier,
      enabled: true,
    };
    setFormError(null);
    updateConfig({ workers: [...config.workers, worker] });
    setLabel('');
    setRole('');
    setCustomModel('');
    setEffort('');
    setAdding(false);
  }

  const activeCount = config.workers.filter(
    (w) => w.enabled && enabledProviders.includes(w.provider),
  ).length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-panel-2 p-3">
          <div className="text-xs font-medium text-fg">Sous-agents en parallèle</div>
          <p className="mt-0.5 text-[11px] text-fg-2">
            Nombre maximal de modèles lancés simultanément.
          </p>
          <div className="mt-2 flex gap-1.5">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <button
                key={n}
                type="button"
                data-testid={`orchestrator-parallel-${n}`}
                onClick={() => updateConfig({ maxParallel: n })}
                className={`flex h-7 w-8 items-center justify-center rounded-md border text-xs font-medium transition max-md:h-10 max-md:w-10 ${
                  config.maxParallel === n
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-line bg-panel text-fg-2 hover:border-line-strong hover:text-fg'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-panel-2 p-3">
          <div className="text-xs font-medium text-fg">Permissions des sous-agents</div>
          <p className="mt-0.5 text-[11px] text-fg-2">
            Autonome (éditions + commandes) ou lecture seule.
          </p>
          <div className="mt-2 flex gap-1.5">
            {(
              [
                { id: 'auto', label: 'Autonome' },
                { id: 'plan', label: 'Lecture seule' },
              ] as ReadonlyArray<{ id: OrchestratorWorkerPermission; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`orchestrator-perm-${opt.id}`}
                onClick={() => updateConfig({ workerPermissionMode: opt.id })}
                className={`flex-1 rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                  config.workerPermissionMode === opt.id
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-line bg-panel text-fg-2 hover:border-line-strong hover:text-fg'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-fg">
              Modèles ouvriers ({activeCount} actif{activeCount > 1 ? 's' : ''})
            </h3>
            <p className="text-[11px] text-fg-2">
              L’agent principal choisit parmi ces modèles pour déléguer les sous-tâches.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {config.workers.length === 0 && (
              <Button
                variant="ghost"
                size="sm"
                data-testid="orchestrator-reset-defaults"
                onClick={() =>
                  updateConfig({ workers: [...DEFAULT_ORCHESTRATOR_CONFIG.workers] })
                }
              >
                Par défaut
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              data-testid="orchestrator-add-worker-btn"
              onClick={() => {
                setAdding((v) => !v);
                setFormError(null);
              }}
            >
              <IconPlus />
              Ajouter
            </Button>
          </div>
        </div>

        {adding && (
          <form
            onSubmit={addWorker}
            data-testid="orchestrator-add-worker-form"
            className="mt-2.5 space-y-2.5 rounded-xl border border-accent/40 bg-panel-2 p-3"
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-[11px] text-fg-2">
                Fournisseur
                <select
                  value={provider}
                  data-testid="orchestrator-new-provider"
                  onChange={(e) => onProviderChange(e.target.value as Provider)}
                  className={selectCls}
                >
                  {enabledProviders.map((p) => (
                    <option key={p} value={p}>
                      {PROVIDER_INFO[p].name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[11px] text-fg-2">
                Modèle
                <select
                  value={modelChoice}
                  data-testid="orchestrator-new-model"
                  onChange={(e) => setModelChoice(e.target.value)}
                  className={selectCls}
                >
                  {providerModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                  <option value="__custom__">Autre identifiant…</option>
                </select>
              </label>
            </div>

            {modelChoice === '__custom__' && (
              <Input
                value={customModel}
                onChange={(e) => setCustomModel(e.target.value)}
                placeholder="Ex. qwen2.5-coder:14b ou claude-haiku-5-5"
                data-testid="orchestrator-new-custom-model"
                className="h-8 font-mono text-xs"
              />
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-[11px] text-fg-2">
                Nom affiché (facultatif)
                <Input
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Ex. Haiku rapide"
                  data-testid="orchestrator-new-label"
                  className="h-8 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-fg-2">
                Coût indicatif
                <select
                  value={costTier}
                  data-testid="orchestrator-new-cost"
                  onChange={(e) => setCostTier(e.target.value as OrchestratorCostTier)}
                  className={selectCls}
                >
                  {COST_TIERS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-fg-2">
                Effort
                <select
                  value={effort}
                  data-testid="orchestrator-new-effort"
                  onChange={(e) => setEffort(e.target.value as '' | Effort)}
                  className={selectCls}
                >
                  {EFFORT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1 text-[11px] text-fg-2">
              Spécialité / consignes de routage (facultatif)
              <Input
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="Ex. Tests unitaires, refactoring simple, exploration rapide"
                data-testid="orchestrator-new-role"
                className="h-8 text-xs"
              />
            </label>

            {formError && <p className="text-xs text-danger">{formError}</p>}

            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setAdding(false)}>
                Annuler
              </Button>
              <Button variant="primary" size="sm" type="submit" data-testid="orchestrator-save-worker">
                Ajouter au pool
              </Button>
            </div>
          </form>
        )}

        <ul
          className="mt-2.5 max-h-64 space-y-1.5 overflow-y-auto pr-0.5"
          data-testid="orchestrator-worker-list"
        >
          {config.workers.length === 0 ? (
            <li className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-fg-2">
              Aucun modèle ouvrier. Clique sur « Ajouter » pour constituer ton équipe.
            </li>
          ) : (
            config.workers.map((w) => {
              const info = PROVIDER_INFO[w.provider];
              const providerOff = !enabledProviders.includes(w.provider);
              const tier = costTierMeta(w.costTier);
              return (
                <li
                  key={w.id}
                  data-testid={`orchestrator-worker-${w.id}`}
                  className={`flex items-start gap-2.5 rounded-xl border px-3 py-2 transition ${
                    w.enabled && !providerOff
                      ? 'border-line bg-panel-2'
                      : 'border-line/60 bg-panel opacity-60'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={w.enabled}
                    aria-label={`Activer ${w.label}`}
                    data-testid={`orchestrator-worker-toggle-${w.id}`}
                    onChange={() => toggleWorker(w.id)}
                    className="mt-1 size-3.5 shrink-0 accent-[var(--accent)]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        aria-hidden
                        className={`size-2 shrink-0 rounded-full ${info.dotClass}`}
                      />
                      <span className="truncate text-xs font-medium text-fg">{w.label}</span>
                      <span className="font-mono text-[11px] text-fg-2">{w.model}</span>
                      <span
                        className={`rounded-full border px-1.5 py-0 text-[10px] font-medium ${tier.cls}`}
                      >
                        {tier.label}
                      </span>
                      {providerOff && (
                        <span className="rounded bg-panel-3 px-1.5 py-0 text-[10px] text-fg-2">
                          {info.name} désactivé
                        </span>
                      )}
                    </div>
                    {w.role && <p className="mt-0.5 text-[11px] text-fg-2">{w.role}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeWorker(w.id)}
                    aria-label={`Supprimer ${w.label}`}
                    data-testid={`orchestrator-worker-remove-${w.id}`}
                    className="rounded-md p-1 text-fg-2 transition hover:bg-panel-3 hover:text-danger max-md:size-10 max-md:flex max-md:items-center max-md:justify-center"
                  >
                    <IconTrash />
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}

export interface OrchestratorConfigModalProps {
  sessionEnabled: boolean;
  working: boolean;
  config: OrchestratorConfig;
  settings: AppSettings;
  providers: readonly ProviderStatus[];
  onToggleSession: (enabled: boolean) => void | Promise<void>;
  onUpdateConfig: (next: OrchestratorConfig) => void | Promise<void>;
  onClose: () => void;
}

/** Modale ouverte depuis une session Code : active l'orchestrateur et gère le pool de modèles ouvriers. */
export function OrchestratorConfigModal({
  sessionEnabled,
  working,
  config,
  settings,
  providers,
  onToggleSession,
  onUpdateConfig,
  onClose,
}: OrchestratorConfigModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="orchestrator-modal-title"
        data-testid="orchestrator-config-modal"
        className="w-full max-w-xl rounded-2xl border border-line-strong bg-panel p-5 shadow-[var(--shadow-pop)] lumio-pop max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:[animation:lumy-sheet-in_0.26s_var(--ease-out)_both]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <div aria-hidden className="mx-auto -mt-2 mb-3 hidden h-1 w-10 rounded-full bg-line-strong max-md:block" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="orchestrator-modal-title" className="text-base font-semibold text-fg">
              Mode Orchestrateur multi-modèles
            </h2>
            <p className="mt-0.5 text-xs text-fg-2">
              Le modèle de cette session planifie les sous-tâches, délègue en parallèle aux modèles
              ouvriers ci-dessous et analyse leurs comptes rendus pour itérer rapidement à coût
              réduit.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-md p-1 text-fg-2 hover:bg-panel-3 hover:text-fg max-md:size-10 max-md:flex max-md:items-center max-md:justify-center"
          >
            <IconClose />
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-line bg-panel-2 px-3.5 py-2.5">
          <div>
            <div className="text-sm font-medium text-fg">Activer pour cette session</div>
            <p className="text-[11px] text-fg-2">
              {working
                ? 'Termine ou interromps le tour en cours pour activer/désactiver.'
                : sessionEnabled
                  ? 'L’agent principal dispose des outils de délégation et de suivi des sous-agents.'
                  : 'Mode standard : l’agent travaille seul dans cette session.'}
            </p>
          </div>
          <Toggle
            label="Activer le mode Orchestrateur pour cette session"
            testId="orchestrator-session-toggle"
            checked={sessionEnabled}
            disabled={working}
            onChange={(v) => void onToggleSession(v)}
          />
        </div>

        <div className="mt-4">
          <OrchestratorPoolEditor
            config={config}
            settings={settings}
            providers={providers}
            onChange={onUpdateConfig}
          />
        </div>

        <div className="mt-4 flex justify-end">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Fermer
          </Button>
        </div>
      </div>
    </div>
  );
}
