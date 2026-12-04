import { EffortBar, Select } from '@lumio/ui';
import type { Effort, Provider } from '@lumio/protocol';
import { choiceOf, effortControl, groupModels } from '../chat/effort';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { StatusBanners } from '../chat/ChatView';
import { ErrorCard } from '../chat/ErrorCards';
import { Message, Skeleton, Thinking } from '../chat/ConversationView';
import { useChat, useRuntime } from '../chat/runtime';
import { buildTranscript, isThinking } from '../chat/transcript';
import {
  PROVIDER_INFO,
  enabledProviderList,
  ProviderBadge,
  capabilitiesOf,
  modelsForProvider,
} from '../app/providers-ui';
import { CompactedDivider, ContextMeter } from '../chat/ContextMeter';
import { EmptyState } from '../shell/EmptyState';
import { DismissibleNotice } from '../shell/Notice';
import { IconBranch, IconCode } from '../shell/icons';
import { McpIndicator } from '../mcp/McpIndicator';
import { CodeComposer } from './CodeComposer';
import { PermissionRequestCard } from './CodePermission';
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
          text="Ajoute un dossier comme projet, puis lance une session : Lumio lit, édite et exécute des commandes dans ce dossier avec le CLI de ton choix (Claude, ChatGPT, Gemini), avec ta validation à chaque étape sensible."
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
          className="min-w-[8rem] flex-1 truncate text-sm font-semibold tracking-tight"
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
        {/* Le CLI se choisit tant que la session n'a encore rien échangé. */}
        {(events ?? []).length === 0 &&
        !working &&
        enabledProviderList(settings, providers).length > 1 ? (
          <Select
            value={session.provider}
            ariaLabel="CLI de la session"
            testId="session-provider-select"
            align="right"
            title="Choisir le CLI de cette session (avant le premier message)"
            leading={
              <span
                aria-hidden
                className={`size-2 rounded-full ${PROVIDER_INFO[session.provider].dotClass}`}
              />
            }
            options={enabledProviderList(settings, providers).map((p) => ({
              value: p,
              label: PROVIDER_INFO[p].name,
            }))}
            onChange={(v) => void controller.switchCodeProvider(session.id, v as Provider)}
            className="h-7 shrink-0 border-transparent bg-transparent text-xs"
          />
        ) : (
          <ProviderBadge provider={session.provider} />
        )}
        {(() => {
          const caps = capabilitiesOf(session.provider, providers);
          const models = modelsForProvider(session.provider, providers, settings);
          const curModel = session.model ?? models[0]?.id ?? settings.defaultCodeModel;
          const choices = groupModels(models);
          const effortCtl = effortControl(choices, curModel, session.effort);
          // Avant le premier message, on peut toujours changer : la session est recréée si besoin.
          const fresh = (events ?? []).length === 0 && !working;
          const disabled = !caps.switchModelMidSession && !fresh;
          const changeModel = (model: string) =>
            caps.switchModelMidSession
              ? void controller.setModel(session.id, model)
              : void controller.switchCodeProvider(session.id, session.provider, model);
          return (
            <>
              <Select
                value={choiceOf(choices, curModel)?.id ?? curModel}
                ariaLabel="Modèle de la session"
                testId="session-model-select"
                disabled={disabled}
                align="right"
                title={
                  disabled
                    ? `${PROVIDER_INFO[session.provider].name} ne permet pas de changer de modèle en cours de session.`
                    : 'Changer de modèle pour le tour suivant'
                }
                options={choices.map((c) => ({ value: c.id, label: c.label }))}
                onChange={changeModel}
                className="h-7 max-w-[11rem] shrink-0 border-transparent bg-transparent text-xs"
              />
              {effortCtl && (
                <EffortBar
                  stops={effortCtl.stops}
                  value={effortCtl.current}
                  testId="session-effort"
                  disabled={disabled && !choiceOf(choices, curModel)?.efforts}
                  title="Effort de réflexion : de faible (rapide) à élevé (approfondi)"
                  onChange={(v) => {
                    const r = effortCtl.apply(v as Effort);
                    if ('model' in r) changeModel(r.model);
                    else void controller.setEffort(session.id, r.effort);
                  }}
                  className="shrink-0"
                />
              )}
            </>
          );
        })()}
        <ContextMeter sessionId={session.id} provider={session.provider} />
        <McpIndicator sessionId={session.id} projectId={session.projectId} />
      </header>
      {capabilitiesOf(session.provider, providers).staticPermissionsOnly && (
        <DismissibleNotice
          id={`static-permissions-${session.provider}`}
          testId="static-permissions-notice"
        >
          {PROVIDER_INFO[session.provider].name} applique des permissions statiques uniquement
          (sandbox / mode) : aucune demande d’approbation interactive outil par outil.
          {session.provider === 'agy' && ' Les commandes shell ne sont autorisées qu’en mode Auto.'}
        </DismissibleNotice>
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
            title="Que doit faire Lumio ?"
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
                  return (
                    <ErrorCard key={`e-${item.seq}`} item={item} provider={session.provider} />
                  );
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
                case 'compacted':
                  return <CompactedDivider key={`c-${item.seq}`} item={item} />;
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
        onUploadMedia={(file, name, mediaType) => controller.uploadMedia(file, name, mediaType)}
        onSend={(text, attachments, mediaIds) =>
          void controller.sendCode(session.id, text, attachments, mediaIds)
        }
        onStop={() => void controller.interrupt(session.id)}
      />
    </main>
  );
}
