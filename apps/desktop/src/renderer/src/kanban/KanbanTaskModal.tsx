import { Button, Input, Select } from '@lumio/ui';
import {
  EFFORT_ORDER,
  type Effort,
  type KanbanPriority,
  type KanbanTaskInfo,
  type ProjectInfo,
  type Provider,
} from '@lumio/protocol';
import { useMemo, useState, type FormEvent } from 'react';
import { ProviderLogo } from '../app/BrandLogo';
import {
  PROVIDER_INFO,
  enabledProviderList,
  modelSelectOptions,
  modelsForProvider,
  providerSelectOptions,
} from '../app/providers-ui';
import { useChat } from '../chat/runtime';
import { IconClose } from '../shell/icons';

export interface KanbanTaskFormValues {
  projectId: string;
  title: string;
  description: string;
  priority: KanbanPriority;
  provider: Provider | null;
  model: string | null;
  effort: Effort | null;
  maxRetries: number;
}

export function KanbanTaskModal({
  initial,
  projects,
  defaultProjectId,
  supervised,
  onCancel,
  onSave,
}: {
  initial?: KanbanTaskInfo | null;
  projects: readonly ProjectInfo[];
  defaultProjectId: string;
  /** Lumy choisit le modèle quand la carte n'en impose pas. */
  supervised: boolean;
  onCancel: () => void;
  onSave: (values: KanbanTaskFormValues) => Promise<void> | void;
}) {
  const settings = useChat((s) => s.settings);
  const providers = useChat((s) => s.providers);
  const enabledProviders = useMemo(
    () => enabledProviderList(settings, providers),
    [settings, providers],
  );

  const [projectId, setProjectId] = useState(initial?.projectId ?? defaultProjectId);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [priority, setPriority] = useState<KanbanPriority>(initial?.priority ?? 'medium');
  const [provider, setProvider] = useState<Provider | ''>(initial?.provider ?? '');
  const [model, setModel] = useState<string>(initial?.model ?? '');
  const [effort, setEffort] = useState<Effort | ''>(initial?.effort ?? '');
  const [maxRetries, setMaxRetries] = useState<number>(initial?.maxRetries ?? 2);
  const [saving, setSaving] = useState(false);

  const models = useMemo(
    () => (provider ? modelsForProvider(provider, providers, settings) : []),
    [provider, providers, settings],
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await onSave({
        projectId,
        title: trimmed,
        description,
        priority,
        provider: provider || null,
        model: provider && model.trim() ? model.trim() : null,
        effort: effort || null,
        maxRetries,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kanban-task-modal-title"
        data-testid="kanban-task-modal"
        className="w-full max-w-lg rounded-2xl border border-line-strong bg-panel p-5 shadow-[var(--shadow-pop)] lumio-pop max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:lumy-sheet"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel();
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="kanban-task-modal-title" className="text-base font-semibold text-fg">
            {initial ? 'Modifier la tâche' : 'Nouvelle tâche prête'}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fermer"
            className="rounded-md p-1 text-fg-2 hover:bg-panel-3 hover:text-fg"
          >
            <IconClose />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
          {!initial && projects.length > 1 && (
            <div>
              <span className="block text-xs font-medium text-fg-2">Projet</span>
              <Select
                ariaLabel="Projet de la tâche"
                testId="kanban-task-project"
                value={projectId}
                options={projects.map((p) => ({ value: p.id, label: p.name }))}
                onChange={setProjectId}
                className="mt-1 h-9 w-full justify-between"
              />
            </div>
          )}
          {initial?.lumyNote && (
            <p className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs leading-relaxed text-fg">
              <span className="font-medium text-warn">Lumy : </span>
              {initial.lumyNote}
              <span className="mt-1 block text-fg-2">
                Réponds dans la description : elle reprendra la carte.
              </span>
            </p>
          )}
          <div>
            <label htmlFor="kanban-title" className="block text-xs font-medium text-fg-2">
              Titre
            </label>
            <Input
              id="kanban-title"
              autoFocus
              required
              maxLength={300}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. Ajouter la pagination sur GET /api/items"
              data-testid="kanban-task-title"
              className="mt-1 max-md:text-base"
            />
          </div>

          <div>
            <label htmlFor="kanban-desc" className="block text-xs font-medium text-fg-2">
              Description / Prompt détaillé envoyé à l’agent
            </label>
            <textarea
              id="kanban-desc"
              rows={5}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Décris le comportement attendu, les fichiers concernés, les cas limites et les tests à écrire…"
              data-testid="kanban-task-description"
              className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-fg placeholder:text-fg-2/60 focus:border-accent focus:outline-none max-md:text-base"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
            <div>
              <label htmlFor="kanban-priority" className="block text-xs font-medium text-fg-2">
                Priorité
              </label>
              <select
                id="kanban-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as KanbanPriority)}
                data-testid="kanban-task-priority"
                className="mt-1 h-9 w-full rounded-lg border border-line bg-panel-2 px-2.5 text-sm text-fg max-md:text-base"
              >
                <option value="high">Haute</option>
                <option value="medium">Moyenne</option>
                <option value="low">Basse</option>
              </select>
            </div>
            <div>
              <label htmlFor="kanban-retries" className="block text-xs font-medium text-fg-2">
                Tentatives d’auto-fix max
              </label>
              <input
                id="kanban-retries"
                type="number"
                min={0}
                max={10}
                value={maxRetries}
                onChange={(e) =>
                  setMaxRetries(Math.min(10, Math.max(0, Number(e.target.value) || 0)))
                }
                className="mt-1 h-9 w-full rounded-lg border border-line bg-panel-2 px-2.5 text-sm text-fg max-md:text-base"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 max-md:grid-cols-1">
            <div>
              <span className="block text-xs font-medium text-fg-2">Fournisseur</span>
              <Select
                ariaLabel="Fournisseur"
                testId="kanban-provider"
                value={provider}
                options={[
                  {
                    value: '',
                    ...(supervised
                      ? { label: 'Lumy choisit' }
                      : {
                          label: `Défaut (${PROVIDER_INFO[settings.defaultCodeProvider].short})`,
                          icon: <ProviderLogo provider={settings.defaultCodeProvider} />,
                        }),
                  },
                  ...providerSelectOptions(enabledProviders),
                ]}
                onChange={(v) => {
                  setProvider(v as Provider | '');
                  setModel('');
                }}
                className="mt-1 h-9 w-full justify-between"
              />
            </div>
            <div>
              <span className="block text-xs font-medium text-fg-2">Modèle</span>
              <Select
                ariaLabel="Modèle"
                testId="kanban-model"
                value={model}
                disabled={!provider}
                options={[
                  { value: '', label: 'Défaut' },
                  ...modelSelectOptions(models, provider || undefined, model),
                ]}
                searchPlaceholder="Rechercher un modèle…"
                onChange={setModel}
                className="mt-1 h-9 w-full justify-between"
              />
            </div>
            <div>
              <label htmlFor="kanban-effort" className="block text-xs font-medium text-fg-2">
                Effort
              </label>
              <select
                id="kanban-effort"
                value={effort}
                onChange={(e) => setEffort(e.target.value as Effort | '')}
                className="mt-1 h-9 w-full rounded-lg border border-line bg-panel-2 px-2 text-xs text-fg max-md:text-base"
              >
                <option value="">Défaut</option>
                {EFFORT_ORDER.map((ef) => (
                  <option key={ef} value={ef}>
                    {ef}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-5 flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={saving}>
              Annuler
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={saving || !title.trim()}
              data-testid="kanban-task-submit"
            >
              {saving ? 'Enregistrement…' : initial ? 'Enregistrer' : 'Créer la tâche'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
