import type { VoiceInputMode } from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useEffect } from 'react';
import { useChat, useRuntime, useVoice } from '../chat/runtime';
import { IconMic, IconMicOff, IconStop, IconX } from '../shell/icons';

const PHASE_LABEL: Record<string, string> = {
  idle: 'En pause',
  listening: 'Je t’écoute…',
  transcribing: 'Transcription…',
  thinking: 'Lumio réfléchit…',
  speaking: 'Lumio parle…',
  error: 'Erreur micro / voix',
};

/**
 * Vue dédiée au Chat Vocal direct : orbe néon réactif, sous-titres temps réel,
 * sélecteur de voix à la volée, mode mains-libres (VAD) ou Push-to-Talk (Espace) et barge-in.
 */
export function VoiceChatOverlay() {
  const { app, voice } = useRuntime();
  const settings = useChat((s) => s.settings);
  const open = useVoice((s) => s.voiceChatOpen);
  const phase = useVoice((s) => s.phase);
  const muted = useVoice((s) => s.muted);
  const pttPressed = useVoice((s) => s.pttPressed);
  const level = useVoice((s) => s.level);
  const liveTranscript = useVoice((s) => s.liveTranscript);
  const liveReply = useVoice((s) => s.liveReply);
  const status = useVoice((s) => s.status);
  const systemVoices = useVoice((s) => s.systemVoices);
  const error = useVoice((s) => s.error);

  // Raccourcis clavier dans le Chat vocal : Échap ferme, Espace parle (PTT) ou interrompt.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        voice.closeVoiceChat();
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        if (settings.voiceInputMode === 'ptt') {
          void voice.startPtt();
        } else if (phase === 'speaking' || phase === 'thinking') {
          voice.interrupt();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && settings.voiceInputMode === 'ptt') {
        e.preventDefault();
        void voice.stopPtt();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [open, settings.voiceInputMode, phase, voice]);

  if (!open) return null;

  const orbScale = 1 + Math.min(0.32, level * 0.45);
  const piperVoices = status?.voices ?? [];

  return (
    <div
      data-testid="voice-chat-overlay"
      role="dialog"
      aria-label="Chat vocal Lumio"
      className="absolute inset-0 z-30 flex flex-col justify-between bg-bg/95 px-6 py-5 backdrop-blur-md max-md:px-4 max-md:py-4 max-md:pt-[calc(1rem+env(safe-area-inset-top))] max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
    >
      {/* Barre supérieure : sélecteur de voix rapide + mode + fermeture */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="size-2.5 rounded-full bg-accent" />
          <span className="text-sm font-semibold text-fg">Chat vocal</span>
          <span className="rounded-full border border-line bg-panel px-2 py-0.5 text-[11px] text-fg-2">
            100 % local
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Voix de Lumio"
            data-testid="voice-overlay-select"
            value={settings.voiceId}
            onChange={(e) => void app.updateSettings({ voiceId: e.target.value })}
            className="h-8 max-w-full rounded-lg border border-line bg-panel px-2.5 text-xs text-fg max-md:min-h-11"
          >
            <optgroup label="Voix neurales locales (Piper)">
              {piperVoices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.locale}){v.installed ? '' : ' — non téléchargée'}
                </option>
              ))}
            </optgroup>
            {systemVoices.length > 0 && (
              <optgroup label="Voix système">
                {systemVoices.map((sv) => (
                  <option key={sv.id} value={sv.id}>
                    {sv.name} ({sv.lang})
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <select
            aria-label="Mode de prise de parole"
            value={settings.voiceInputMode}
            onChange={(e) =>
              void app.updateSettings({ voiceInputMode: e.target.value as VoiceInputMode })
            }
            className="h-8 rounded-lg border border-line bg-panel px-2.5 text-xs text-fg max-md:min-h-11"
          >
            <option value="vad">Mains-libres</option>
            <option value="ptt">Appuyer pour parler</option>
          </select>

          <Button
            variant="ghost"
            className="h-8 px-2.5 text-xs max-md:min-h-11"
            aria-label="Fermer le chat vocal"
            data-testid="voice-overlay-close"
            onClick={() => voice.closeVoiceChat()}
          >
            <IconX /> Quitter
          </Button>
        </div>
      </div>

      {/* Zone centrale : orbe réactif + sous-titres */}
      <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-6 text-center">
        <div className="relative flex size-44 items-center justify-center">
          <div
            aria-hidden
            style={{ transform: `scale(${orbScale.toFixed(3)})` }}
            className={`absolute inset-4 rounded-full border border-accent/25 bg-accent/8 transition-transform duration-100 ${
              phase === 'speaking' || phase === 'thinking' ? 'animate-pulse' : ''
            }`}
          />
          <div
            aria-hidden
            style={{ transform: `scale(${(1 + level * 0.2).toFixed(3)})` }}
            className={`relative flex size-28 items-center justify-center rounded-full border-2 bg-panel shadow-[var(--shadow-card)] transition-transform duration-100 ${
              muted
                ? 'border-line text-fg-2'
                : phase === 'speaking'
                  ? 'border-accent text-accent'
                  : 'border-accent/70 text-fg'
            }`}
          >
            {muted ? <IconMicOff /> : <IconMic />}
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-base font-semibold text-fg" data-testid="voice-phase-label">
            {muted ? 'Micro coupé' : (PHASE_LABEL[phase] ?? 'Prêt')}
          </div>
          <p className="text-xs text-fg-2">
            {settings.voiceInputMode === 'ptt'
              ? 'Maintiens Espace ou le bouton micro pour parler.'
              : 'Parle naturellement — parle à tout moment pour interrompre Lumio.'}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="w-full rounded-xl border border-danger/40 bg-danger/10 px-4 py-2 text-xs text-danger"
          >
            {error}
          </div>
        )}

        {(liveTranscript || liveReply) && (
          <div className="w-full space-y-2 rounded-2xl border border-line bg-panel p-4 text-left">
            {liveTranscript && (
              <p className="text-xs text-fg-2">
                <span className="font-medium text-fg">Toi : </span>
                {liveTranscript}
              </p>
            )}
            {liveReply && (
              <p className="max-h-32 overflow-y-auto text-sm leading-relaxed text-fg">
                {liveReply}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Contrôles inférieurs */}
      <div className="flex items-center justify-center gap-3 pb-2 max-md:flex-wrap">
        {settings.voiceInputMode === 'ptt' ? (
          <Button
            variant="send"
            data-testid="voice-ptt-btn"
            onPointerDown={() => void voice.startPtt()}
            onPointerUp={() => void voice.stopPtt()}
            onPointerCancel={() => pttPressed && void voice.stopPtt()}
            onPointerLeave={() => pttPressed && void voice.stopPtt()}
            className="h-11 touch-none px-5 text-sm select-none"
          >
            <IconMic />
            {pttPressed ? 'Relâche pour envoyer…' : 'Maintenir pour parler'}
          </Button>
        ) : (
          <Button
            variant={muted ? 'ghost' : 'primary'}
            data-testid="voice-mute-btn"
            onClick={() => voice.toggleMute()}
            className="h-11 px-5 text-sm"
          >
            {muted ? <IconMicOff /> : <IconMic />}
            {muted ? 'Réactiver le micro' : 'Couper le micro'}
          </Button>
        )}

        {(phase === 'speaking' || phase === 'thinking') && (
          <Button
            variant="ghost"
            data-testid="voice-interrupt-btn"
            onClick={() => voice.interrupt()}
            className="h-11 border-danger/60 px-4 text-sm text-danger"
          >
            <IconStop /> Interrompre
          </Button>
        )}
      </div>
    </div>
  );
}
