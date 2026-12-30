import { Button, EffortBar, Select } from '@lumio/ui';
import type { CheckpointInfo, Effort, Provider } from '@lumio/protocol';
import { choiceOf, effortControl, groupModels } from '../chat/effort';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { useStore } from 'zustand';
import { RelayActions, relayTargets } from '../app/QuotaRelay';
import { ErrorCard } from '../chat/ErrorCards';
import {
  MemoryPill,
  Message,
  Skeleton,
  Thinking,
  type ConversationIdentity,
} from '../chat/ConversationView';
import { MessageQueue } from '../chat/MessageQueue';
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
  providerSelectOptions,
} from '../app/providers-ui';
import { CompactedDivider, ContextMeter } from '../chat/ContextMeter';
import { EmptyState } from '../shell/EmptyState';
import { DismissibleNotice } from '../shell/Notice';
import {
  IconArrowRight,
  IconBranch,
  IconCode,
  IconFlow,
  IconGlobe,
  IconPlug,
} from '../shell/icons';
import { McpIndicator } from '../mcp/McpIndicator';
import { CodeComposer } from './CodeComposer';
import { PermissionRequestCard } from './CodePermission';
import { OrchestratorConfigModal } from './OrchestratorConfigModal';
import { ToolCard } from './ToolCard';
import { withSummaries } from './tools';

const EMPTY_CHECKPOINTS: CheckpointInfo[] = [];

/** Points de départ proposés sur une session vide : ils remplissent le brouillon, sans rien envoyer. */
const STARTERS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: 'Explorer le projet',
    prompt: 'Explore ce projet et explique-moi son architecture en quelques points.',
  },
  {
    label: 'Trouver des bugs',
    prompt: 'Cherche les bugs probables dans ce projet et propose des correctifs.',
  },
  {
    label: 'Écrire des tests',
    prompt: 'Ajoute des tests pour les parties les moins couvertes du projet.',
  },
  {
    label: 'Relire mes changements',
    prompt: 'Relis mes changements non commités et signale les problèmes éventuels.',
  },
];

const Kbd = ({ children }: { children: string }) => (
  <kbd className="rounded-md border border-line-strong/80 bg-panel px-1.5 py-0.5 font-mono text-[10px] text-fg-2">
    {children}
  </kbd>
);

export interface CodeConversationProps {
  sessionId: string | null;
  paneId?: string;
  /** Seul le volet actif intercepte Échap et prend le focus au changement de session. */
  isActive?: boolean;
  /** En-tête et marges plus compacts quand plusieurs volets sont affichés côte à côte. */
  compact?: boolean;
  /** Masque l'en-tête propre quand la vue est intégrée dans un conteneur qui a déjà son en-tête (ex. Lumy). */
  embedded?: boolean;
  /** Personnalise l'identité visuelle de l'assistant (nom, avatar, texte de réflexion). */
  identity?: ConversationIdentity;
  /** Contenu d'accueil personnalisé quand la session est vide. */
  emptyState?: ReactNode;
}

export function CodeConversation({
  sessionId,
  paneId,
  isActive = true,
  compact = false,
  embedded = false,
  identity,
  emptyState,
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

  const {
    scroller,
    content,
    onScroll: onStickScroll,
  } = useStickToBottom({
    conversationKey: sessionId,
    loaded,
    contentDeps: [entries, thinking],
  });
  // Bouton « aller au dernier message » : visible dès que l'utilisateur a remonté loin dans l'historique.
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const onScroll = () => {
    onStickScroll();
    const el = scroller.current;
    if (!el) return;
    const away = el.scrollHeight - el.scrollTop - el.clientHeight > 240;
    setAwayFromBottom((prev) => (prev === away ? prev : away));
  };
  const jumpToBottom = () => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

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

  const caps = capabilitiesOf(session.provider, providers);
  const models = modelsForProvider(session.provider, providers, settings);
  const curModel = session.model ?? models[0]?.id ?? settings.defaultCodeModel;
  const choices = groupModels(models);
  const effortCtl = effortControl(choices, curModel, session.effort);
  const fresh = (events ?? []).length === 0 && !working;
  const modelDisabled = !caps.switchModelMidSession && !fresh;
  const changeModel = (model: string) =>
    caps.switchModelMidSession
      ? void controller.setModel(session.id, model)
      : void controller.switchCodeProvider(session.id, session.provider, model);

  const orchOn = Boolean(session.orchestratorEnabled);
  const enabledProvs = enabledProviderList(settings, providers);
  const activeWorkerCount = settings.orchestrator.workers.filter(
    (w) => w.enabled && enabledProvs.includes(w.provider),
  ).length;
  const runningSubs =
    orchestratorState?.runs.filter((r) => r.status === 'running' || r.status === 'queued').length ??
    0;
  const mcpOn = session.toolsEnabled ?? true;
  const browserOn = session.browserEnabled ?? settings.browserForAgent;

  const composerToolbar = (
    <>
      <span aria-hidden className="mx-0.5 hidden h-3.5 w-px bg-line/80 sm:inline-block" />
      {/* Le CLI se choisit tant que la session n'a encore rien échangé. */}
      {fresh && enabledProvs.length > 1 ? (
        <Select
          variant="ghost"
          placement="top"
          value={session.provider}
          ariaLabel="CLI de la session"
          testId="session-provider-select"
          title="Choisir le CLI de cette session (avant le premier message)"
          options={providerSelectOptions(enabledProvs, { vendor: true })}
          onChange={(v) => void controller.switchCodeProvider(session.id, v as Provider)}
        />
      ) : (
        <span className="inline-flex h-7 items-center px-1.5">
          <ProviderBadge provider={session.provider} />
        </span>
      )}
      <Select
        variant="ghost"
        placement="top"
        value={choiceOf(choices, curModel)?.id ?? curModel}
        ariaLabel="Modèle de la session"
        testId="session-model-select"
        disabled={modelDisabled}
        title={
          modelDisabled
            ? `${PROVIDER_INFO[session.provider].name} ne permet pas de changer de modèle en cours de session.`
            : 'Changer de modèle pour le tour suivant'
        }
        options={modelSelectOptions(choices, session.provider)}
        searchPlaceholder="Rechercher un modèle…"
        onChange={changeModel}
        className="max-w-[12rem]"
      />
      {effortCtl && (
        <EffortBar
          stops={effortCtl.stops}
          value={effortCtl.current}
          testId="session-effort"
          disabled={modelDisabled && !choiceOf(choices, curModel)?.efforts}
          title="Effort de réflexion : de faible (rapide) à élevé (approfondi)"
          onChange={(v) => {
            const r = effortCtl.apply(v as Effort);
            if ('model' in r) changeModel(r.model);
            else void controller.setEffort(session.id, r.effort);
          }}
        />
      )}
      <span className="hidden shrink-0 items-center gap-1 sm:inline-flex">
        {session.toolsEnabled === false ? (
          <button
            type="button"
            aria-pressed={false}
            data-testid="code-toggle-mcp"
            disabled={Boolean(working)}
            title="Serveurs MCP coupés pour cette session (cliquer pour réactiver)"
            onClick={() => void controller.setSessionTools(session.id, { toolsEnabled: true })}
            className="inline-flex h-6.5 items-center gap-1 rounded-md px-1.5 text-[11px] text-fg-2/50 line-through transition hover:bg-panel-3 hover:text-fg disabled:opacity-40 [&_svg]:size-3"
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
            onClick={() => void controller.setSessionTools(session.id, { toolsEnabled: false })}
            className="inline-flex h-6.5 items-center gap-1 rounded-md bg-panel-3/80 px-1.5 text-[11px] text-fg-2 transition hover:bg-panel-3 hover:text-fg disabled:opacity-40 [&_svg]:size-3"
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
            className={`inline-flex h-6.5 items-center gap-1 rounded-md px-1.5 text-[11px] transition disabled:opacity-40 [&_svg]:size-3 ${
              browserOn
                ? 'bg-panel-3/80 text-fg-2 hover:bg-panel-3 hover:text-fg'
                : 'text-fg-2/50 line-through hover:bg-panel-3 hover:text-fg-2'
            }`}
          >
            <IconGlobe />
            {!compact && <span>Web</span>}
          </button>
        )}
      </span>
      {embedded && <ContextMeter sessionId={session.id} provider={session.provider} />}
    </>
  );

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg" aria-label="Session de code">
      {!embedded && (
        <header
          className={`flex shrink-0 items-center gap-2 border-b border-line/60 bg-panel/35 max-md:gap-1 max-md:px-2.5 ${
            compact ? 'h-8.5 px-3' : 'h-9 px-4'
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {project && (
              <span className="truncate font-display text-xs font-semibold text-fg">
                {project.name}
              </span>
            )}
            {session.branch && (
              <span
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line/80 bg-panel-2/80 px-2 py-0.5 font-mono text-[10.5px] text-accent max-md:max-w-[6.5rem] [&_svg]:size-3"
                data-testid="session-branch"
              >
                <IconBranch />
                <span className="max-w-[10rem] truncate">{session.branch}</span>
              </span>
            )}
            <h1
              className="min-w-0 truncate text-xs text-fg-2"
              data-testid="code-title"
            >
              {session.title}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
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
              className={`inline-flex h-6.5 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition [&_svg]:size-3 ${
                orchOn
                  ? 'border-accent/50 bg-accent/12 text-accent hover:bg-accent/20'
                  : 'border-transparent text-fg-2 hover:bg-panel-3 hover:text-fg'
              }`}
            >
              {runningSubs > 0 ? (
                <span aria-hidden className="thinking-dot size-1.5 rounded-full bg-accent" />
              ) : (
                <IconFlow />
              )}
              <span className={compact ? 'hidden sm:inline' : ''}>Orchestrateur</span>
              {orchOn && (
                <span className="font-mono text-[10px]">
                  {runningSubs > 0
                    ? `${runningSubs} actif${runningSubs > 1 ? 's' : ''}`
                    : activeWorkerCount}
                </span>
              )}
            </button>
            <McpIndicator sessionId={session.id} projectId={session.projectId} />
            <ContextMeter sessionId={session.id} provider={session.provider} />
          </div>
        </header>
      )}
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

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" onScroll={onScroll}>
          {!loaded ? (
            <Skeleton />
          ) : entries.length === 0 && !thinking ? (
            emptyState ?? (
              <EmptyState
                icon={<IconCode />}
                title="Que doit faire Lumio ?"
                text={
                  project
                    ? `Décris la tâche à réaliser dans « ${project.name} », ou pars d’une suggestion.`
                    : 'Décris la tâche à réaliser, ou pars d’une suggestion.'
                }
                action={
                  <div className="flex max-w-xl flex-col items-center gap-4">
                    <div className="flex flex-wrap justify-center gap-2" data-testid="code-starters">
                      {STARTERS.map((st) => (
                        <button
                          key={st.label}
                          type="button"
                          disabled={unavailable || archived}
                          onClick={(e) => {
                            const root = e.currentTarget.closest('section');
                            store.actions.setCodeDraft(session.id, st.prompt);
                            requestAnimationFrame(() =>
                              root?.querySelector<HTMLTextAreaElement>('textarea')?.focus(),
                            );
                          }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line-strong/80 bg-panel px-3 text-xs text-fg-2 transition hover:border-accent/60 hover:bg-panel-3 hover:text-fg disabled:opacity-50 [&_svg]:size-3 [&_svg]:text-accent"
                        >
                          {st.label}
                          <IconArrowRight />
                        </button>
                      ))}
                    </div>
                    <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-[11px] text-fg-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <Kbd>@</Kbd> joindre un fichier
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Kbd>Maj+Tab</Kbd> changer de mode
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Kbd>Échap</Kbd> interrompre
                      </span>
                    </p>
                  </div>
                }
              />
            )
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
                      className="mx-auto inline-flex items-center gap-2 rounded-full border border-line/70 bg-panel/70 px-3 py-1 text-xs text-fg-2"
                      data-testid="turn-summary"
                    >
                      <span>
                        {s.files} fichier{s.files > 1 ? 's' : ''} modifié{s.files > 1 ? 's' : ''}
                      </span>
                      <span className="font-mono text-ok">+{s.added}</span>
                      <span className="font-mono text-danger">−{s.removed}</span>
                    </p>
                  );
                }
                const item = entry.item;
                switch (item.kind) {
                  case 'user': {
                    const cp = checkpoints.find((c) => c.eventSeq === item.seq - 1);
                    return (
                      <div
                        key={`user-${item.seq}`}
                        className="group/msg flex flex-col items-end gap-1"
                      >
                        <Message item={item} identity={identity} />
                        {cp && !working && !archived && (
                          <button
                            type="button"
                            onClick={() => setRewindTarget(cp)}
                            data-testid="checkpoint-rewind-btn"
                            title="Revenir aux fichiers et à la conversation juste avant ce message"
                            className="rounded px-1.5 py-0.5 text-[11px] text-fg-2 opacity-0 transition group-hover/msg:opacity-100 pointer-coarse:opacity-100 max-md:min-h-9 max-md:px-2.5 max-md:opacity-100 hover:bg-panel-3 hover:text-fg focus-visible:opacity-100"
                          >
                            ↺ Revenir ici
                          </button>
                        )}
                      </div>
                    );
                  }
                  case 'assistant':
                    return <Message key={`assistant-${item.id}`} item={item} identity={identity} />;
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
                      <ErrorCard
                        key={`e-${item.seq}`}
                        item={item}
                        provider={session.provider}
                        relay={
                          !working &&
                          item === items.at(-1) && (
                            <RelayActions
                              targets={relayTargets(session.provider, settings, providers)}
                              onRelay={(p) => controller.relaySession(session.id, p)}
                            />
                          )
                        }
                      />
                    );
                  case 'interrupted':
                    return (
                      <p
                        key={`i-${item.seq}`}
                        className="mx-auto rounded-full border border-line/70 bg-panel/70 px-3 py-1 text-center text-xs text-fg-2"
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
              {thinking && !waitingPerm && <Thinking label={identity?.thinkingLabel} />}
            </div>
          )}
        </div>
        {awayFromBottom && entries.length > 0 && (
          <button
            type="button"
            onClick={jumpToBottom}
            data-testid="jump-to-latest"
            aria-label="Aller au dernier message"
            className="msg-in absolute bottom-3 left-1/2 inline-flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full border border-line-strong bg-panel/95 px-3 text-xs text-fg shadow-[var(--shadow-pop)] backdrop-blur transition hover:border-accent/60 hover:text-accent [&_svg]:size-3.5 [&_svg]:rotate-90"
          >
            <IconArrowRight />
            Dernier message
            {working && (
              <span aria-hidden className="thinking-dot size-1.5 rounded-full bg-accent" />
            )}
          </button>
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
        toolbar={composerToolbar}
        onChange={(v) => store.actions.setCodeDraft(session.id, v)}
        autoFocus={isActive}
        listFiles={(pid, q) => controller.listFiles(pid, q)}
        onMode={(m) => void controller.setMode(session.id, m)}
        onUploadMedia={(file, name, mediaType) => controller.uploadMedia(file, name, mediaType)}
        onSend={(text, attachments, mediaIds) =>
          void controller.sendCode(session.id, text, attachments, mediaIds)
        }
        onQueue={(text, attachments, mediaIds) =>
          controller.queueMessage(session.id, text, attachments, mediaIds)
        }
        queue={
          <MessageQueue
            key={session.id}
            items={session.queue ?? []}
            working={Boolean(working)}
            disabled={unavailable || archived}
            onRun={() => void controller.runQueue(session.id)}
            onRemove={(id) => void controller.removeQueued(session.id, id)}
            onUpdate={(id, text) => controller.updateQueued(session.id, id, text)}
            onHold={(id, held) => void controller.holdQueued(session.id, id, held)}
          />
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
