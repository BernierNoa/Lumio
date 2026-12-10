import { HOME_TERMINAL_ID, type Provider, type ProviderStatus } from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useState } from 'react';
import { CopyCommand } from '../chat/ErrorCards';
import { useChat, useRuntime } from '../chat/runtime';
import { TerminalPanel } from '../code/panel/TerminalPanel';
import { PROVIDER_INFO } from './providers-ui';

/**
 * Installation et connexion d'un fournisseur depuis Réglages. Tout s'exécute sur la machine du cœur affiché :
 * ce PC ou un serveur distant (téléchargement, clé API et terminal de connexion y sont locaux).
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
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState('');
  const [terminal, setTerminal] = useState(false);
  const name = PROVIDER_INFO[provider].name;
  const installing = busy || (progress && progress.phase !== 'done' && progress.phase !== 'error');
  const notInstalled = status?.state === 'not_found';
  if (!status?.canInstall && !status?.needsKey) return null;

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

      {status.needsKey && !notInstalled && (
        <form
          className="space-y-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!key.trim()) return;
            void app.setProviderKey(provider, key).then((ok) => ok && setKey(''));
          }}
        >
          <label className="block text-xs text-fg-2">
            Clé API {name}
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
            La clé reste sur la machine affichée (trousseau de l’OS sur ce PC, fichier 0600 sur un
            serveur) ; elle n’est jamais renvoyée à l’interface.
          </p>
        </form>
      )}

      {provider === 'opencode' && !notInstalled && (
        <div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              data-testid="opencode-connect"
              onClick={() => setTerminal((t) => !t)}
            >
              {terminal ? 'Masquer le terminal' : 'Connecter un compte…'}
            </Button>
            <span className="text-xs text-fg-2">
              Facultatif : les modèles gratuits fonctionnent sans compte.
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
