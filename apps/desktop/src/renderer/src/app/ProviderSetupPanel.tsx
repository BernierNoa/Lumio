import {
  DEFAULT_SETTINGS,
  HOME_TERMINAL_ID,
  type ModelTier,
  type Provider,
  type ProviderStatus,
} from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useState } from 'react';
import { CopyCommand } from '../chat/ErrorCards';
import { useChat, useRuntime } from '../chat/runtime';
import { TerminalPanel } from '../code/panel/TerminalPanel';
import {
  PROVIDER_INFO,
  countOpencodeTiers,
  filterOpencodeModels,
} from './providers-ui';

const OPENCODE_TIERS: ReadonlyArray<{
  key: ModelTier;
  title: string;
  badge: string;
  badgeCls: string;
  hint: string;
}> = [
  {
    key: 'go',
    title: 'OpenCode Go',
    badge: 'Go',
    badgeCls: 'border-accent/35 bg-accent/15 text-accent',
    hint: 'Modèles inclus dans ton abonnement OpenCode Go.',
  },
  {
    key: 'free',
    title: 'Modèles gratuits',
    badge: 'Gratuit',
    badgeCls: 'border-ok/35 bg-ok/15 text-ok',
    hint: 'Modèles gratuits sans facturation au jeton.',
  },
  {
    key: 'api',
    title: 'API OpenCode',
    badge: 'API',
    badgeCls: 'border-warn/35 bg-warn/15 text-warn',
    hint: 'Modèles payants à l’usage (crédits OpenCode Console).',
  },
  {
    key: 'other',
    title: 'Autres comptes',
    badge: 'Externe',
    badgeCls: 'border-line bg-panel-3 text-fg-2',
    hint: 'Fournisseurs tiers connectés dans OpenCode (Anthropic, OpenAI, OpenRouter…).',
  },
];

/**
 * Installation, filtrage des modèles et connexion d'un fournisseur depuis Réglages. Tout s'exécute sur la
 * machine du cœur affiché : ce PC ou un serveur distant (téléchargement, clé API et terminal y sont locaux).
 */
export function ProviderSetupPanel({
  provider,
  status,
}: {
  provider: Provider;
  status: ProviderStatus | undefined;
}) {
  const { app } = useRuntime();
  const progress = useChat((s) => s.providerSetup[provider]);
  const settings = useChat((s) => s.settings);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [key, setKey] = useState('');
  const [terminal, setTerminal] = useState(false);
  const name = PROVIDER_INFO[provider].name;
  const installing = busy || (progress && progress.phase !== 'done' && progress.phase !== 'error');
  const notInstalled = status?.state === 'not_found';
  if (!status?.canInstall && !status?.needsKey) return null;

  const isOpencode = provider === 'opencode';
  const showKeyForm = (status.needsKey || isOpencode) && !notInstalled;
  const filter = settings.opencodeModels ?? DEFAULT_SETTINGS.opencodeModels;
  const allOpencodeModels = isOpencode ? (status?.models ?? []) : [];
  const tierCounts = isOpencode ? countOpencodeTiers(allOpencodeModels) : null;
  const visibleCount = isOpencode ? filterOpencodeModels(allOpencodeModels, filter).length : 0;

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3" data-testid={`setup-${provider}`}>
      {status.canInstall && notInstalled && (
        <div>
          <Button
            size="sm"
            disabled={Boolean(installing)}
            data-testid={`install-${provider}`}
            onClick={() => {
              setBusy(true);
              void app.installProvider(provider).finally(() => setBusy(false));
            }}
          >
            {installing
              ? 'Installation…'
              : `Installer ${provider === 'deepseek' ? 'OpenCode (requis par DeepSeek)' : name}`}
          </Button>
          <p className="mt-1 text-xs text-fg-2">
            Téléchargé depuis le registre npm, empreinte SHA-512 vérifiée, installé dans le dossier
            de données de Lumio (aucun droit administrateur) sur la machine affichée.
          </p>
        </div>
      )}
      {progress && (installing || progress.phase === 'error') && (
        <div role="status" aria-live="polite" data-testid={`setup-progress-${provider}`}>
          {progress.ratio !== undefined && progress.phase === 'download' && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-panel-3">
              <div
                className="h-full bg-accent transition-[width]"
                style={{ width: `${Math.round(progress.ratio * 100)}%` }}
              />
            </div>
          )}
          <p className={`mt-1 text-xs ${progress.phase === 'error' ? 'text-danger' : 'text-fg-2'}`}>
            {progress.message}
          </p>
        </div>
      )}

      {isOpencode && !notInstalled && tierCounts && (
        <div className="space-y-2.5" data-testid="opencode-model-filters">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-medium text-fg">Catégories de modèles affichées</div>
              <p className="text-[11px] text-fg-2">
                {allOpencodeModels.length > 0
                  ? `${visibleCount} affiché${visibleCount > 1 ? 's' : ''} sur ${allOpencodeModels.length} détecté${allOpencodeModels.length > 1 ? 's' : ''}`
                  : 'Choisis quelles familles apparaissent dans le sélecteur de modèles.'}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={refreshing}
              data-testid="refresh-opencode-models"
              onClick={() => {
                setRefreshing(true);
                void app.refreshModels('opencode').finally(() => setRefreshing(false));
              }}
            >
              {refreshing ? 'Actualisation…' : 'Rafraîchir'}
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {OPENCODE_TIERS.map((t) => {
              const checked = filter[t.key];
              const count = tierCounts[t.key];
              return (
                <button
                  key={t.key}
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  data-testid={`opencode-filter-${t.key}`}
                  onClick={() =>
                    void app.updateSettings({
                      opencodeModels: { ...filter, [t.key]: !checked },
                    })
                  }
                  className={`flex items-start justify-between gap-3 rounded-xl border p-2.5 text-left transition ${
                    checked
                      ? 'border-accent/45 bg-panel-2/90 hover:border-accent/70'
                      : 'border-line bg-panel-2/40 opacity-75 hover:border-line-strong hover:opacity-100'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-fg">{t.title}</span>
                      <span
                        className={`rounded-md border px-1.5 py-px text-[10px] font-medium ${t.badgeCls}`}
                      >
                        {t.badge}
                      </span>
                      {status?.state === 'ok' && (
                        <span className="font-mono text-[10px] text-fg-2">· {count}</span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-fg-2">{t.hint}</p>
                  </div>
                  <span
                    aria-hidden
                    className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 rounded-full border transition ${
                      checked ? 'border-accent bg-accent-btn' : 'border-line bg-panel-3'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 size-3.5 rounded-full transition-all ${
                        checked ? 'left-[18px] bg-ink' : 'left-0.5 bg-fg-2'
                      }`}
                    />
                  </span>
                </button>
              );
            })}
          </div>

          {status?.state === 'ok' && filter.go && tierCounts.go === 0 && (
            <p
              className="rounded-lg border border-line bg-panel-2/60 px-2.5 py-2 text-[11px] leading-relaxed text-fg-2"
              data-testid="opencode-go-empty-hint"
            >
              Aucun modèle OpenCode Go détecté pour l’instant. Ajoute ta clé API OpenCode Go
              ci-dessous ou connecte-toi avec{' '}
              <code className="rounded bg-panel-3 px-1 py-px font-mono text-[10px] text-fg">
                opencode auth login
              </code>
              , puis clique sur « Rafraîchir ».
            </p>
          )}
        </div>
      )}

      {showKeyForm && (
        <form
          className="space-y-1 border-t border-line/70 pt-3 first:border-t-0 first:pt-0"
          onSubmit={(e) => {
            e.preventDefault();
            if (!key.trim()) return;
            void app.setProviderKey(provider, key).then((ok) => ok && setKey(''));
          }}
        >
          <label className="block text-xs text-fg-2">
            {isOpencode
              ? 'Clé API OpenCode / OpenCode Go (facultatif)'
              : `Clé API ${name}`}
            <div className="mt-1 flex items-center gap-2">
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                data-testid={`api-key-${provider}`}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={status.hasKey ? '•••••••• (enregistrée)' : 'sk-…'}
                className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-panel-2 px-2.5 font-mono text-xs text-fg"
              />
              <Button
                size="sm"
                type="submit"
                disabled={!key.trim()}
                data-testid={`save-key-${provider}`}
              >
                Enregistrer
              </Button>
              {status.hasKey && (
                <Button
                  size="sm"
                  variant="ghost"
                  type="button"
                  data-testid={`delete-key-${provider}`}
                  onClick={() => void app.setProviderKey(provider, '')}
                >
                  Supprimer
                </Button>
              )}
            </div>
          </label>
          <p className="text-xs text-fg-2">
            {isOpencode
              ? 'Débloque les modèles OpenCode Go et le suivi en direct des quotas Go (5 h, semaine, mois) dans l’onglet Quotas. Stockée dans le trousseau local, jamais renvoyée à l’interface.'
              : 'La clé reste sur la machine affichée (trousseau de l’OS sur ce PC, fichier 0600 sur un serveur) ; elle n’est jamais renvoyée à l’interface.'}
          </p>
        </form>
      )}

      {isOpencode && !notInstalled && (
        <div className="border-t border-line/70 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              data-testid="opencode-connect"
              onClick={() => setTerminal((t) => !t)}
            >
              {terminal ? 'Masquer le terminal' : 'Connecter un compte…'}
            </Button>
            <span className="text-xs text-fg-2">
              Facultatif : connecte d’autres fournisseurs dans OpenCode via le terminal.
            </span>
          </div>
          {terminal && (
            <>
              <CopyCommand command={status.loginCommand} />
              <div className="mt-2 h-56 overflow-hidden rounded-xl border border-line bg-bg">
                <TerminalPanel projectId={HOME_TERMINAL_ID} visible />
              </div>
              <p className="mt-1 text-xs text-fg-2">
                Colle la commande dans ce terminal (celui de la machine affichée), connecte-toi,
                puis clique sur « Revérifier les CLI ».
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
