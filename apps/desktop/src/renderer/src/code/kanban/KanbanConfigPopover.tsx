import { Button, Input, Select } from '@lumio/ui';
import type { KanbanQueueConfig, Provider } from '@lumio/protocol';
import { useState, type FormEvent } from 'react';
import { useStore } from 'zustand';
import {
  enabledProviderList,
  modelSelectOptions,
  modelsForProvider,
  providerSelectOptions,
} from '../../app/providers-ui';
import { useChat, useRuntime } from '../../chat/runtime';
import { IconCheck, IconClose, IconCopy } from '../../shell/icons';

export function KanbanConfigPopover({
  projectId,
  projectName,
  queue,
  onClose,
}: {
  projectId: string;
  projectName: string;
  queue: KanbanQueueConfig;
  onClose: () => void;
}) {
  const { kanban } = useRuntime();
  const revealedSecret = useStore(kanban.store, (s) => s.webhookSecrets[projectId]);
  const [verifyCommand, setVerifyCommand] = useState(queue.verifyCommand ?? '');
  const [maxConcurrent, setMaxConcurrent] = useState(queue.maxConcurrentTasks);
  const settings = useChat((s) => s.settings);
  const providers = useChat((s) => s.providers);
  const [reviewProvider, setReviewProvider] = useState<Provider | ''>(queue.reviewProvider ?? '');
  const [reviewModel, setReviewModel] = useState(queue.reviewModel ?? '');
  const [saving, setSaving] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [copied, setCopied] = useState<'url' | 'secret' | null>(null);

  const webhookUrl = kanban.webhookUrl(projectId);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await kanban.setQueue(projectId, {
        verifyCommand: verifyCommand.trim() || null,
        maxConcurrentTasks: maxConcurrent,
        reviewProvider: reviewProvider || null,
        reviewModel: (reviewProvider && reviewModel) || null,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  async function onRotateWebhook() {
    setRotating(true);
    try {
      await kanban.setQueue(projectId, { rotateWebhookSecret: true });
    } finally {
      setRotating(false);
    }
  }

  function copy(kind: 'url' | 'secret', value: string) {
    void navigator.clipboard?.writeText(value);
    setCopied(kind);
    setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 1500);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kanban-config-title"
        data-testid="kanban-config-modal"
        className="w-full max-w-lg rounded-2xl border border-line-strong bg-panel p-5 shadow-[var(--shadow-pop)] lumio-pop max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:lumy-sheet"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 id="kanban-config-title" className="text-base font-semibold text-fg">
              Configuration file autonome
            </h2>
            <p className="text-xs text-fg-2">{projectName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-md p-1 text-fg-2 hover:bg-panel-3 hover:text-fg"
          >
            <IconClose />
          </button>
        </div>

        <form onSubmit={(e) => void onSave(e)} className="mt-4 space-y-4">
          <div>
            <label htmlFor="kanban-verify-cmd" className="block text-xs font-medium text-fg">
              Commande de vérification automatique
            </label>
            <p className="mt-0.5 text-[11px] leading-relaxed text-fg-2">
              Exécutée dans le worktree après chaque tour d’agent (timeout 5 min). En cas d’échec,
              les erreurs sont renvoyées automatiquement à l’agent jusqu’au nombre max de tentatives.
            </p>
            <Input
              id="kanban-verify-cmd"
              value={verifyCommand}
              onChange={(e) => setVerifyCommand(e.target.value)}
              placeholder="Ex. pnpm typecheck && pnpm test"
              data-testid="kanban-verify-command"
              className="mt-1.5 font-mono text-xs"
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-fg">
              Parallélisme maximal (agents simultanés)
            </span>
            <p className="mt-0.5 text-[11px] text-fg-2">
              Chaque tâche tourne dans son propre worktree Git isolé (1 à 4 en parallèle).
            </p>
            <div className="mt-2 flex gap-2">
              {[1, 2, 3, 4].map((n) => (
                <button
                  key={n}
                  type="button"
                  data-testid={`kanban-concurrency-${n}`}
                  onClick={() => setMaxConcurrent(n)}
                  className={`flex-1 rounded-lg border py-1.5 text-sm font-medium transition ${
                    maxConcurrent === n
                      ? 'border-accent bg-accent/15 text-accent'
                      : 'border-line bg-panel-2 text-fg-2 hover:text-fg'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-fg">Relecture par un autre modèle</span>
            <p className="mt-0.5 text-[11px] leading-relaxed text-fg-2">
              Avant « À relire », ce modèle examine le diff en lecture seule. Ses remarques bloquantes
              sont renvoyées à l’agent (2 relectures au plus par lancement). Le diff lui est envoyé et
              consomme son quota.
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2 max-md:grid-cols-1">
              <Select
                ariaLabel="Relecteur"
                testId="kanban-review-provider"
                value={reviewProvider}
                options={[
                  { value: '', label: 'Aucune relecture' },
                  ...providerSelectOptions(enabledProviderList(settings, providers)),
                ]}
                onChange={(v) => {
                  setReviewProvider(v as Provider | '');
                  setReviewModel('');
                }}
                className="h-9 w-full justify-between"
              />
              <Select
                ariaLabel="Modèle du relecteur"
                testId="kanban-review-model"
                value={reviewModel}
                disabled={!reviewProvider}
                options={[
                  { value: '', label: 'Modèle par défaut' },
                  ...modelSelectOptions(
                    reviewProvider ? modelsForProvider(reviewProvider, providers, settings) : [],
                    reviewProvider || undefined,
                    reviewModel,
                  ),
                ]}
                searchPlaceholder="Rechercher un modèle…"
                onChange={setReviewModel}
                className="h-9 w-full justify-between"
              />
            </div>
          </div>

          <div className="rounded-xl border border-line bg-panel-2/60 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-fg">Webhook GitHub Issues</h3>
                <p className="mt-0.5 text-[11px] text-fg-2">
                  Crée automatiquement une carte « À faire » lorsqu’une issue reçoit le label{' '}
                  <code className="rounded bg-panel-3 px-1 text-accent">lumio</code>.
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  queue.webhookConfigured
                    ? 'bg-ok/15 text-ok'
                    : 'bg-panel-3 text-fg-2'
                }`}
              >
                {queue.webhookConfigured ? 'Actif' : 'Non configuré'}
              </span>
            </div>

            <div className="mt-2.5 flex items-center gap-1.5">
              <code className="min-w-0 flex-1 truncate rounded-md border border-line bg-bg px-2 py-1 text-[11px] text-fg-2">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={() => copy('url', webhookUrl)}
                aria-label="Copier l'URL du webhook"
                className="rounded-md border border-line bg-panel px-2 py-1 text-xs text-fg-2 hover:text-fg"
              >
                {copied === 'url' ? <IconCheck /> : <IconCopy />}
              </button>
            </div>

            {revealedSecret && (
              <div className="mt-2.5 rounded-lg border border-warn/40 bg-warn/10 p-2.5">
                <p className="text-[11px] font-medium text-warn">
                  Secret webhook (affiché une seule fois — à envoyer dans l’en-tête{' '}
                  <code className="font-mono">X-Lumio-Secret</code>) :
                </p>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <code
                    data-testid="kanban-webhook-secret"
                    className="min-w-0 flex-1 truncate rounded bg-bg px-2 py-1 font-mono text-[11px] text-fg"
                  >
                    {revealedSecret}
                  </code>
                  <button
                    type="button"
                    onClick={() => copy('secret', revealedSecret)}
                    aria-label="Copier le secret"
                    className="rounded-md border border-line bg-panel px-2 py-1 text-xs text-fg-2 hover:text-fg"
                  >
                    {copied === 'secret' ? <IconCheck /> : <IconCopy />}
                  </button>
                </div>
              </div>
            )}

            <div className="mt-2.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={rotating}
                onClick={() => void onRotateWebhook()}
                data-testid="kanban-rotate-webhook"
              >
                {rotating
                  ? 'Génération…'
                  : queue.webhookConfigured
                    ? 'Régénérer le secret'
                    : 'Activer et générer un secret'}
              </Button>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={saving}>
              Annuler
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={saving}
              data-testid="kanban-config-save"
            >
              {saving ? 'Enregistrement…' : 'Enregistrer'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
