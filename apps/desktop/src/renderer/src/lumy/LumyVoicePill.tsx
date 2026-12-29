import { useRuntime, useVoice } from '../chat/runtime';
import type { Route } from '../router';
import { IconClose } from '../shell/icons';

/** Micro de Lumy resté ouvert hors de son onglet (elle a navigué elle-même) : visible et coupable partout. */
export function LumyVoicePill({ route }: { route: Route }) {
  const { voice } = useRuntime();
  const active = useVoice((s) => s.lumyVoiceActive);
  const phase = useVoice((s) => s.phase);
  const muted = useVoice((s) => s.muted);
  if (!active || route === 'lumy') return null;
  const label =
    phase === 'speaking'
      ? 'Lumy parle'
      : phase === 'thinking' || phase === 'transcribing'
        ? 'Lumy réfléchit'
        : muted || phase === 'idle'
          ? 'Voix de Lumy active'
          : 'Lumy écoute';
  return (
    <div
      data-testid="lumy-voice-pill"
      className="fixed bottom-20 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-strong bg-panel py-1.5 pr-2 pl-3 text-xs shadow-[var(--shadow-pop)] md:bottom-4"
    >
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-accent" />
      <span role="status">{label}</span>
      <button
        type="button"
        aria-label="Arrêter la voix de Lumy"
        className="shrink-0 text-fg-2 hover:text-fg"
        onClick={() => voice.stopLumyVoice()}
      >
        <IconClose />
      </button>
    </div>
  );
}
