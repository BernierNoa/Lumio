import type { LumyApproval, LumyStatusSummary } from '@lumio/protocol';
import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useChat, useRuntime, useVoice } from '../chat/runtime';
import { navigate, type Route } from '../router';
import { IconClose, IconMic } from '../shell/icons';
import { useIsMobile } from '../shell/mobile';
import type { VoicePhase } from '../voice/voice-controller';
import { useLumy } from './hooks';
import { LumyOrb } from './LumyOrb';
import { resolvePresenceMode } from './LumyPresenceCore';
import { errText } from './lumy-shared';

const STORAGE_KEY = 'lumio.lumyOrbY';
const MIN_Y = 0.1;
const MAX_Y = 0.85;
const DEFAULT_Y = 0.6;
const DRAG_THRESHOLD_PX = 5;
const KEY_STEP = 0.05;
const REPLY_TAIL_MAX = 240;

const clampY = (value: number) => Math.min(MAX_Y, Math.max(MIN_Y, value));

/** Fraction verticale mémorisée de l'orbe ; toute valeur absente, illisible ou hors bornes retombe au défaut. */
function readOrbY(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_Y;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < MIN_Y || value > MAX_Y) return DEFAULT_Y;
    return value;
  } catch {
    return DEFAULT_Y;
  }
}

function saveOrbY(value: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(value));
  } catch {
    /* Stockage indisponible : la position reste valable pour la session. */
  }
}

function tail(text: string, max = REPLY_TAIL_MAX): string {
  const clean = text.trim();
  return clean.length > max ? `…${clean.slice(-max)}` : clean;
}

function voiceLabel(phase: VoicePhase, muted: boolean, ptt: boolean, pressed: boolean): string {
  if (ptt && pressed) return 'Je t’écoute… clique pour envoyer';
  if (ptt && (phase === 'idle' || phase === 'listening')) return 'Clique pour parler';
  if (muted || phase === 'idle' || phase === 'error') return 'Micro coupé';
  if (phase === 'listening') return 'Je t’écoute…';
  if (phase === 'transcribing') return 'Transcription…';
  if (phase === 'thinking') return 'Réfléchit…';
  return 'Parle…';
}

function pendingApprovalOf(approvals: readonly LumyApproval[] | undefined): LumyApproval | null {
  return approvals?.find((a) => a.status === 'pending') ?? null;
}

/**
 * Orbe flottante globale de Lumy : collée au bord droit, déplaçable verticalement, elle permet de lui parler
 * ou de l'interrompre depuis n'importe quel écran. Un micro ouvert reste toujours visible et coupable.
 */
export function LumyFloatingOrb({ route }: { route: Route }) {
  const { lumy, voice, controller } = useRuntime();
  const snapshotLoaded = useLumy((s) => s.snapshot !== null);
  const profile = useLumy((s) => s.snapshot?.profile);
  const status = useLumy((s) => s.snapshot?.status);
  const approvals = useLumy((s) => s.snapshot?.approvals);
  const showBySetting = useChat((s) => s.settings.lumyPresence.floatingOrb);

  const voiceActive = useVoice((s) => s.lumyVoiceActive);
  const phase = useVoice((s) => s.phase);
  const muted = useVoice((s) => s.muted);
  const pttPressed = useVoice((s) => s.pttPressed);
  const woken = useVoice((s) => s.woken);
  const wakeListening = useVoice((s) => s.wakeListening);
  const ptt = useChat((s) => s.settings.voiceInputMode === 'ptt') && !woken;
  const announcement = useVoice((s) => s.announcement);
  const ask = useVoice((s) => s.ask);
  const liveTranscript = useVoice((s) => s.liveTranscript);
  const liveReply = useVoice((s) => s.liveReply);
  const voiceError = useVoice((s) => s.error);
  const isMobile = useIsMobile();

  const [orbY, setOrbY] = useState(readOrbY);
  const [clickError, setClickError] = useState<string | null>(null);
  const [dismissedApprovalId, setDismissedApprovalId] = useState<string | null>(null);
  const orbYRef = useRef(orbY);
  const suppressClickRef = useRef(false);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startFrac: number;
    moved: boolean;
  } | null>(null);

  if ((route === 'lumy' && ask === null) || !snapshotLoaded || !profile || !status) return null;

  const showOrb = showBySetting || voiceActive || wakeListening || announcement !== null || ask !== null;
  if (!showOrb) return null;

  const mode = resolvePresenceMode(status, phase);
  const orbStatus: LumyStatusSummary =
    mode === 'waiting_approval' ? 'waiting_approval' : mode === 'idle' ? 'idle' : 'working';
  const name = profile.name;
  const busy = phase === 'speaking' || phase === 'thinking' || phase === 'transcribing';
  const ariaLabel =
    ask && !busy
      ? `Répondre à ${name}`
      : pttPressed
        ? `Envoyer à ${name}`
        : busy
          ? `Interrompre ${name}`
          : voiceActive && phase === 'listening' && !ptt
            ? 'Arrêter l’écoute'
            : `Parler à ${name}`;

  const pendingApproval = pendingApprovalOf(approvals);
  const visibleApproval =
    pendingApproval && pendingApproval.id !== dismissedApprovalId ? pendingApproval : null;
  const errorText = clickError ?? (voiceActive || ask ? voiceError : null);
  const transcript = voiceActive ? liveTranscript.trim() : '';
  const reply = voiceActive ? tail(liveReply) : '';
  const showApproval = visibleApproval !== null && ask === null;
  const hasBubble =
    voiceActive || announcement !== null || errorText !== null || showApproval || ask !== null;
  const approvalOnly =
    showApproval && !voiceActive && announcement === null && errorText === null;
  const askHelp = ask
    ? ask.listening
      ? ask.canApprove
        ? 'Je t’écoute : oui ou non ?'
        : 'Je t’écoute : dis non, ou réponds à l’écran.'
      : ask.canApprove
        ? 'Clique sur l’orbe pour répondre à la voix.'
        : 'À valider à l’écran.'
    : null;

  const applyY = (next: number) => {
    const clamped = clampY(next);
    orbYRef.current = clamped;
    setOrbY(clamped);
    return clamped;
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    suppressClickRef.current = false;
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startFrac: orbYRef.current,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* Capture non supportée (environnements de test) : les événements remontent quand même. */
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.abs(dy) <= DRAG_THRESHOLD_PX) return;
    drag.moved = true;
    suppressClickRef.current = true;
    const height = window.innerHeight || 1;
    applyY(drag.startFrac + dy / height);
  };

  const finishDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* Capture déjà relâchée. */
    }
    dragRef.current = null;
    if (drag.moved) saveOrbY(orbYRef.current);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const next = applyY(orbYRef.current + (e.key === 'ArrowUp' ? -KEY_STEP : KEY_STEP));
    saveOrbY(next);
  };

  const onOrbClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    setClickError(null);
    void (async () => {
      try {
        const id = profile.mainSessionId ?? (await lumy.mainSessionId());
        voice.toggleLumyVoice(id, {
          model: profile.model ?? '',
          provider: profile.provider,
          effort: profile.effort,
        });
      } catch (e) {
        setClickError(errText(e));
      }
    })();
  };

  return (
    <div
      data-testid="lumy-floating-orb"
      data-mode={mode}
      className="fixed right-0 z-30 flex -translate-y-1/2 items-center gap-2"
      style={{
        top: isMobile
          ? `min(${orbY * 100}%, calc(100% - 7rem - env(safe-area-inset-bottom)))`
          : `min(${orbY * 100}%, calc(100% - 5rem))`,
      }}
    >
      {hasBubble && (
        <div className="flex max-w-[18rem] flex-col gap-2 rounded-2xl border border-line-strong bg-panel/95 p-3 text-xs shadow-[var(--shadow-pop)] backdrop-blur-md max-md:max-w-[calc(100vw-4.5rem)]">
          <div role="status" className="space-y-1.5">
            {voiceActive && ask === null && (
              <p className="font-medium text-fg">{voiceLabel(phase, muted, ptt, pttPressed)}</p>
            )}
            {ask && (
              <>
                <p className="max-h-40 overflow-y-auto break-words text-fg">{ask.text}</p>
                {askHelp && <p className="text-fg-2">{askHelp}</p>}
              </>
            )}
            {ask === null && announcement !== null && (
              <p className="line-clamp-3 break-words text-fg">{announcement}</p>
            )}
            {transcript && <p className="line-clamp-2 break-words text-fg-2">{transcript}</p>}
            {reply && <p className="line-clamp-3 break-words text-fg-2">{reply}</p>}
            {errorText !== null && <p className="break-words text-warn">{errorText}</p>}
            {showApproval && visibleApproval && (
              <div>
                <p className="font-medium text-warn">Confirmation requise</p>
                <p className="line-clamp-2 text-fg">{visibleApproval.title}</p>
              </div>
            )}
          </div>
          <div className="flex items-center justify-end gap-2">
            {ask && (
              <>
                {ask.canApprove && (
                  <button
                    type="button"
                    onClick={() => void voice.answerAsk('approved')}
                    className="rounded-lg bg-accent px-3 py-1 font-medium text-ink max-md:min-h-10 max-md:px-3"
                  >
                    Oui
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void voice.answerAsk('rejected')}
                  className="rounded-lg border border-line-strong px-3 py-1 font-medium text-fg hover:bg-panel-3 max-md:min-h-10 max-md:px-3"
                >
                  Non
                </button>
              </>
            )}
            {ask && ask.sessionId !== null ? (
              <button
                type="button"
                onClick={() => {
                  const sessionId = ask.sessionId;
                  navigate('code');
                  if (sessionId !== null) void controller.selectCode(sessionId);
                }}
                className="rounded-lg px-2 py-1 font-medium text-accent hover:bg-panel-3 max-md:min-h-10 max-md:px-3"
              >
                Voir la session
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate('lumy')}
                className="rounded-lg px-2 py-1 font-medium text-accent hover:bg-panel-3 max-md:min-h-10 max-md:px-3"
              >
                Ouvrir Lumy
              </button>
            )}
            {voiceActive && (
              <button
                type="button"
                aria-label="Arrêter la voix de Lumy"
                onClick={() => voice.stopLumyVoice()}
                className="shrink-0 rounded-lg p-1 text-fg-2 hover:bg-panel-3 hover:text-fg max-md:grid max-md:size-10 max-md:place-items-center"
              >
                <IconClose />
              </button>
            )}
            {approvalOnly && visibleApproval && (
              <button
                type="button"
                aria-label="Masquer la confirmation"
                onClick={() => setDismissedApprovalId(visibleApproval.id)}
                className="shrink-0 rounded-lg p-1 text-fg-2 hover:bg-panel-3 hover:text-fg max-md:grid max-md:size-10 max-md:place-items-center"
              >
                <IconClose />
              </button>
            )}
          </div>
        </div>
      )}
      <button
        type="button"
        aria-label={ariaLabel}
        className="relative grid size-11 shrink-0 touch-none place-items-center rounded-full border border-line-strong bg-panel/90 shadow-[var(--shadow-pop)] backdrop-blur-md focus-visible:outline-2 focus-visible:outline-accent"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={onOrbClick}
        onKeyDown={onKeyDown}
        onDragStart={(e) => e.preventDefault()}
      >
        {(mode === 'listening' || mode === 'speaking') && (
          <span
            aria-hidden
            className="lumy-ping pointer-events-none absolute inset-0 rounded-full border border-accent/35"
          />
        )}
        <LumyOrb style={profile.orbStyle} status={orbStatus} size="md" showDot={false} />
        {wakeListening && (
          <span
            data-testid="lumy-wake-indicator"
            title="Micro ouvert : dis « Hey Lumy »"
            className="absolute -bottom-0.5 -left-0.5 grid size-4 place-items-center rounded-full border border-line-strong bg-panel text-accent [&_svg]:size-2.5"
          >
            <IconMic />
          </span>
        )}
      </button>
    </div>
  );
}
