import type { AppSettings, Provider, ProviderStatus } from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useState } from 'react';
import { ProviderLogo } from './BrandLogo';
import { enabledProviderList, PROVIDER_INFO } from './providers-ui';

/** Fournisseurs vers lesquels continuer : activés, connectés, et différents de celui qui est à sa limite. */
export function relayTargets(
  from: Provider,
  settings: AppSettings,
  providers: readonly ProviderStatus[],
): Provider[] {
  return enabledProviderList(settings, providers).filter(
    (p) => p !== from && providers.find((s) => s.provider === p)?.state === 'ok',
  );
}

/** Boutons « Continuer avec… » affichés sous l'erreur de limite d'usage. */
export function RelayActions({
  targets,
  onRelay,
}: {
  targets: readonly Provider[];
  onRelay: (provider: Provider) => Promise<unknown>;
}) {
  const [pending, setPending] = useState<Provider | null>(null);
  if (targets.length === 0) return null;
  return (
    <div className="mt-3" data-testid="quota-relay-actions">
      <p className="text-xs text-fg-2">
        Continuer maintenant avec un autre abonnement (un résumé de la conversation et ta dernière
        demande lui sont envoyés) :
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {targets.map((p) => (
          <Button
            key={p}
            size="sm"
            variant="ghost"
            disabled={pending !== null}
            data-testid={`quota-relay-${p}`}
            onClick={() => {
              setPending(p);
              void onRelay(p).finally(() => setPending(null));
            }}
          >
            <ProviderLogo provider={p} className="size-3.5" />
            {pending === p ? 'Passage de relais…' : PROVIDER_INFO[p].short}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** Chaîne de relais de la file Kanban : un clic ajoute à la suite ou retire ; le numéro donne l'ordre d'essai. */
export function QuotaRelayEditor({
  value,
  candidates,
  onChange,
}: {
  value: readonly Provider[];
  candidates: readonly Provider[];
  onChange: (next: Provider[]) => void;
}) {
  return (
    <div role="group" aria-label="Relais entre abonnements" className="flex max-w-sm flex-wrap gap-2">
      {candidates.map((p) => {
        const rank = value.indexOf(p);
        const on = rank >= 0;
        return (
          <button
            key={p}
            type="button"
            aria-pressed={on}
            data-testid={`relay-provider-${p}`}
            onClick={() => onChange(on ? value.filter((x) => x !== p) : [...value, p])}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition max-md:min-h-9 ${
              on
                ? 'border-accent bg-accent/15 text-accent'
                : 'border-line bg-panel-2 text-fg-2 hover:text-fg'
            }`}
          >
            {on && <span aria-hidden>{rank + 1}.</span>}
            <ProviderLogo provider={p} className="size-3.5" />
            {PROVIDER_INFO[p].short}
          </button>
        );
      })}
    </div>
  );
}
