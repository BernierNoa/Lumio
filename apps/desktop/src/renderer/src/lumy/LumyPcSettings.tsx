import { Toggle } from '../agents/AgentsView';
import { useChat, useRuntime } from '../chat/runtime';

/** Coupe-circuit du contrôle du PC : Lumy ne peut pas le modifier elle-même. */
export function LumyPcSettings() {
  const { app } = useRuntime();
  const enabled = useChat((s) => s.settings.lumyPcControl);
  return (
    <Toggle
      checked={enabled}
      testId="lumy-pc-control"
      label="Laisser Lumy agir sur ce PC"
      hint="Application Windows seulement. Ton niveau d’autonomie s’applique : hors mode autonome, taper au clavier, lire le presse-papiers, ouvrir un programme inconnu, mettre en veille ou éteindre demandent ton accord."
      onChange={(v) => void app.updateSettings({ lumyPcControl: v })}
    />
  );
}
