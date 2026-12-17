import { Button, Tabs, type TabItem } from '@lumio/ui';
import type { LumyProfile, LumyStatusSummary, LumyTask } from '@lumio/protocol';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal } from '../agents/AgentsView';
import { StatusBanners } from '../chat/ChatView';
import { ConversationView } from '../chat/ConversationView';
import { useChat, useRuntime } from '../chat/runtime';
import { CodeConversation } from '../code/CodeConversation';
import {
  IconChat,
  IconClose,
  IconKanban,
  IconPanelLeft,
  IconPlay,
  IconPlus,
  IconSend,
  IconSettings,
  IconSparkles,
} from '../shell/icons';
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

const STATUS_TONE: Record<LumyStatusSummary, Tone> = {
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

function auraBackground(status: LumyStatusSummary, strength = 10): string {
  const token = status === 'waiting_approval' ? 'var(--color-warn)' : 'var(--accent)';
  return `radial-gradient(ellipse 65% 120% at 12% 0%, color-mix(in srgb, ${token} ${strength}%, transparent), transparent 70%)`;
}

function LumyEmptyState({
  profile,
  status,
  activeCount,
  heartbeat,
  onSend,
}: {
  profile: LumyProfile;
  status: LumyStatusSummary;
  activeCount: number;
  heartbeat: number | null;
  onSend: (prompt: string) => void;
}) {
  const auraToken = status === 'waiting_approval' ? 'var(--color-warn)' : 'var(--accent)';
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-center justify-center px-4 py-8 text-center">
      <div className="relative flex items-center justify-center">
        <span
          aria-hidden
          className="pointer-events-none absolute -inset-6 rounded-full blur-2xl"
          style={{
            background: `radial-gradient(circle, color-mix(in srgb, ${auraToken} 22%, transparent), transparent 70%)`,
          }}
        />
        <LumyOrb style={profile.orbStyle} status={status} size="lg" />
      </div>

      <h2 className="mt-4 text-lg font-semibold text-fg sm:text-xl">
        Bonjour, je suis {profile.name}
      </h2>
      {profile.tagline && (
        <p className="mt-1 max-w-md text-xs text-fg-2 sm:text-sm">{profile.tagline}</p>
      )}

      <div className="mt-3 inline-flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-line bg-panel-2/80 px-3 py-1 text-[11px] text-fg-2">
        <span className="font-medium text-fg">{AUTONOMY_LABEL[profile.autonomy]}</span>
        <span aria-hidden>·</span>
        <span>
          {activeCount > 0
            ? `${activeCount} mission${activeCount > 1 ? 's' : ''} active${activeCount > 1 ? 's' : ''}`
            : 'Aucune mission active'}
        </span>
        <span aria-hidden>·</span>
        <span>{heartbeat ? `Heartbeat ${fmtRelative(heartbeat)}` : 'Heartbeat désactivé'}</span>
      </div>

      <div className="mt-6 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
        {STARTERS.map((s) => (
          <button
            key={s.label}
            type="button"
            onClick={() => onSend(s.prompt)}
            className="group flex min-h-12 w-full items-center gap-3 rounded-xl border border-line bg-panel-2/70 px-3.5 py-2.5 text-left text-xs font-medium text-fg-2 transition-all hover:border-line-strong hover:bg-panel-2 hover:text-fg active:scale-[0.99]"
          >
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent transition-colors group-hover:bg-accent/15">
              <IconSend />
            </span>
            <span className="min-w-0 flex-1 leading-snug">{s.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ChatPane({
  sessionId,
  profile,
  status,
  activeCount,
  heartbeat,
  onSend,
}: {
  sessionId: string;
  profile: LumyProfile;
  status: LumyStatusSummary;
  activeCount: number;
  heartbeat: number | null;
  onSend: (prompt: string) => void;
}) {
  const identity = useMemo(
    () => ({
      name: profile.name,
      avatar: <LumyOrb style={profile.orbStyle} status={status} size="xs" showDot={false} />,
      thinkingLabel: `${profile.name} réfléchit…`,
    }),
    [profile.name, profile.orbStyle, status],
  );
  const emptyState = (
    <LumyEmptyState
      profile={profile}
      status={status}
      activeCount={activeCount}
      heartbeat={heartbeat}
      onSend={onSend}
    />
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Conversation avec Lumy">
      <StatusBanners />
      {profile.projectId ? (
        <CodeConversation
          sessionId={sessionId}
          embedded
          identity={identity}
          emptyState={emptyState}
        />
      ) : (
        <ConversationView embedded identity={identity} emptyState={emptyState} />
      )}
    </div>
  );
}

function ContextContent({
  onSend,
  onTab,
  onHeartbeat,
  beating,
}: {
  onSend: (prompt: string) => void;
  onTab: (tab: LumyTab) => void;
  onHeartbeat: () => void;
  beating: boolean;
}) {
  const profile = useLumy((s) => s.snapshot?.profile);
  const tasks = useLumy((s) => s.snapshot?.tasks);
  const routines = useLumy((s) => s.snapshot?.routines);
  const spaces = useLumy((s) => s.snapshot?.spaces);
  const heartbeat = profile?.heartbeatEnabled ? profile.nextHeartbeatAt : null;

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
    <>
      {profile && (
        <section className="space-y-1.5 rounded-xl border border-line bg-panel-2/70 p-3 md:hidden">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium text-fg">{profile.handle}</span>
            <Badge>{AUTONOMY_LABEL[profile.autonomy]}</Badge>
          </div>
          {profile.tagline && <p className="text-xs leading-relaxed text-fg-2">{profile.tagline}</p>}
        </section>
      )}

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
            Missions en cours
          </h3>
          {active.length > 0 && (
            <span className="rounded-full bg-accent/15 px-1.5 py-px text-[10px] font-semibold text-accent">
              {active.length}
            </span>
          )}
        </div>
        {active.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-3 py-2.5 text-xs text-fg-2">
            Aucune mission active.
          </p>
        ) : (
          <div className="space-y-1.5">
            {active.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onTab('activity')}
                className="block w-full rounded-xl border border-line bg-panel-2/80 px-3 py-2.5 text-left transition-colors hover:border-line-strong hover:bg-panel-2"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`size-1.5 shrink-0 rounded-full ${
                      t.status === 'waiting_approval' ? 'bg-warn' : 'bg-accent'
                    }`}
                  />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-fg">
                    {t.title}
                  </span>
                </div>
                <span className="mt-2 block h-1 overflow-hidden rounded-full bg-panel-3">
                  <span
                    className={`block h-full rounded-full transition-all ${
                      t.status === 'waiting_approval' ? 'bg-warn' : 'bg-accent'
                    }`}
                    style={{ width: `${t.progress}%` }}
                  />
                </span>
                <span className="mt-1.5 block truncate text-[11px] text-fg-muted">
                  {t.statusNote || `${t.progress} %`}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">À venir</h3>
        <div className="space-y-2 rounded-xl border border-line bg-panel-2/80 p-3 text-xs text-fg-2">
          <p className="flex items-center justify-between gap-2">
            <span>Routine</span>
            <span className="truncate font-medium text-fg">
              {nextRoutine
                ? `${nextRoutine.name} ${fmtRelative(nextRoutine.nextRunAt)}`
                : 'aucune planifiée'}
            </span>
          </p>
          <p className="flex items-center justify-between gap-2">
            <span>Heartbeat</span>
            <span className="truncate font-medium text-fg">
              {heartbeat ? fmtRelative(heartbeat) : 'désactivé'}
            </span>
          </p>
          <button
            type="button"
            disabled={beating}
            onClick={onHeartbeat}
            className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-xs font-medium text-fg-2 transition-colors hover:border-line-strong hover:text-fg disabled:opacity-50"
          >
            <IconPlay />
            <span>{beating ? 'Heartbeat en cours…' : 'Lancer un heartbeat'}</span>
          </button>
        </div>
      </section>

      {pinned.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
            Espaces épinglés
          </h3>
          <div className="space-y-1">
            {pinned.map((sp) => (
              <button
                key={sp.id}
                type="button"
                onClick={() => onTab('spaces')}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-fg-2 transition-colors hover:bg-panel-2 hover:text-fg"
              >
                <span className="text-fg-muted">
                  <IconKanban />
                </span>
                <span className="min-w-0 flex-1 truncate">{sp.title}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
          Pour démarrer
        </h3>
        <div className="space-y-1.5">
          {STARTERS.map((s) => (
            <button
              key={s.label}
              type="button"
              onClick={() => onSend(s.prompt)}
              className="flex w-full items-start gap-2 rounded-xl border border-line bg-panel-2/70 px-2.5 py-2 text-left text-xs text-fg-2 transition-colors hover:border-line-strong hover:bg-panel-2 hover:text-fg"
            >
              <span className="mt-px shrink-0 text-accent">
                <IconSend />
              </span>
              <span className="leading-snug">{s.label}</span>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

function ContextRail({
  mainSessionId,
  onSend,
  onTab,
  onHeartbeat,
  beating,
}: {
  mainSessionId: string;
  onSend: (prompt: string) => void;
  onTab: (tab: LumyTab) => void;
  onHeartbeat: () => void;
  beating: boolean;
}) {
  return (
    <aside
      aria-label="Contexte de Lumy"
      data-session={mainSessionId}
      data-testid="lumy-rail"
      className="hidden w-[290px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-line bg-panel p-3.5 xl:flex"
    >
      <ContextContent
        onSend={onSend}
        onTab={onTab}
        onHeartbeat={onHeartbeat}
        beating={beating}
      />
    </aside>
  );
}

function ContextSheet({
  onClose,
  onSend,
  onTab,
  onHeartbeat,
  beating,
}: {
  onClose: () => void;
  onSend: (prompt: string) => void;
  onTab: (tab: LumyTab) => void;
  onHeartbeat: () => void;
  beating: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[60] flex bg-bg/70 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:justify-center md:justify-end xl:hidden"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Contexte de Lumy"
        data-testid="lumy-context-sheet"
        onClick={(e) => e.stopPropagation()}
        className="flex w-full flex-col border-line-strong bg-panel shadow-[var(--shadow-pop)] max-md:max-h-[82dvh] max-md:rounded-t-2xl max-md:border-t max-md:pb-[calc(env(safe-area-inset-bottom)+1rem)] max-md:lumy-sheet md:h-full md:w-80 md:border-l"
      >
        <div className="mx-auto mt-2.5 mb-1 h-1 w-10 shrink-0 rounded-full bg-line-strong md:hidden" />
        <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <h2 className="text-sm font-semibold text-fg">Contexte de Lumy</h2>
          <button
            type="button"
            aria-label="Fermer le contexte"
            onClick={onClose}
            className="grid size-9 place-items-center rounded-lg text-fg-2 transition-colors hover:bg-panel-2 hover:text-fg"
          >
            <IconClose />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5">
          <ContextContent
            onSend={(prompt) => {
              onClose();
              onSend(prompt);
            }}
            onTab={(nextTab) => {
              onClose();
              onTab(nextTab);
            }}
            onHeartbeat={onHeartbeat}
            beating={beating}
          />
        </div>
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[60] flex justify-end bg-bg/70 backdrop-blur-[2px] lumio-fade"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Fil de la mission ${task.title}`}
        data-testid="lumy-task-drawer"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-3xl flex-col border-l border-line-strong bg-bg shadow-[var(--shadow-pop)] max-md:max-w-none max-md:border-l-0"
      >
        <header className="flex items-center gap-3 border-b border-line px-4 py-3 max-md:pt-[calc(env(safe-area-inset-top)+0.75rem)]">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-fg">{task.title}</h2>
            <p className="truncate text-xs text-fg-2">Fil de la mission · {task.progress} %</p>
          </div>
          <button
            type="button"
            aria-label="Fermer le fil"
            data-testid="lumy-task-drawer-close"
            onClick={onClose}
            className="grid size-10 shrink-0 place-items-center rounded-lg text-fg-2 transition-colors hover:bg-panel-2 hover:text-fg"
          >
            <IconClose />
          </button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col max-md:pb-[env(safe-area-inset-bottom)]">
          {session?.projectId ? (
            <CodeConversation sessionId={task.sessionId} embedded identity={identity} />
          ) : (
            <ConversationView embedded identity={identity} />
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
  const [contextOpen, setContextOpen] = useState(false);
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

  const triggerHeartbeat = useCallback(() => {
    setBeating(true);
    lumy
      .runHeartbeat()
      .catch((e: unknown) => setError(errText(e)))
      .finally(() => setBeating(false));
  }, [lumy]);

  if (!snapshot) {
    return (
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-bg text-sm text-fg-2">
        Réveil de Lumy…
      </div>
    );
  }

  const { profile } = snapshot;
  const attention = snapshot.pendingApprovalsCount + snapshot.unreadCount;
  const activeMissionsCount = snapshot.tasks.filter(
    (t) => t.status === 'running' || t.status === 'queued' || t.status === 'waiting_approval',
  ).length;
  const heartbeatAt = profile.heartbeatEnabled ? profile.nextHeartbeatAt : null;

  const tabs: TabItem[] = [
    {
      id: 'chat',
      label: 'Discussion',
      shortLabel: 'Chat',
      icon: <IconChat />,
      testId: 'lumy-tab-chat',
    },
    {
      id: 'activity',
      label: 'Activité',
      shortLabel: 'Activité',
      icon: <IconSparkles />,
      badge: attention,
      badgeTone: snapshot.pendingApprovalsCount > 0 ? 'warn' : 'accent',
      testId: 'lumy-tab-activity',
    },
    {
      id: 'routines',
      label: 'Routines',
      shortLabel: 'Routines',
      icon: <IconPlay />,
      badge: snapshot.routines.length,
      badgeTone: 'neutral',
      testId: 'lumy-tab-routines',
    },
    {
      id: 'spaces',
      label: 'Espaces',
      shortLabel: 'Espaces',
      icon: <IconKanban />,
      badge: snapshot.spaces.length,
      badgeTone: 'neutral',
      testId: 'lumy-tab-spaces',
    },
    {
      id: 'settings',
      label: 'Identité & Garde-fous',
      shortLabel: 'Réglages',
      icon: <IconSettings />,
      testId: 'lumy-tab-settings',
    },
  ];

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg" data-testid="lumy-view">
      <header className="relative flex items-center gap-3 overflow-hidden border-b border-line px-5 py-2.5 max-md:gap-2.5 max-md:px-3 max-md:py-2">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{ background: auraBackground(snapshot.status) }}
        />

        <span className="relative shrink-0 md:hidden">
          <LumyOrb style={profile.orbStyle} status={snapshot.status} size="sm" />
        </span>
        <span className="relative shrink-0 max-md:hidden">
          <LumyOrb style={profile.orbStyle} status={snapshot.status} size="md" />
        </span>

        <div className="relative min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h1
              className="truncate text-base font-semibold text-fg md:text-lg"
              data-testid="lumy-header-name"
            >
              {profile.name}
            </h1>
            <span className="hidden shrink-0 text-xs text-fg-muted md:inline">{profile.handle}</span>
            <span className="shrink-0 max-md:hidden">
              <Badge tone={STATUS_TONE[snapshot.status]} testId="lumy-status">
                {LUMY_STATUS_LABEL[snapshot.status]}
              </Badge>
            </span>
            <span className="hidden shrink-0 lg:inline-flex">
              <Badge>{AUTONOMY_LABEL[profile.autonomy]}</Badge>
            </span>
          </div>
          <p className="truncate text-[11px] text-fg-2 md:hidden">
            {LUMY_STATUS_LABEL[snapshot.status]}
          </p>
          {profile.tagline && (
            <p className="hidden truncate text-xs text-fg-2 md:block">{profile.tagline}</p>
          )}
        </div>

        <div className="relative flex shrink-0 items-center gap-1.5 md:gap-2">
          <button
            type="button"
            aria-label="Nouvelle mission"
            data-testid="lumy-new-mission"
            onClick={() => setMission(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-2 transition-colors hover:bg-panel-2 hover:text-fg max-md:size-9 md:h-8 md:px-2.5"
          >
            <IconPlus />
            <span className="max-md:hidden">Mission</span>
          </button>

          <button
            type="button"
            aria-label="Lancer un heartbeat"
            data-testid="lumy-header-heartbeat"
            disabled={beating}
            onClick={triggerHeartbeat}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-2 transition-colors hover:bg-panel-2 hover:text-fg disabled:opacity-50 max-md:size-9 md:h-8 md:px-2.5"
          >
            <IconPlay />
            <span className="max-md:hidden">Heartbeat</span>
          </button>

          <button
            type="button"
            aria-label="Ouvrir le contexte de Lumy"
            aria-expanded={contextOpen}
            data-testid="lumy-context-toggle"
            onClick={() => setContextOpen(true)}
            className="relative inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-fg-2 transition-colors hover:bg-panel-2 hover:text-fg max-md:size-9 md:h-8 md:px-2.5 xl:hidden"
          >
            <IconPanelLeft />
            <span className="max-md:hidden">Contexte</span>
            {activeMissionsCount > 0 && (
              <span className="inline-flex items-center justify-center rounded-full bg-accent px-1 text-[10px] leading-4 font-semibold text-ink max-md:absolute max-md:top-1 max-md:right-1 max-md:h-3.5 max-md:min-w-3.5">
                {activeMissionsCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {snapshot.pendingApprovalsCount > 0 && tab !== 'activity' && (
        <div
          role="alert"
          data-testid="lumy-approval-bar"
          className="sticky top-0 z-10 flex items-center gap-3 border-b border-warn/40 bg-warn/10 px-5 py-2 text-sm text-warn max-md:px-3"
        >
          <span className="min-w-0 flex-1 truncate">
            <span className="max-sm:hidden">
              {snapshot.pendingApprovalsCount > 1
                ? 'Lumy attend ta validation sur plusieurs actions.'
                : 'Lumy attend ta validation pour une action.'}
            </span>
            <span className="sm:hidden">
              {snapshot.pendingApprovalsCount > 1
                ? 'Validations en attente.'
                : 'Validation en attente.'}
            </span>
          </span>
          <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setTab('activity')}>
            <span className="max-sm:hidden">
              Examiner les validations ({snapshot.pendingApprovalsCount})
            </span>
            <span className="sm:hidden">Examiner ({snapshot.pendingApprovalsCount})</span>
          </Button>
        </div>
      )}

      {error && (
        <p className="border-b border-line px-5 py-2 text-sm text-danger max-md:px-3" role="alert">
          {error}
        </p>
      )}

      <div className="min-w-0 border-b border-line px-5 py-2 max-md:px-3 max-md:py-1.5">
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
            <ChatPane
              sessionId={sessionId}
              profile={profile}
              status={snapshot.status}
              activeCount={activeMissionsCount}
              heartbeat={heartbeatAt}
              onSend={sendStarter}
            />
          ) : (
            <div className="flex min-w-0 flex-1 items-center justify-center text-sm text-fg-2">
              {inspect ? 'Fil de mission ouvert…' : 'Préparation de la conversation…'}
            </div>
          )}
          {sessionId && (
            <ContextRail
              mainSessionId={sessionId}
              onSend={sendStarter}
              onTab={setTab}
              onHeartbeat={triggerHeartbeat}
              beating={beating}
            />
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

      {contextOpen && (
        <ContextSheet
          onClose={() => setContextOpen(false)}
          onSend={sendStarter}
          onTab={setTab}
          onHeartbeat={triggerHeartbeat}
          beating={beating}
        />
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
