import { Button, EffortBar, Select } from '@lumio/ui';
import type { CheckpointInfo, Effort, Provider } from '@lumio/protocol';
import { choiceOf, effortControl, groupModels } from '../chat/effort';
import { useEffect, useMemo, useState } from 'react';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { useStore } from 'zustand';
import { ErrorCard } from '../chat/ErrorCards';
import { MemoryPill, Message, Skeleton, Thinking } from '../chat/ConversationView';
import { useChat, useRuntime } from '../chat/runtime';
import { buildTranscript, isThinking } from '../chat/transcript';
import { useStickToBottom } from '../chat/useStickToBottom';
import {
  PROVIDER_INFO,
  enabledProviderList,
  ProviderBadge,
  capabilitiesOf,
  modelSelectOptions,
  modelsForProvider,
} from '../app/providers-ui';
import { CompactedDivider, ContextMeter } from '../chat/ContextMeter';
import { EmptyState } from '../shell/EmptyState';
import { DismissibleNotice } from '../shell/Notice';
import { IconBranch, IconCode, IconFlow, IconGlobe, IconPlug } from '../shell/icons';
import { McpIndicator } from '../mcp/McpIndicator';
import { CodeComposer } from './CodeComposer';
import { PermissionRequestCard } from './CodePermission';
import { OrchestratorConfigModal } from './OrchestratorConfigModal';
import { ToolCard } from './ToolCard';
import { withSummaries } from './tools';

const EMPTY_CHECKPOINTS: CheckpointInfo[] = [];

export interface CodeConversationProps {
  sessionId: string | null;
  paneId?: string;
  /** Seul le volet actif intercepte Échap et prend le focus au changement de session. */
  isActive?: boolean;
  /** En-tête et marges plus compacts quand plusieurs volets sont affichés côte à côte. */
  compact?: boolean;
}

export function CodeConversation({
  sessionId,
  paneId,
  isActive = true,
  compact = false,
}: CodeConversationProps) {
  const { store, controller, browser, app } = useRuntime();
  const browserPresent = useStore(browser.store, (b) => b.state.available);
  const session = useChat((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const project = useChat((s) => (session?.projectId ? s.projects[session.projectId] : undefined));
  const projects = useChat((s) => s.projects);
  const events = useChat((s) => (sessionId ? s.events[sessionId] : undefined));
  const loaded = useChat((s) => (sessionId ? Boolean(s.loaded[sessionId]) : true));
  const draft = useChat((s) => (sessionId ? (s.codeDrafts[sessionId] ?? '') : ''));
  const link = useChat((s) => s.link);
  const coreState = useChat((s) => s.core?.state);
  const settings = useChat((s) => s.settings);
  const providers = useChat((s) => s.providers);
  const orchestratorState = useChat((s) => (sessionId ? s.orchestrator[sessionId] : undefined));
  const checkpoints = useChat((s) =>
    sessionId ? (s.checkpoints[sessionId] ?? EMPTY_CHECKPOINTS) : EMPTY_CHECKPOINTS,
  );
  const [rewindTarget, setRewindTarget] = useState<CheckpointInfo | null>(null);
  const [orchestratorModalOpen, setOrchestratorModalOpen] = useState(false);

  useEffect(() => {
    if (sessionId && link === 'open') {
      void controller.loadCheckpoints(sessionId);
      void controller.loadOrchestratorState(sessionId);
    }
  }, [controller, sessionId, link]);

  const cwd = session?.cwd ?? '';
  const entries = useMemo(() => withSummaries(buildTranscript(events ?? []), cwd), [events, cwd]);
  const items = useMemo(
    () => entries.flatMap((e) => (e.type === 'item' ? [e.item] : [])),
    [entries],
  );
  const working = session?.status === 'working' || session?.status === 'waiting';
  const thinking = isThinking(items, session?.status);
  const waitingPerm = session?.status === 'waiting';

  // Échap interrompt uniquement le tour du volet actif (une liste d'auto-complétion ouverte garde la main sur Échap).
  useEffect(() => {
    if (!isActive || !session || !working) return;
    const id = session.id;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) void controller.interrupt(id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controller, isActive, session, working]);

  const { scroller, content, onScroll } = useStickToBottom({
    conversationKey: sessionId,
    loaded,
    contentDeps: [entries, thinking],
  });

  if (!session) {
    const firstProject = Object.values(projects)
      .sort((a, b) => a.createdAt - b.createdAt)
      .find((p) => p.available);
    return (
      <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg" aria-label="Session de code">
        <EmptyState
          icon={<IconCode />}
          title={compact ? 'Volet vide' : 'Choisis ou crée une session'}
          text={
            compact
              ? 'Clique sur une session dans la liste de gauche, glisse un onglet ici, ou crée une nouvelle session dans ce volet.'
              : 'Ajoute un dossier comme projet, puis lance une session : Lumio lit, édite et exécute des commandes dans ce dossier avec le CLI de ton choix (Claude, ChatGPT, Gemini), avec ta validation à chaque étape sensible.'
          }
          action={
            compact && firstProject && link === 'open' ? (
              <Button
                variant="ghost"
                onClick={() =>
                  void controller.newCodeSession(
                    firstProject.id,
                    undefined,
                    undefined,
                    undefined,
                    paneId ? { targetPaneId: paneId } : undefined,
                  )
                }
              >
                Nouvelle session ({firstProject.name})
              </Button>
            ) : undefined
          }
        />
      </section>
    );
  }

  const unavailable = link !== 'open' || coreState === 'failed' || coreState === 'restarting';
  const archived = session.archivedAt !== null;

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg" aria-label="Session de code">
      <header
        className={`flex shrink-0 flex-wrap items-center border-b border-line ${
          compact ? 'min-h-10 gap-x-2 gap-y-1 px-3 py-1.5' : 'min-h-12 gap-x-3 gap-y-1.5 px-4 py-2'
        }`}
      >
        <h1
          className="min-w-[6rem] flex-1 truncate text-sm font-semibold tracking-tight"
          data-testid="code-title"
        >
          {session.title}
        </h1>
        {project && (
          <span
            className={`truncate text-xs text-fg-2 ${compact ? 'hidden xl:inline' : 'hidden 2xl:inline'}`}
          >
            {project.name}
          </span>
        )}
        {!compact && (
          <span className="hidden rounded border border-line px-1.5 py-0.5 text-[11px] text-fg-2 2xl:inline">
            Local
          </span>
        )}
        {/* Mobile : réglages de la session sur une ligne qui défile horizontalement. */}
        <div className="contents max-md:-mx-4 max-md:flex max-md:w-[calc(100%+2rem)] max-md:items-center max-md:gap-2 max-md:overflow-x-auto max-md:px-4 max-md:pb-0.5 max-md:[scrollbar-width:none] max-md:[&>*]:shrink-0">
          {session.branch && (
            <span
              className="flex items-center gap-1 text-xs text-fg-2"
              data-testid="session-branch"
            >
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
                  options={modelSelectOptions(choices)}
                  searchPlaceholder="Rechercher un modèle…"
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
          {(() => {
            const orchOn = Boolean(session.orchestratorEnabled);
            const enabledProvs = enabledProviderList(settings, providers);
            const activeWorkerCount = settings.orchestrator.workers.filter(
              (w) => w.enabled && enabledProvs.includes(w.provider),
            ).length;
            const runningSubs =
              orchestratorState?.runs.filter(
                (r) => r.status === 'running' || r.status === 'queued',
              ).length ?? 0;
            return (
              <button
                type="button"
                aria-pressed={orchOn}
                data-testid="code-toggle-orchestrator"
                title={
                  orchOn
                    ? `Mode Orchestrateur actif (${activeWorkerCount} modèle(s) ouvrier(s)) — cliquer pour configurer ou désactiver`
                    : 'Activer le mode Orchestrateur multi-modèles pour cette session'
                }
                onClick={() => setOrchestratorModalOpen(true)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium transition [&_svg]:size-3 ${
                  orchOn
                    ? 'border-accent/60 bg-accent/15 text-accent hover:bg-accent/20'
                    : 'border-line text-fg-2 hover:border-line-strong hover:text-fg'
                }`}
              >
                {runningSubs > 0 ? (
                  <span aria-hidden className="thinking-dot size-1.5 rounded-full bg-accent" />
                ) : (
                  <IconFlow />
                )}
                <span>Orchestrateur</span>
                {orchOn && (
                  <span className="font-mono text-[10px]">
                    {runningSubs > 0 ? `${runningSubs} actif${runningSubs > 1 ? 's' : ''}` : activeWorkerCount}
                  </span>
                )}
              </button>
            );
          })()}
          <McpIndicator sessionId={session.id} projectId={session.projectId} />
          {(() => {
            const mcpOn = session.toolsEnabled ?? true;
            const browserOn = session.browserEnabled ?? settings.browserForAgent;
            return (
              <span className="flex shrink-0 items-center gap-1">
                {session.toolsEnabled === false ? (
                  <button
                    type="button"
                    aria-pressed={false}
                    data-testid="code-toggle-mcp"
                    disabled={Boolean(working)}
                    title="Serveurs MCP coupés pour cette session (cliquer pour réactiver)"
                    onClick={() =>
                      void controller.setSessionTools(session.id, { toolsEnabled: true })
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-line/60 px-2 py-0.5 text-[11px] text-fg-2/60 line-through transition hover:text-fg disabled:opacity-40 [&_svg]:size-3"
                  >
                    <IconPlug />
                    MCP
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-pressed={mcpOn}
                    aria-label="Désactiver les serveurs MCP pour cette session"
                    data-testid="code-toggle-mcp"
                    disabled={Boolean(working)}
                    title="Couper les serveurs MCP pour cette session (économie de tokens)"
                    onClick={() =>
                      void controller.setSessionTools(session.id, { toolsEnabled: false })
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-line px-1.5 py-0.5 text-[11px] text-fg-2 transition hover:border-line-strong hover:text-fg disabled:opacity-40 [&_svg]:size-3"
                  >
                    <IconPlug />
                  </button>
                )}
                {browserPresent && settings.browserForAgent && (
                  <button
                    type="button"
                    aria-pressed={browserOn}
                    aria-label={
                      browserOn
                        ? 'Désactiver le navigateur pour cette session'
                        : 'Activer le navigateur pour cette session'
                    }
                    data-testid="code-toggle-browser"
                    disabled={Boolean(working)}
                    title={
                      browserOn
                        ? 'Navigateur actif dans cette session (cliquer pour couper et économiser des tokens)'
                        : 'Navigateur coupé dans cette session (cliquer pour réactiver)'
                    }
                    onClick={() =>
                      void controller.setSessionTools(session.id, { browserEnabled: !browserOn })
                    }
                    className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] transition disabled:opacity-40 [&_svg]:size-3 ${
                      browserOn
                        ? 'border-line text-fg-2 hover:border-line-strong hover:text-fg'
                        : 'border-line/60 text-fg-2/50 line-through hover:text-fg-2'
                    }`}
                  >
                    <IconGlobe />
                    {!compact && <span>Aperçu</span>}
                  </button>
                )}
              </span>
            );
          })()}
        </div>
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

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" onScroll={onScroll}>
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
            ref={content}
            className={`cv-children mx-auto flex max-w-3xl flex-col gap-4 ${
              compact ? 'px-4 py-4' : 'px-6 py-6'
            }`}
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
                case 'user': {
                  const cp = checkpoints.find((c) => c.eventSeq === item.seq - 1);
                  return (
                    <div key={`user-${item.seq}`} className="group/msg flex flex-col items-end gap-1">
                      <Message item={item} />
                      {cp && !working && !archived && (
                        <button
                          type="button"
                          onClick={() => setRewindTarget(cp)}
                          data-testid="checkpoint-rewind-btn"
                          title="Revenir aux fichiers et à la conversation juste avant ce message"
                          className="rounded px-1.5 py-0.5 text-[11px] text-fg-2 opacity-0 transition group-hover/msg:opacity-100 hover:bg-panel-3 hover:text-fg focus-visible:opacity-100"
                        >
                          ↺ Revenir ici
                        </button>
                      )}
                    </div>
                  );
                }
                case 'assistant':
                  return <Message key={`assistant-${item.id}`} item={item} />;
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
                case 'memory':
                  return <MemoryPill key={`mem-${item.seq}`} item={item} />;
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
        focusKey={session.id}
        value={draft}
        onChange={(v) => store.actions.setCodeDraft(session.id, v)}
        autoFocus={isActive}
        listFiles={(pid, q) => controller.listFiles(pid, q)}
        onMode={(m) => void controller.setMode(session.id, m)}
        onUploadMedia={(file, name, mediaType) => controller.uploadMedia(file, name, mediaType)}
        onSend={(text, attachments, mediaIds) =>
          void controller.sendCode(session.id, text, attachments, mediaIds)
        }
        onStop={() => void controller.interrupt(session.id)}
      />
      {rewindTarget && (
        <ConfirmDialog
          title="Revenir à ce checkpoint ?"
          text={`Les fichiers du dossier et la conversation seront restaurés exactement comme avant « ${rewindTarget.label} ». Les modifications ultérieures seront annulées.`}
          confirmLabel="Restaurer"
          onCancel={() => setRewindTarget(null)}
          onConfirm={() => {
            const target = rewindTarget;
            setRewindTarget(null);
            void controller.rewindToCheckpoint(session.id, target.id);
          }}
        />
      )}
      {orchestratorModalOpen && (
        <OrchestratorConfigModal
          sessionEnabled={Boolean(session.orchestratorEnabled)}
          working={Boolean(working)}
          config={settings.orchestrator}
          settings={settings}
          providers={providers}
          onToggleSession={(next) =>
            void controller.setSessionTools(session.id, { orchestratorEnabled: next })
          }
          onUpdateConfig={(next) => void app.updateSettings({ orchestrator: next })}
          onClose={() => setOrchestratorModalOpen(false)}
        />
      )}
    </section>
  );
}
