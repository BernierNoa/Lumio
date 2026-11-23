import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { StatusBanners } from '../chat/ChatView';
import { ErrorCard } from '../chat/ErrorCards';
import { Message, Skeleton, Thinking } from '../chat/ConversationView';
import { useChat, useRuntime } from '../chat/runtime';
import { buildTranscript, isThinking } from '../chat/transcript';
import { PROVIDER_INFO, ProviderBadge, capabilitiesOf, modelsForProvider } from '../app/providers-ui';
import { EmptyState } from '../shell/EmptyState';
import { IconBranch, IconCode } from '../shell/icons';
import { McpIndicator } from '../mcp/McpIndicator';
import { CodeComposer } from './CodeComposer';
import { PermissionRequestCard } from './CodePermission';
import { modeLabel } from './permissions';
import { ToolCard } from './ToolCard';
import { withSummaries } from './tools';

export function CodeConversation() {
  const { controller } = useRuntime();
  const selectedId = useChat((s) => s.selectedCodeId);
  const session = useChat((s) => (s.selectedCodeId ? s.sessions[s.selectedCodeId] : undefined));
  const project = useChat((s) => (session?.projectId ? s.projects[session.projectId] : undefined));
  const events = useChat((s) => (s.selectedCodeId ? s.events[s.selectedCodeId] : undefined));
  const loaded = useChat((s) => (s.selectedCodeId ? Boolean(s.loaded[s.selectedCodeId]) : true));
  const link = useChat((s) => s.link);
  const coreState = useChat((s) => s.core?.state);
  const settings = useChat((s) => s.settings);
  const providers = useChat((s) => s.providers);

  const cwd = session?.cwd ?? '';
  const entries = useMemo(() => withSummaries(buildTranscript(events ?? []), cwd), [events, cwd]);
  const items = useMemo(
    () => entries.flatMap((e) => (e.type === 'item' ? [e.item] : [])),
    [entries],
  );
  const working = session?.status === 'working' || session?.status === 'waiting';
  const thinking = isThinking(items, session?.status);
  const waitingPerm = session?.status === 'waiting';

  // Échap interrompt le tour en cours (une liste d'auto-complétion ouverte garde la main sur Échap).
  useEffect(() => {
    if (!session || !working) return;
    const id = session.id;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) void controller.interrupt(id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controller, session, working]);

  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [entries, thinking]);
  useLayoutEffect(() => {
    stick.current = true;
  }, [selectedId]);

  if (!session) {
    return (
      <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg" aria-label="Session de code">
        <StatusBanners />
        <EmptyState
          icon={<IconCode />}
          title="Choisis ou crée une session"
          text="Ajoute un dossier comme projet, puis lance une session : Claude Code lit, édite et exécute des commandes dans ce dossier, avec ta validation à chaque étape sensible."
        />
      </main>
    );
  }

  const unavailable = link !== 'open' || coreState === 'failed' || coreState === 'restarting';
  const archived = session.archivedAt !== null;

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg" aria-label="Session de code">
      <StatusBanners />
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-2">
        <h1
          className="min-w-[12rem] flex-1 truncate text-sm font-semibold tracking-tight"
          data-testid="code-title"
        >
          {session.title}
        </h1>
        {project && (
          <span className="hidden truncate text-xs text-fg-2 2xl:inline">{project.name}</span>
        )}
        <span className="hidden rounded border border-line px-1.5 py-0.5 text-[11px] text-fg-2 2xl:inline">
          Local
        </span>
        {session.branch && (
          <span className="flex items-center gap-1 text-xs text-fg-2" data-testid="session-branch">
            <IconBranch />
            {session.branch}
          </span>
        )}
        <ProviderBadge provider={session.provider} />
        {(() => {
          const caps = capabilitiesOf(session.provider, providers);
          const models = modelsForProvider(session.provider, providers, settings);
          const curModel = session.model ?? models[0]?.id ?? settings.defaultCodeModel;
          const disabled = !caps.switchModelMidSession;
          return (
            <select
              value={curModel}
              aria-label="Modèle de la session"
              data-testid="session-model-select"
              disabled={disabled}
              title={
                disabled
                  ? `${PROVIDER_INFO[session.provider].name} ne permet pas de changer de modèle en cours de session.`
                  : 'Changer de modèle pour le tour suivant'
              }
              onChange={(e) => void controller.setModel(session.id, e.target.value)}
              className="h-7 max-w-[8.5rem] shrink-0 rounded-lg border border-line bg-panel-2 px-2 text-xs text-fg focus-visible:border-accent disabled:opacity-60"
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          );
        })()}
        <McpIndicator sessionId={session.id} projectId={session.projectId} />
        <span
          className="rounded-full border border-accent/50 px-2 py-0.5 text-[11px] text-accent"
          data-testid="mode-badge"
          title="Mode de permission de la session"
        >
          {modeLabel(session.permissionMode)}
        </span>
      </header>
      {capabilitiesOf(session.provider, providers).staticPermissionsOnly && (
        <div
          role="note"
          data-testid="static-permissions-notice"
          className="border-b border-warn/30 bg-warn/10 px-4 py-1.5 text-xs text-warn"
        >
          {PROVIDER_INFO[session.provider].name} applique des permissions statiques uniquement
          (sandbox / mode) : aucune demande d’approbation interactive outil par outil.
        </div>
      )}

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {!loaded ? (
          <Skeleton />
        ) : entries.length === 0 && !thinking ? (
          <EmptyState
            icon={<IconCode />}
            title="Que doit faire Claude ?"
            text="Décris la tâche. Utilise @ pour joindre un fichier du projet, Maj+Tab pour changer de mode et Échap pour interrompre."
          />
        ) : (
          <div
            className="cv-children mx-auto flex max-w-3xl flex-col gap-4 px-6 py-6"
            data-testid="code-transcript"
          >
            {entries.map((entry) => {
              if (entry.type === 'summary') {
                const s = entry.summary;
                return (
                  <p
                    key={entry.key}
                    className="text-center text-xs text-fg-2"
                    data-testid="turn-summary"
                  >
                    {s.files} fichier{s.files > 1 ? 's' : ''} modifié{s.files > 1 ? 's' : ''}{' '}
                    <span className="font-mono text-code">+{s.added}</span>{' '}
                    <span className="font-mono text-danger">−{s.removed}</span>
                  </p>
                );
              }
              const item = entry.item;
              switch (item.kind) {
                case 'user':
                case 'assistant':
                  return (
                    <Message
                      key={`${item.kind}-${item.kind === 'user' ? item.seq : item.id}`}
                      item={item}
                    />
                  );
                case 'tool':
                  return <ToolCard key={item.id} item={item} cwd={cwd} />;
                case 'permission':
                  return (
                    <PermissionRequestCard
                      key={item.requestId}
                      item={item}
                      onRespond={(d) =>
                        void controller.respondPermission(session.id, item.requestId, d)
                      }
                    />
                  );
                case 'error':
                  return <ErrorCard key={`e-${item.seq}`} item={item} />;
                case 'interrupted':
                  return (
                    <p
                      key={`i-${item.seq}`}
                      className="text-center text-xs text-fg-2"
                      data-testid="interrupted"
                    >
                      Terminée (interrompue)
                    </p>
                  );
              }
            })}
            {thinking && !waitingPerm && <Thinking />}
          </div>
        )}
      </div>

      <CodeComposer
        projectId={session.projectId}
        mode={session.permissionMode}
        disabled={unavailable || archived}
        disabledReason={
          archived ? 'Session archivée : désarchive-la pour continuer' : 'Cœur indisponible'
        }
        working={Boolean(working)}
        focusKey={selectedId}
        listFiles={(pid, q) => controller.listFiles(pid, q)}
        onMode={(m) => void controller.setMode(session.id, m)}
        onSend={(text, attachments) => void controller.sendCode(session.id, text, attachments)}
        onStop={() => void controller.interrupt(session.id)}
      />
    </main>
  );
}
