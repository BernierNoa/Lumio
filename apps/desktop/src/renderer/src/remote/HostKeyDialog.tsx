import { Button } from '@lumio/ui';
import { useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { useRuntime } from '../chat/runtime';

/**
 * Confirmation de la clé d'hôte SSH. Première connexion : l'utilisateur vérifie l'empreinte. Clé CHANGÉE :
 * avertissement fort (attaque possible ou serveur réinstallé), rien n'est accepté sans son accord explicite.
 */
export function HostKeyDialog({ switchAfter = true }: { switchAfter?: boolean }) {
  const { remote } = useRuntime();
  const { hostKey, remotes } = useStore(remote.store);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!hostKey) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && remote.dismissHostKey();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hostKey, remote]);
  if (!hostKey) return null;
  const r = remotes.find((x) => x.id === hostKey.remoteId);
  const changed = !!hostKey.expected;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="hk-title"
        className="w-full max-w-md rounded-2xl border border-line-strong bg-panel p-5 shadow-[var(--shadow-pop)] lumio-pop max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:lumy-sheet"
        data-testid="host-key-dialog"
      >
        <h2 id="hk-title" className={`text-base font-semibold ${changed ? 'text-danger' : ''}`}>
          {changed ? 'La clé du serveur a changé' : 'Première connexion'}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-fg-2">
          {changed
            ? `La clé d’hôte de ${r?.name ?? 'ce serveur'} n’est plus celle enregistrée. Ce peut être une réinstallation du serveur… ou une interception. N’accepte que si tu sais pourquoi elle a changé.`
            : `Vérifie que cette empreinte est bien celle de ${r?.name ?? 'ton serveur'} (sur le serveur : ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub).`}
        </p>
        <dl className="mt-4 space-y-2 text-xs">
          <div>
            <dt className="text-fg-2">Empreinte présentée</dt>
            <dd
              className="mt-1 break-all rounded-lg bg-panel-2 px-3 py-2 font-mono text-fg"
              data-testid="host-key-fp"
            >
              {hostKey.fingerprint}
            </dd>
          </div>
          {changed && (
            <div>
              <dt className="text-fg-2">Empreinte enregistrée</dt>
              <dd className="mt-1 break-all rounded-lg bg-panel-2 px-3 py-2 font-mono text-fg-2">
                {hostKey.expected}
              </dd>
            </div>
          )}
        </dl>
        <div className="mt-5 flex justify-end gap-2">
          <Button ref={cancelRef} variant="ghost" onClick={() => remote.dismissHostKey()}>
            Annuler
          </Button>
          <Button
            variant={changed ? 'danger' : 'primary'}
            onClick={() => void remote.trustAndUse(switchAfter)}
            data-testid="host-key-trust"
          >
            {changed ? 'Accepter la nouvelle clé' : 'Faire confiance et se connecter'}
          </Button>
        </div>
      </div>
    </div>
  );
}
