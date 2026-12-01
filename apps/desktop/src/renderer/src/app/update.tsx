import type { UpdateState } from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useEffect, useState } from 'react';

/** État de la mise à jour automatique (diffusé par le processus principal) ; `unsupported` hors Windows installé. */
export function useUpdateState(): UpdateState {
  const [state, setState] = useState<UpdateState>({ state: 'unsupported' });
  useEffect(() => {
    const api = window.lumio.update;
    if (!api) return;
    void api.state().then(setState, () => undefined);
    return api.onState(setState);
  }, []);
  return state;
}

/** Texte lisible de l'état (Réglages). */
export function updateLabel(s: UpdateState): string {
  switch (s.state) {
    case 'unsupported':
      return 'Mises à jour automatiques actives dans l’application installée (Windows).';
    case 'idle':
      return s.checkedAt
        ? `À jour · vérifié à ${new Date(s.checkedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
        : 'Vérification en attente.';
    case 'checking':
      return 'Recherche en cours…';
    case 'downloading':
      return `Téléchargement de la v${s.version} · ${s.percent} %`;
    case 'ready':
      return `La v${s.version} est prête : redémarre pour l’installer.`;
    case 'error':
      return `Recherche impossible (${s.message}). Nouvelle tentative automatique.`;
  }
}

/** Bandeau discret en haut de l'app : téléchargement en cours, puis « Redémarrer » quand la version est prête. */
export function UpdateBanner() {
  const s = useUpdateState();
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (s.state === 'downloading' && dismissed !== s.version)
    return (
      <div
        role="status"
        data-testid="update-downloading"
        className="flex items-center gap-3 border-b border-line bg-panel-2 px-4 py-1.5 text-xs text-fg-2"
      >
        <span>Téléchargement de Lumio {s.version}…</span>
        <span className="h-1.5 w-40 overflow-hidden rounded-full bg-panel-3">
          <span
            className="block h-full bg-accent transition-[width]"
            style={{ width: `${s.percent}%` }}
          />
        </span>
        <span>{s.percent} %</span>
      </div>
    );
  if (s.state === 'ready' && dismissed !== s.version)
    return (
      <div
        role="status"
        data-testid="update-ready"
        className="flex items-center gap-3 border-b border-accent/40 bg-accent/10 px-4 py-1.5 text-xs"
      >
        <span className="font-medium">Lumio {s.version} est prête.</span>
        <span className="text-fg-2">Elle sera aussi installée à la fermeture.</span>
        <Button
          className="ml-auto h-7 px-3 text-xs"
          onClick={() => void window.lumio.update.install()}
        >
          Redémarrer maintenant
        </Button>
        <Button
          variant="ghost"
          className="h-7 px-3 text-xs"
          onClick={() => setDismissed(s.version)}
        >
          Plus tard
        </Button>
      </div>
    );
  return null;
}
