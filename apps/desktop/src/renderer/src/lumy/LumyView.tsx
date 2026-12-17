import { Button, Tabs } from '@lumio/ui';
import type { LumyTask } from '@lumio/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal } from '../agents/AgentsView';
import { StatusBanners } from '../chat/ChatView';
import { ConversationView } from '../chat/ConversationView';
import { useChat, useRuntime } from '../chat/runtime';
import { CodeConversation } from '../code/CodeConversation';
import { IconClose, IconPlay, IconPlus, IconSend } from '../shell/icons';
import { LumyActivityTab, MissionForm } from './LumyActivityTab';
import { LUMY_STATUS_LABEL, LumyOrb } from './LumyOrb';
import { LumyRoutinesTab } from './LumyRoutinesTab';
import { LumySettingsTab } from './LumySettingsTab';
import { LumySpacesTab } from './LumySpacesTab';
import { useLumy } from './hooks';
import { Badge, errText, fmtRelative, type Tone } from './lumy-shared';

type LumyTab = 'chat' | 'activity' | 'routines' | 'spaces' | 'settings';

const AUTONOMY_LABEL = {
  supervised: 'Supervisé',
  balanced: 'Équilibré',
  autonomous: 'Autonome',
} as const;

const STATUS_TONE: Record<'idle' | 'working' | 'waiting_approval', Tone> = {
  idle: 'neutral',
  working: 'accent',
  waiting_approval: 'warn',
};

const STARTERS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: 'Fais-moi un point sur ma journée',
    prompt:
      'Fais-moi un point sur ma journée : priorités, échéances et ce qui mérite mon attention.',
  },
  {
    label: 'Prépare mon résumé du matin',
    prompt: 'Prépare mon résumé du matin : nouveautés importantes, tâches en cours et suggestions.',
  },
  {
    label: 'Que peux-tu faire en arrière-plan ?',
    prompt:
      'Propose-moi trois missions utiles que tu pourrais mener en arrière-plan, avec ce que tu produirais pour chacune.',
  },
  {
    label: 'Crée un espace de suivi',
    prompt:
      'Crée-moi un espace vivant pour suivre un sujet qui compte pour moi. Pose-moi les questions utiles.',
  },
];

function ChatPane({ sessionId, projectId }: { sessionId: string; projectId: string | null }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Conversation avec Lumy">
      <StatusBanners />
      {projectId ? <CodeConversation sessionId={sessionId} /> : <ConversationView />}
    </div>
  );
}

function ContextRail({
  mainSessionId,
  onSend,
  onTab,
}: {
  mainSessionId: string;
  onSend: (prompt: string) => void;
  onTab: (tab: LumyTab) => void;
}) {
  const tasks = useLumy((s) => s.snapshot?.tasks);
  const routines = useLumy((s) => s.snapshot?.routines);
  const spaces = useLumy((s) => s.snapshot?.spaces);
  const heartbeat = useLumy((s) =>
    s.snapshot?.profile.heartbeatEnabled ? s.snapshot.profile.nextHeartbeatAt : null,
  );
  const active = useMemo(
    () =>
      (tasks ?? [])
        .filter(
          (t) => t.status === 'running' || t.status === 'queued' || t.status === 'waiting_approval',
        )
        .slice(0, 4),
    [tasks],
  );
  const nextRoutine = useMemo(
    () =>
      (routines ?? [])
        .filter((r) => r.enabled && r.nextRunAt)
        .sort((a, b) => (a.nextRunAt ?? 0) - (b.nextRunAt ?? 0))[0],
    [routines],
  );
  const pinned = useMemo(() => (spaces ?? []).filter((s) => s.pinned).slice(0, 5), [spaces]);
  return (
    <aside
      aria-label="Contexte de Lumy"
      data-session={mainSessionId}
      data-testid="lumy-rail"
      className="hidden xl:flex flex-col w-[280px] shrink-0 border-l border-line bg-panel overflow-y-auto p-3 gap-3"
    >
      <section className="space-y-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
          Pour démarrer
        </h3>
        {STARTERS.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => onSend(s.prompt)}
            className="flex w-full items-start gap-2 rounded-lg border border-line bg-panel-2 px-2.5 py-2 text-left text-xs text-fg-2 transition-colors hover:border-line-strong hover:text-fg"
          >
            <span className="mt-px text-accent">
              <IconSend />
            </span>
            <span>{s.label}</span>
          </button>
        ))}
      </section>

      <section className="space-y-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
          Missions en cours
        </h3>
        {active.length === 0 ? (
          <p className="text-xs text-fg-2">Aucune mission active.</p>
        ) : (
          active.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTab('activity')}
              className="block w-full rounded-lg border border-line bg-panel-2 px-2.5 py-2 text-left hover:border-line-strong"
            >
              <span className="block truncate text-xs font-medium text-fg">{t.title}</span>
              <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-panel-3">
                <span
                  className={`block h-full rounded-full ${t.status === 'waiting_approval' ? 'bg-warn' : 'bg-accent'}`}
                  style={{ width: `${t.progress}%` }}
                />
              </span>
              <span className="mt-1 block truncate text-[11px] text-fg-muted">
                {t.statusNote || `${t.progress} %`}
              </span>
            </button>
          ))
        )}
      </section>

      <section className="space-y-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">À venir</h3>
        <div className="space-y-1 rounded-lg border border-line bg-panel-2 px-2.5 py-2 text-xs text-fg-2">
          <p>
            Routine :{' '}
            <span className="text-fg">
              {nextRoutine
                ? `${nextRoutine.name} ${fmtRelative(nextRoutine.nextRunAt)}`
                : 'aucune planifiée'}
            </span>
          </p>
          <p>
            Heartbeat :{' '}
            <span className="text-fg">{heartbeat ? fmtRelative(heartbeat) : 'désactivé'}</span>
          </p>
        </div>
      </section>

      {pinned.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
            Espaces épinglés
          </h3>
          {pinned.map((sp) => (
            <button
              key={sp.id}
              type="button"
              onClick={() => onTab('spaces')}
              className="block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-xs text-fg-2 hover:bg-panel-2 hover:text-fg"
            >
              {sp.title}
            </button>
          ))}
        </section>
      )}
    </aside>
  );
}

function TaskDrawer({ task, onClose }: { task: LumyTask; onClose: () => void }) {
  const session = useChat((s) => (task.sessionId ? s.sessions[task.sessionId] : undefined));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-bg/70 backdrop-blur-[2px] lumio-fade"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Fil de la mission ${task.title}`}
        data-testid="lumy-task-drawer"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-3xl flex-col border-l border-line-strong bg-bg shadow-[var(--shadow-pop)]"
      >
        <header className="flex items-center gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-fg">{task.title}</h2>
            <p className="truncate text-xs text-fg-2">Fil de la mission · {task.progress} %</p>
          </div>
          <button
            type="button"
            aria-label="Fermer le fil"
            data-testid="lumy-task-drawer-close"
            onClick={onClose}
            className="rounded-md p-2 text-fg-2 hover:bg-panel-2 hover:text-fg"
          >
            <IconClose />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col">
          {session?.projectId ? (
            <CodeConversation sessionId={task.sessionId} />
          ) : (
            <ConversationView />
          )}
        </div>
      </div>
    </div>
  );
}

/** Lumy : assistant personnel persistant — discussion, activité, routines, espaces et garde-fous. */
export function LumyView() {
  const rt = useRuntime();
  const lumy = rt.lumy;
  const loaded = useLumy((s) => s.loaded);
  const snapshot = useLumy((s) => s.snapshot);
  const [tab, setTab] = useState<LumyTab>('chat');
  const [mainId, setMainId] = useState<string | null>(null);
  const [inspect, setInspect] = useState<LumyTask | null>(null);
  const [mission, setMission] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [beating, setBeating] = useState(false);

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

  const sendStarter = useCallback(
    (prompt: string) => {
      if (!sessionId) return;
      void rt.controller.sendCode(sessionId, prompt).catch((e: unknown) => setError(errText(e)));
    },
    [rt.controller, sessionId],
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
  const tabs = [
    { id: 'chat', label: 'Discussion' },
    {
      id: 'activity',
      label: attention > 0 ? `Activité (${attention})` : 'Activité',
    },
    { id: 'routines', label: `Routines (${snapshot.routines.length})` },
    { id: 'spaces', label: `Espaces (${snapshot.spaces.length})` },
    { id: 'settings', label: 'Identité & Garde-fous' },
  ];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg" data-testid="lumy-view">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-6 py-3 max-md:px-4">
        <LumyOrb style={profile.orbStyle} status={snapshot.status} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-lg font-semibold text-fg" data-testid="lumy-name">
              {profile.name}
            </h1>
            <span className="text-xs text-fg-muted">{profile.handle}</span>
            <Badge tone={STATUS_TONE[snapshot.status]} testId="lumy-status">
              {LUMY_STATUS_LABEL[snapshot.status]}
            </Badge>
            <Badge>{AUTONOMY_LABEL[profile.autonomy]}</Badge>
          </div>
          {profile.tagline && <p className="truncate text-xs text-fg-2">{profile.tagline}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="ghost" data-testid="lumy-new-mission" onClick={() => setMission(true)}>
            <IconPlus />
            Mission
          </Button>
          <Button
            variant="ghost"
            data-testid="lumy-heartbeat"
            disabled={beating}
            onClick={() => {
              setBeating(true);
              lumy
                .runHeartbeat()
                .catch((e: unknown) => setError(errText(e)))
                .finally(() => setBeating(false));
            }}
          >
            <IconPlay />
            Heartbeat
          </Button>
        </div>
      </header>

      {snapshot.pendingApprovalsCount > 0 && tab !== 'activity' && (
        <div
          role="alert"
          data-testid="lumy-approval-bar"
          className="sticky top-0 z-10 flex items-center gap-3 border-b border-warn/40 bg-warn/10 px-6 py-2 text-sm text-warn max-md:px-4"
        >
          <span className="min-w-0 flex-1 truncate">
            {snapshot.pendingApprovalsCount > 1
              ? 'Lumy attend ta validation sur plusieurs actions.'
              : 'Lumy attend ta validation pour une action.'}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setTab('activity')}>
            Examiner les validations ({snapshot.pendingApprovalsCount})
          </Button>
        </div>
      )}
      {error && (
        <p className="border-b border-line px-6 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      <div className="border-b border-line px-6 py-2 max-md:px-4">
        <Tabs
          label="Vue de Lumy"
          value={tab}
          onChange={(id) => setTab(id as LumyTab)}
          items={tabs}
        />
      </div>

      {tab === 'chat' && (
        <div className="flex min-h-0 min-w-0 flex-1">
          {sessionId && !inspect ? (
            <ChatPane sessionId={sessionId} projectId={profile.projectId} />
          ) : (
            <div className="flex min-w-0 flex-1 items-center justify-center text-sm text-fg-2">
              {inspect ? 'Fil de mission ouvert…' : 'Préparation de la conversation…'}
            </div>
          )}
          {sessionId && (
            <ContextRail mainSessionId={sessionId} onSend={sendStarter} onTab={setTab} />
          )}
        </div>
      )}
      {tab === 'activity' && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <LumyActivityTab onOpenTaskSession={openTask} />
        </div>
      )}
      {tab === 'routines' && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <LumyRoutinesTab />
        </div>
      )}
      {tab === 'spaces' && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <LumySpacesTab />
        </div>
      )}
      {tab === 'settings' && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <LumySettingsTab />
        </div>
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
