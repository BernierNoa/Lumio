import { Button, Tabs, type TabItem } from '@lumio/ui';
import type { AgentEvent, LumyApproval, LumyStageAction, LumyStatusSummary, LumyTask } from '@lumio/protocol';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../agents/AgentsView';
import { StatusBanners } from '../chat/ChatView';
import { ConversationView } from '../chat/ConversationView';
import { useChat, useRuntime, useVoice } from '../chat/runtime';
import { CodeConversation } from '../code/CodeConversation';
import {
  IconChat,
  IconCheck,
  IconClose,
  IconKanban,
  IconMic,
  IconMicOff,
  IconEye,
  IconPlay,
  IconSend,
  IconSettings,
  IconSparkles,
  IconStop,
} from '../shell/icons';
import { navigate } from '../router';
import { LumyActivityTab, MissionForm } from './LumyActivityTab';
import { LumyOrb } from './LumyOrb';
import { LumyPresenceCore, resolvePresenceMode } from './LumyPresenceCore';
import { LumyRoutinesTab } from './LumyRoutinesTab';
import { LumySettingsTab } from './LumySettingsTab';
import { LumySpacesTab } from './LumySpacesTab';
import { LumyStage } from './LumyStage';
import { LumyStageMenu } from './LumyStageMenu';
import { CaptureCancelled, canCaptureScreen, captureScreen } from './screen-capture';
import { useLumy } from './hooks';
import { errText } from './lumy-shared';

type DrawerKind = 'transcript' | 'hub' | 'settings' | null;
type HubTab = 'activity' | 'routines' | 'spaces';

const TOOL_LABELS: Record<string, string> = {
  lumy_stage_present: 'Création de la projection en direct…',
  lumy_stage_update: 'Mise à jour de la projection…',
  lumy_stage_live: 'Lecture des données en direct…',
  lumy_look_at_screen: 'Attend de voir ton écran…',
  lumy_stage_clear: 'Fermeture de la projection…',
  lumio_get_telemetry: 'Lecture de la télémétrie…',
  lumio_list_projects: 'Inspection des projets…',
  lumio_git_status: 'Analyse Git…',
  lumio_git_diff: 'Lecture du diff Git…',
  lumio_git_log: 'Historique Git…',
  lumio_kanban_list: 'Consultation du Kanban…',
  lumio_kanban_supervisor: 'Point sur le Kanban…',
  lumio_search_history: 'Recherche dans l’historique…',
  lumio_navigate: 'Navigation dans Lumio…',
};

function friendlyToolName(raw: string): string {
  const short = raw.replace(/^mcp__[^_]+__/, '');
  if (TOOL_LABELS[short]) return TOOL_LABELS[short]!;
  if (short.startsWith('browser_')) return 'Navigation web en cours…';
  if (short.includes('memory') || short === 'recall' || short === 'remember')
    return 'Accès à la mémoire…';
  if (short.includes('workflow')) return 'Pilotage des workflows…';
  if (short.includes('agent')) return 'Coordination des agents…';
  if (short.includes('artifact')) return 'Préparation d’un artéfact…';
  if (short.includes('subagent') || short.includes('worker')) return 'Orchestration multi-modèles…';
  if (short === 'Bash' || short.includes('terminal')) return 'Exécution dans le terminal…';
  if (short === 'Read' || short === 'Glob' || short === 'Grep') return 'Lecture des fichiers…';
  if (short === 'Edit' || short === 'Write') return 'Modification de fichiers…';
  if (short === 'WebSearch' || short === 'WebFetch') return 'Recherche sur le web…';
  return `Outil : ${short}…`;
}

/** Extrait la dernière phrase utilisateur, la réponse courante (streamée ou complète) et l'outil actif. */
function extractLiveFeed(events: readonly AgentEvent[] | undefined): {
  lastUser: string;
  lastAssistant: string;
  activeTool: string | null;
} {
  if (!events?.length) return { lastUser: '', lastAssistant: '', activeTool: null };
  let lastUser = '';
  let lastAssistant = '';
  let deltaAcc = '';
  let deltaMsgId = '';
  const openTools = new Map<string, string>();

  for (const ev of events) {
    if (ev.type === 'message.user') {
      lastUser = ev.text;
      lastAssistant = '';
      deltaAcc = '';
      deltaMsgId = '';
      openTools.clear();
    } else if (ev.type === 'message.delta') {
      if (ev.messageId !== deltaMsgId) {
        deltaMsgId = ev.messageId;
        deltaAcc = ev.text;
      } else {
        deltaAcc += ev.text;
      }
      lastAssistant = deltaAcc;
    } else if (ev.type === 'message.completed') {
      lastAssistant = ev.text;
      deltaAcc = '';
    } else if (ev.type === 'tool.call') {
      openTools.set(ev.id, ev.name);
    } else if (ev.type === 'tool.result') {
      openTools.delete(ev.id);
    } else if (ev.type === 'turn.completed') {
      openTools.clear();
    }
  }
  const latestTool = [...openTools.values()].at(-1) ?? null;
  return {
    lastUser,
    lastAssistant,
    activeTool: latestTool ? friendlyToolName(latestTool) : null,
  };
}

function auraStyle(status: LumyStatusSummary, active: boolean): string {
  const token = status === 'waiting_approval' ? 'var(--color-warn)' : 'var(--accent)';
  const pct = active ? 16 : 9;
  return `radial-gradient(circle 420px at 50% 45%, color-mix(in srgb, ${token} ${pct}%, transparent), transparent 72%)`;
}

function FloatingApprovalCard({
  approval,
  onDecide,
}: {
  approval: LumyApproval;
  onDecide: (decision: 'approved' | 'rejected') => void;
}) {
  return (
    <div
      role="alert"
      data-testid="lumy-floating-approval"
      className="lumio-pop w-full max-w-md rounded-2xl border border-warn/45 bg-panel/95 p-3.5 text-left shadow-[var(--shadow-pop)] backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-warn">Validation requise</span>
        <span className="font-mono text-[10px] text-fg-muted uppercase">{approval.riskLevel}</span>
      </div>
      <p className="mt-1 text-sm font-medium text-fg">{approval.title}</p>
      <p className="mt-0.5 line-clamp-2 text-xs text-fg-2">{approval.action}</p>
      <div className="mt-3 flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={() => onDecide('rejected')}>
          Refuser
        </Button>
        <Button size="sm" onClick={() => onDecide('approved')}>
          <IconCheck /> Approuver
        </Button>
      </div>
    </div>
  );
}

function SlideDrawer({
  title,
  testId,
  onClose,
  wide = false,
  children,
}: {
  title: string;
  testId: string;
  onClose: () => void;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-[60] flex justify-end bg-bg/65 backdrop-blur-[3px] lumio-fade"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
        className={`lumy-drawer-in flex h-full w-full flex-col border-l border-line-strong bg-bg shadow-[var(--shadow-pop)] max-md:max-w-none max-md:border-l-0 ${
          wide ? 'max-w-3xl' : 'max-w-2xl'
        }`}
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3 max-md:pt-[calc(0.75rem+env(safe-area-inset-top))]">
          <h2 className="truncate text-sm font-semibold text-fg">{title}</h2>
          <button
            type="button"
            aria-label={`Fermer ${title}`}
            onClick={onClose}
            className="grid size-9 shrink-0 place-items-center rounded-lg text-fg-2 transition hover:bg-panel-2 hover:text-fg max-md:size-10 pointer-coarse:size-10"
          >
            <IconClose />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden max-md:pb-[env(safe-area-inset-bottom)]">{children}</div>
      </div>
    </div>
  );
}

function TaskDrawer({ task, onClose }: { task: LumyTask; onClose: () => void }) {
  const session = useChat((s) => (task.sessionId ? s.sessions[task.sessionId] : undefined));
  const profile = useLumy((s) => s.snapshot?.profile);
  const status = useLumy((s) => s.snapshot?.status ?? 'idle');
  const identity = useMemo(
    () =>
      profile
        ? {
            name: profile.name,
            avatar: <LumyOrb style={profile.orbStyle} status={status} size="xs" showDot={false} />,
            thinkingLabel: `${profile.name} réfléchit…`,
          }
        : undefined,
    [profile, status],
  );

  return (
    <SlideDrawer title={`Mission · ${task.title}`} testId="lumy-task-drawer" onClose={onClose} wide>
      <div className="flex min-h-0 flex-1 flex-col">
        {session?.projectId ? (
          <CodeConversation sessionId={task.sessionId} embedded identity={identity} />
        ) : (
          <ConversationView embedded identity={identity} />
        )}
      </div>
    </SlideDrawer>
  );
}

/**
 * Lumy — Interface J.A.R.V.I.S. pure :
 * uniquement l'icône vivante de Lumy (selon `profile.orbStyle`) qui écoute, parle et projette
 * des animations interactives en direct devant toi avec accès intégral à tous les outils de Lumio.
 */
export function LumyView() {
  const rt = useRuntime();
  const { lumy, voice } = rt;
  const loaded = useLumy((s) => s.loaded);
  const snapshot = useLumy((s) => s.snapshot);
  const settings = useChat((s) => s.settings);

  const voiceActive = useVoice((s) => s.lumyVoiceActive);
  const voicePhase = useVoice((s) => s.phase);
  const voiceMuted = useVoice((s) => s.muted);
  const voicePtt = useVoice((s) => s.pttPressed);
  const audioLevel = useVoice((s) => s.level);
  const voiceTranscript = useVoice((s) => s.liveTranscript);
  const voiceReply = useVoice((s) => s.liveReply);
  const voiceError = useVoice((s) => s.error);
  const wakeListening = useVoice((s) => s.wakeListening);
  const pttMode = useVoice((s) => !s.woken) && settings.voiceInputMode === 'ptt';

  const [mainId, setMainId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<DrawerKind>(null);
  const [hubTab, setHubTab] = useState<HubTab>('activity');
  const [inspect, setInspect] = useState<LumyTask | null>(null);
  const [mission, setMission] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showing, setShowing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!loaded) return;
    let cancelled = false;
    lumy
      .ensureSession()
      .then((id) => {
        if (!cancelled) setMainId(id);
      })
      .catch((e: unknown) => !cancelled && setError(errText(e)));
    return () => {
      cancelled = true;
    };
  }, [loaded, lumy]);

  const sessionId = mainId ?? snapshot?.profile.mainSessionId ?? null;
  const session = useChat((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const sessionEvents = useChat((s) => (sessionId ? s.events[sessionId] : undefined));
  const feed = useMemo(() => extractLiveFeed(sessionEvents), [sessionEvents]);

  const isBusy =
    session?.status === 'working' ||
    session?.status === 'waiting' ||
    voicePhase === 'thinking' ||
    voicePhase === 'transcribing';
  const isSpeaking = voicePhase === 'speaking';
  const stage = snapshot?.stage ?? null;

  const sendMessage = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean || !sessionId) return;
      setError(null);
      setDraft('');
      void rt.controller
        .sendCode(sessionId, clean, [], [], voiceActive)
        .catch((e: unknown) => setError(errText(e)));
    },
    [rt.controller, sessionId, voiceActive],
  );

  /** Montre une fenêtre à Lumy : une seule image, jointe au message écrit (ou à une question par défaut). */
  const showScreen = useCallback(async () => {
    if (!sessionId || showing) return;
    setError(null);
    setShowing(true);
    try {
      const { blob, mediaType } = await captureScreen();
      const file = new File([blob], 'ecran.jpg', { type: mediaType });
      const media = await rt.controller.uploadMedia(file, file.name, mediaType);
      const text = draft.trim() || 'Regarde mon écran et dis-moi ce que tu en penses.';
      if (await rt.controller.sendCode(sessionId, text, [], [media.id], voiceActive)) setDraft('');
    } catch (e) {
      if (!(e instanceof CaptureCancelled)) setError(errText(e));
    } finally {
      setShowing(false);
    }
  }, [draft, rt.controller, sessionId, showing, voiceActive]);

  const onStageAction = useCallback(
    (action: LumyStageAction) => {
      if (action.type === 'message') return sendMessage(action.text);
      navigate(action.route);
      if (action.sessionId)
        void (action.route === 'code'
          ? rt.controller.selectCode(action.sessionId)
          : rt.controller.select(action.sessionId));
    },
    [rt.controller, sendMessage],
  );

  const toggleVoice = useCallback(() => {
    if (!sessionId || !snapshot) return;
    if (voice.getState().ask) return voice.toggleLumyVoice(sessionId);
    if (isSpeaking || isBusy) {
      voice.interrupt();
      return;
    }
    if (voiceActive) {
      voice.stopLumyVoice();
    } else {
      void voice.startLumyVoice(sessionId, {
        model: snapshot.profile.model ?? '',
        provider: snapshot.profile.provider,
        effort: snapshot.profile.effort,
      });
    }
  }, [sessionId, snapshot, isSpeaking, isBusy, voiceActive, voice]);

  // Raccourcis clavier J.A.R.V.I.S. : Échap ferme tiroir/projection, Espace parle/interrompt.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (inspect) {
          setInspect(null);
          return;
        }
        if (drawer) {
          setDrawer(null);
          return;
        }
        if (stage) {
          void lumy.clearStage();
          return;
        }
      }
      if (e.code === 'Space' && !e.repeat && !drawer && !inspect && !mission) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
        e.preventDefault();
        if (pttMode && !(voice.getState().ask && !voiceActive)) {
          if (!voiceActive && sessionId && snapshot) {
            void voice
              .startLumyVoice(sessionId, {
                model: snapshot.profile.model ?? '',
                provider: snapshot.profile.provider,
                effort: snapshot.profile.effort,
              })
              .then(() => voice.startPtt());
          } else {
            void voice.startPtt();
          }
        } else {
          toggleVoice();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && pttMode && voicePtt) {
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
  }, [
    drawer,
    inspect,
    mission,
    stage,
    lumy,
    pttMode,
    voiceActive,
    voicePtt,
    sessionId,
    snapshot,
    voice,
    toggleVoice,
  ]);

  const closeInspect = useCallback(() => {
    setInspect(null);
    if (sessionId) void lumy.openSession(sessionId).catch(() => undefined);
  }, [lumy, sessionId]);

  const openTask = useCallback(
    (task: LumyTask) => {
      if (!task.sessionId) return;
      setInspect(task);
      void lumy.openSession(task.sessionId).catch((e: unknown) => setError(errText(e)));
    },
    [lumy],
  );

  const identity = useMemo(
    () =>
      snapshot
        ? {
            name: snapshot.profile.name,
            avatar: (
              <LumyOrb
                style={snapshot.profile.orbStyle}
                status={snapshot.status}
                size="xs"
                showDot={false}
              />
            ),
            thinkingLabel: `${snapshot.profile.name} réfléchit…`,
          }
        : undefined,
    [snapshot],
  );

  if (!snapshot) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-bg text-sm text-fg-2">
        Réveil de Lumy…
      </div>
    );
  }

  const { profile } = snapshot;
  const attention = snapshot.pendingApprovalsCount + snapshot.unreadCount;
  const pendingApproval = snapshot.approvals.find((a) => a.status === 'pending');
  const effectiveStatus: LumyStatusSummary =
    snapshot.status === 'waiting_approval'
      ? 'waiting_approval'
      : isBusy || snapshot.status === 'working'
        ? 'working'
        : 'idle';
  const mode = resolvePresenceMode(effectiveStatus, voiceActive ? voicePhase : 'idle');

  const statusWhisper = (() => {
    if (pendingApproval) return 'Confirmation requise';
    if (feed.activeTool) return feed.activeTool;
    if (mode === 'listening') return voiceMuted ? 'Micro coupé' : 'Je t’écoute…';
    if (mode === 'transcribing') return 'Transcription…';
    if (mode === 'speaking') return `${profile.name} parle…`;
    if (mode === 'working') return `${profile.name} réfléchit…`;
    return voiceActive
      ? pttMode
        ? 'Maintiens Espace pour parler'
        : 'À l’écoute'
      : wakeListening
        ? `Micro ouvert : dis « Hey Lumy »`
        : `Clique sur ${profile.name} pour parler`;
  })();

  const spokenUser = voiceActive && voiceTranscript ? voiceTranscript : feed.lastUser;
  const spokenReply = voiceActive && voiceReply ? voiceReply : feed.lastAssistant;

  const hubTabs: TabItem[] = [
    {
      id: 'activity',
      label: 'Activité',
      icon: <IconSparkles />,
      badge: attention,
      badgeTone: snapshot.pendingApprovalsCount > 0 ? 'warn' : 'accent',
    },
    {
      id: 'routines',
      label: 'Routines',
      icon: <IconPlay />,
      badge: snapshot.routines.length,
      badgeTone: 'neutral',
    },
    {
      id: 'spaces',
      label: 'Espaces',
      icon: <IconKanban />,
      badge: snapshot.spaces.length,
      badgeTone: 'neutral',
    },
  ];

  return (
    <div
      data-testid="lumy-view"
      data-stage-active={stage ? 'true' : 'false'}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-bg"
    >
      {/* Aura atmosphérique subtile réactive à l'état vivant */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 transition-opacity duration-700"
        style={{ background: auraStyle(effectiveStatus, mode !== 'idle') }}
      />

      {/* Dock flottant ultra-discret (haut-droite) : Fil, Activité/Hub, Paramètres */}
      <div className="absolute top-3.5 right-4 z-20 flex items-center gap-1 rounded-full border border-line/80 bg-panel/75 p-1 shadow-[var(--shadow-card)] backdrop-blur-md">
        <button
          type="button"
          aria-label="Ouvrir le fil de discussion"
          title="Fil de discussion complet"
          data-testid="lumy-open-transcript"
          onClick={() => setDrawer(drawer === 'transcript' ? null : 'transcript')}
          className={`grid size-8 place-items-center rounded-full transition [&_svg]:size-4 max-md:size-10 pointer-coarse:size-10 ${
            drawer === 'transcript'
              ? 'bg-accent/18 text-accent'
              : 'text-fg-2 hover:bg-panel-3 hover:text-fg'
          }`}
        >
          <IconChat />
        </button>

        <LumyStageMenu currentId={stage?.id ?? null} onError={setError} />

        <button
          type="button"
          aria-label="Ouvrir missions, routines et espaces"
          title="Missions, routines & espaces"
          data-testid="lumy-open-hub"
          onClick={() => setDrawer(drawer === 'hub' ? null : 'hub')}
          className={`relative grid size-8 place-items-center rounded-full transition [&_svg]:size-4 max-md:size-10 pointer-coarse:size-10 ${
            drawer === 'hub'
              ? 'bg-accent/18 text-accent'
              : 'text-fg-2 hover:bg-panel-3 hover:text-fg'
          }`}
        >
          <IconSparkles />
          {attention > 0 && (
            <span
              aria-hidden
              className={`absolute top-1 right-1 size-2 rounded-full ${
                snapshot.pendingApprovalsCount > 0 ? 'bg-warn' : 'bg-accent'
              }`}
            />
          )}
        </button>

        <button
          type="button"
          aria-label="Paramètres de Lumy"
          title="Apparence, identité & garde-fous"
          data-testid="lumy-open-settings"
          onClick={() => setDrawer(drawer === 'settings' ? null : 'settings')}
          className={`grid size-8 place-items-center rounded-full transition [&_svg]:size-4 max-md:size-10 pointer-coarse:size-10 ${
            drawer === 'settings'
              ? 'bg-accent/18 text-accent'
              : 'text-fg-2 hover:bg-panel-3 hover:text-fg'
          }`}
        >
          <IconSettings />
        </button>
      </div>

      {/* Corps principal : icône pure au centre, ou projection holographique + icône en compagnon */}
      <div
        className={`relative z-10 flex min-h-0 flex-1 transition-all duration-500 max-md:pt-[calc(3.5rem+env(safe-area-inset-top))] ${
          stage
            ? 'flex-col gap-3 p-3.5 pt-14 lg:flex-row lg:gap-4 lg:p-4 lg:pt-4'
            : 'flex-col items-center justify-between px-4 pt-12 pb-6'
        }`}
      >
        {/* Scène holographique en direct (quand Lumy projette une animation/visuel) */}
        {stage && (
          <div className="flex min-h-[320px] min-w-0 flex-1 flex-col">
            <LumyStage
              stage={stage}
              onClose={() => void lumy.clearStage()}
              onStep={(step) => void lumy.setStageStep(step)}
              onSaveArtifact={async () => {
                await lumy.saveStageAsArtifact();
              }}
              onAction={onStageAction}
            />
          </div>
        )}

        {/* Colonne / Zone Présence de Lumy */}
        <div
          className={`flex flex-col items-center ${
            stage
              ? 'w-full shrink-0 justify-between gap-3 rounded-2xl border border-line/80 bg-panel/55 p-4 backdrop-blur-md lg:w-80 lg:pt-12'
              : 'my-auto w-full max-w-2xl justify-center gap-5'
          }`}
        >
          {/* L'ICÔNE VIVANTE DE LUMY (définissable dans ses params : orb, spark, prism, halo) */}
          <div className="flex flex-col items-center gap-2.5">
            <LumyPresenceCore
              style={profile.orbStyle}
              status={effectiveStatus}
              voicePhase={voiceActive ? voicePhase : 'idle'}
              audioLevel={audioLevel}
              name={profile.name}
              size={stage ? 'dock' : 'hero'}
              onClick={toggleVoice}
              ariaLabel={
                isSpeaking || isBusy
                  ? `Interrompre ${profile.name}`
                  : voiceActive
                    ? `Mettre ${profile.name} en veille`
                    : `Parler avec ${profile.name}`
              }
            />

            <p
              data-testid="lumy-status-whisper"
              className={`flex items-center justify-center text-xs font-medium tracking-wide transition-colors duration-500 ${
                pendingApproval
                  ? 'text-warn'
                  : mode === 'idle'
                    ? 'text-fg-muted'
                    : 'text-accent'
              }`}
            >
              {(mode === 'working' ||
                mode === 'listening' ||
                mode === 'speaking' ||
                mode === 'transcribing') && (
                <span aria-hidden className="lumy-eq">
                  <i />
                  <i />
                  <i />
                </span>
              )}
              <span className="truncate">{statusWhisper}</span>
            </p>
          </div>

          {/* Validation flottante sans quitter l'interface pure */}
          {pendingApproval && (
            <FloatingApprovalCard
              approval={pendingApproval}
              onDecide={(decision) => {
                void lumy
                  .decideApproval(pendingApproval.id, decision)
                  .catch((e: unknown) => setError(errText(e)));
              }}
            />
          )}

          {/* Sous-titres cinématiques en direct (apparaissent pendant l'échange) */}
          {(spokenReply || spokenUser) && (
            <div
              key={spokenUser || 'reply'}
              data-testid="lumy-subtitles"
              className={`lumy-rise w-full space-y-1.5 text-center ${
                stage ? 'max-h-44 overflow-y-auto text-left' : 'max-w-xl'
              }`}
            >
              {spokenUser && (
                <p className="truncate text-xs text-fg-muted">« {spokenUser} »</p>
              )}
              {spokenReply && (
                <button
                  type="button"
                  onClick={() => setDrawer('transcript')}
                  title="Ouvrir la réponse complète"
                  className={`block w-full rounded-xl px-3 py-1.5 text-sm leading-relaxed text-fg/92 transition hover:bg-panel/60 ${
                    stage ? 'line-clamp-6 text-left text-xs' : 'line-clamp-4 text-center'
                  }`}
                >
                  {spokenReply}
                </button>
              )}
            </div>
          )}

          {(error || voiceError) && (
            <p role="alert" className="max-w-md text-center text-xs text-danger">
              {error ?? voiceError}
            </p>
          )}

          {/* Barre de commande vocale / écrite discrète intégrée dans la colonne quand la scène est active */}
          {stage && (
            <WhisperBar
              name={profile.name}
              draft={draft}
              onDraft={setDraft}
              onSubmit={() => sendMessage(draft)}
              voiceActive={voiceActive}
              voiceMuted={voiceMuted}
              voicePtt={voicePtt}
              pttMode={pttMode}
              busy={isBusy || isSpeaking}
              onToggleVoice={toggleVoice}
              onPttDown={() => void voice.startPtt()}
              onPttUp={() => void voice.stopPtt()}
              onInterrupt={() => voice.interrupt()}
              onShowScreen={() => void showScreen()}
              showing={showing}
              inputRef={inputRef}
              compact
            />
          )}
        </div>

        {/* Barre basse flottante minimaliste en mode icône pure */}
        {!stage && (
          <div className="w-full max-w-lg shrink-0">
            <WhisperBar
              name={profile.name}
              draft={draft}
              onDraft={setDraft}
              onSubmit={() => sendMessage(draft)}
              voiceActive={voiceActive}
              voiceMuted={voiceMuted}
              voicePtt={voicePtt}
              pttMode={pttMode}
              busy={isBusy || isSpeaking}
              onToggleVoice={toggleVoice}
              onPttDown={() => void voice.startPtt()}
              onPttUp={() => void voice.stopPtt()}
              onInterrupt={() => voice.interrupt()}
              onShowScreen={() => void showScreen()}
              showing={showing}
              inputRef={inputRef}
            />
          </div>
        )}
      </div>

      {/* Tiroir 1 : Fil complet de discussion */}
      {drawer === 'transcript' && sessionId && (
        <SlideDrawer
          title={`Fil · ${profile.name}`}
          testId="lumy-transcript-drawer"
          onClose={() => setDrawer(null)}
          wide
        >
          <StatusBanners />
          {profile.projectId ? (
            <CodeConversation sessionId={sessionId} embedded identity={identity} />
          ) : (
            <ConversationView embedded identity={identity} />
          )}
        </SlideDrawer>
      )}

      {/* Tiroir 2 : Missions, Routines, Espaces & Boîte de réception */}
      {drawer === 'hub' && (
        <SlideDrawer
          title={`Centre de commande · ${profile.name}`}
          testId="lumy-hub-drawer"
          onClose={() => setDrawer(null)}
          wide
        >
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
            <Tabs
              label="Centre de commande Lumy"
              value={hubTab}
              onChange={(id) => setHubTab(id as HubTab)}
              items={hubTabs}
            />
            <Button variant="ghost" size="sm" onClick={() => setMission(true)}>
              Mission
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {hubTab === 'activity' && <LumyActivityTab onOpenTaskSession={openTask} />}
            {hubTab === 'routines' && <LumyRoutinesTab />}
            {hubTab === 'spaces' && <LumySpacesTab />}
          </div>
        </SlideDrawer>
      )}

      {/* Tiroir 3 : Identité, icône (`orbStyle`), moteur & garde-fous */}
      {drawer === 'settings' && (
        <SlideDrawer
          title={`Paramètres · ${profile.name}`}
          testId="lumy-settings-drawer"
          onClose={() => setDrawer(null)}
          wide
        >
          <div className="min-h-0 flex-1 overflow-y-auto">
            <LumySettingsTab />
          </div>
        </SlideDrawer>
      )}

      {mission && (
        <Modal title="Nouvelle mission" onClose={() => setMission(false)}>
          <MissionForm onDone={() => setMission(false)} onCancel={() => setMission(false)} />
        </Modal>
      )}
      {inspect && <TaskDrawer task={inspect} onClose={closeInspect} />}
    </div>
  );
}

function WhisperBar({
  name,
  draft,
  onDraft,
  onSubmit,
  voiceActive,
  voiceMuted,
  voicePtt,
  pttMode,
  busy,
  onToggleVoice,
  onPttDown,
  onPttUp,
  onInterrupt,
  onShowScreen,
  showing,
  inputRef,
  compact = false,
}: {
  name: string;
  draft: string;
  onDraft: (v: string) => void;
  onSubmit: () => void;
  voiceActive: boolean;
  voiceMuted: boolean;
  voicePtt: boolean;
  pttMode: boolean;
  busy: boolean;
  onToggleVoice: () => void;
  onPttDown: () => void;
  onPttUp: () => void;
  onInterrupt: () => void;
  onShowScreen: () => void;
  showing: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  compact?: boolean;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className={`lumy-whisper flex w-full items-center gap-1.5 rounded-full border border-line/85 bg-panel/80 p-1.5 shadow-[var(--shadow-card)] backdrop-blur-md ${
        compact ? 'text-xs' : 'text-sm'
      }`}
    >
      {pttMode && voiceActive ? (
        <button
          type="button"
          aria-label="Maintenir pour parler"
          title="Maintenir pour parler"
          data-testid="lumy-voice-ptt"
          onPointerDown={onPttDown}
          onPointerUp={onPttUp}
          onPointerCancel={() => voicePtt && onPttUp()}
          className={`grid size-9 shrink-0 touch-none place-items-center rounded-full transition select-none [&_svg]:size-4 ${
            voicePtt
              ? 'bg-accent text-ink shadow-[var(--shadow-halo)]'
              : 'bg-panel-3 text-accent hover:bg-accent/20'
          }`}
        >
          <IconMic />
        </button>
      ) : (
        <button
          type="button"
          aria-label={voiceActive ? 'Couper le mode vocal' : 'Activer la voix avec Lumy'}
          title={voiceActive ? 'Couper la voix' : 'Parler avec Lumy'}
          data-testid="lumy-voice-toggle"
          onClick={onToggleVoice}
          className={`grid size-9 shrink-0 place-items-center rounded-full transition [&_svg]:size-4 ${
            voiceActive && !voiceMuted
              ? 'bg-accent text-ink shadow-[var(--shadow-halo)]'
              : 'text-fg-2 hover:bg-panel-3 hover:text-fg'
          }`}
        >
          {voiceMuted ? <IconMicOff /> : <IconMic />}
        </button>
      )}

      <input
        ref={inputRef}
        type="text"
        value={draft}
        onChange={(e) => onDraft(e.target.value)}
        placeholder={`Parler ou écrire à ${name}…`}
        aria-label={`Message pour ${name}`}
        data-testid="lumy-whisper-input"
        className="min-w-0 flex-1 bg-transparent px-2 text-sm text-fg placeholder:text-fg-muted focus:outline-none"
      />

      {canCaptureScreen() && !busy && (
        <button
          type="button"
          aria-label="Montrer mon écran à Lumy"
          title="Montrer mon écran (une seule image, tu choisis la fenêtre)"
          data-testid="lumy-show-screen"
          disabled={showing}
          onClick={onShowScreen}
          className="grid size-9 shrink-0 place-items-center rounded-full text-fg-2 transition hover:bg-panel-3 hover:text-fg disabled:opacity-50 [&_svg]:size-4"
        >
          <IconEye />
        </button>
      )}

      {busy ? (
        <button
          type="button"
          aria-label="Interrompre Lumy"
          title="Interrompre"
          data-testid="lumy-interrupt"
          onClick={onInterrupt}
          className="grid size-9 shrink-0 place-items-center rounded-full bg-danger/15 text-danger transition hover:bg-danger/25 [&_svg]:size-4"
        >
          <IconStop />
        </button>
      ) : (
        <button
          type="submit"
          disabled={!draft.trim()}
          aria-label="Envoyer le message"
          title="Envoyer"
          data-testid="lumy-whisper-send"
          className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-ink transition hover:opacity-90 disabled:bg-panel-3 disabled:text-fg-muted [&_svg]:size-4"
        >
          <IconSend />
        </button>
      )}
    </form>
  );
}
