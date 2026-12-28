import { EffortBar, LogoMark, Select } from '@lumio/ui';
import type { Effort, PermissionMode, Provider } from '@lumio/protocol';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import {
  PROVIDER_INFO,
  capabilitiesOf,
  enabledProviderList,
  modelSelectOptions,
  modelsForProvider,
} from '../app/providers-ui';
import { ToolCard } from '../code/ToolCard';
import {
  IconBrain,
  IconCode,
  IconFileText,
  IconGlobe,
  IconPanelLeft,
  IconPlug,
  IconSparkles,
  IconStop,
  IconVolume,
} from '../shell/icons';
import { DismissibleNotice } from '../shell/Notice';
import { Composer } from './Composer';
import { choiceOf, effortControl, groupModels } from './effort';
import { CompactedDivider, ContextMeter } from './ContextMeter';
import { ErrorCard, PermissionCard } from './ErrorCards';
import { ArtifactCard } from '../artifacts/ArtifactCard';
import { Markdown } from './Markdown';
import { MessageMedia } from './MediaTray';
import { useChat, useRuntime, useVoice } from './runtime';
import { VoiceChatOverlay } from '../voice/VoiceChatOverlay';
import { buildTranscript, isThinking, type TranscriptItem } from './transcript';
import { useStickToBottom } from './useStickToBottom';

export function MemoryPill({
  item,
}: {
  item: Extract<TranscriptItem, { kind: 'memory' }>;
}) {
  const { memory } = useRuntime();
  const [expanded, setExpanded] = useState(false);
  const [undoneIds, setUndoneIds] = useState<Set<string>>(() => new Set());

  const undoOne = (entry: (typeof item.entries)[number]) => {
    setUndoneIds((prev) => new Set(prev).add(entry.memoryId));
    if (entry.action === 'forgotten') void memory.restore(entry.memoryId);
    else void memory.remove(entry.memoryId);
  };

  if (item.entries.length === 1) {
    const e = item.entries[0]!;
    const undone = undoneIds.has(e.memoryId);
    const label =
      e.action === 'forgotten'
        ? 'Souvenir oublié'
        : e.action === 'updated' || e.action === 'superseded'
          ? 'Mémoire mise à jour'
          : 'Mémoire enregistrée';
    return (
      <div
        data-testid="memory-pill"
        className="mx-auto flex max-w-2xl items-center gap-2 rounded-full border border-line bg-panel px-3 py-1.5 text-xs text-fg-2"
      >
        <span className="shrink-0 text-accent [&_svg]:size-3.5" aria-hidden>
          <IconBrain />
        </span>
        <span className="shrink-0 font-medium text-fg">{label} :</span>
        <span className={`min-w-0 flex-1 truncate ${undone ? 'line-through opacity-60' : ''}`}>
          {e.content}
        </span>
        {!undone ? (
          <button
            type="button"
            onClick={() => undoOne(e)}
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-accent hover:bg-panel-3"
          >
            Annuler
          </button>
        ) : (
          <span className="shrink-0 text-[11px] text-fg-2">Annulé</span>
        )}
      </div>
    );
  }

  const remaining = item.entries.filter((e) => !undoneIds.has(e.memoryId));
  return (
    <div
      data-testid="memory-pill"
      className="mx-auto w-full max-w-2xl rounded-2xl border border-line bg-panel px-3 py-1.5 text-xs text-fg-2"
    >
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-accent [&_svg]:size-3.5" aria-hidden>
          <IconBrain />
        </span>
        <span className="min-w-0 flex-1 font-medium text-fg">
          Mémoire mise à jour · {item.entries.length} faits
        </span>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-fg-2 hover:bg-panel-3 hover:text-fg"
        >
          {expanded ? 'Masquer' : 'Voir'}
        </button>
        {remaining.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              for (const e of remaining) undoOne(e);
            }}
            className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-accent hover:bg-panel-3"
          >
            Tout annuler
          </button>
        ) : (
          <span className="shrink-0 text-[11px] text-fg-2">Annulés</span>
        )}
      </div>
      {expanded && (
        <ul className="mt-2 space-y-1.5 border-t border-line pt-2">
          {item.entries.map((e) => {
            const undone = undoneIds.has(e.memoryId);
            return (
              <li key={`${e.seq}-${e.memoryId}`} className="flex items-start gap-2">
                <span className={`min-w-0 flex-1 ${undone ? 'line-through opacity-60' : ''}`}>
                  {e.content}
                </span>
                {!undone ? (
                  <button
                    type="button"
                    onClick={() => undoOne(e)}
                    className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-accent hover:bg-panel-3"
                  >
                    Annuler
                  </button>
                ) : (
                  <span className="shrink-0 text-[11px] text-fg-2">Annulé</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export interface ConversationIdentity {
  name: string;
  avatar?: ReactNode;
  thinkingLabel?: string;
}

export interface ConversationViewProps {
  /** Masque l'en-tête propre (titre + jauge) quand la vue est intégrée dans un conteneur qui a déjà son en-tête (ex. Lumy). */
  embedded?: boolean;
  /** Personnalise l'identité visuelle de l'assistant (nom, avatar, texte de réflexion). */
  identity?: ConversationIdentity;
  /** Contenu d'accueil personnalisé quand la conversation est vide. */
  emptyState?: ReactNode;
  /** Affiche un bouton pour rouvrir la colonne Conversations lorsqu'elle est repliée. */
  listCollapsed?: boolean;
  onToggleList?: () => void;
}

export function Thinking({ label = 'Lumio réfléchit…' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="thinking"
      className="flex items-center gap-2 text-sm text-fg-2"
    >
      <span className="flex gap-1" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="thinking-dot size-1.5 rounded-full bg-accent"
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </span>
      {label}
    </div>
  );
}

export function Message({
  item,
  speaking,
  onToggleSpeak,
  identity,
}: {
  item: Extract<TranscriptItem, { kind: 'user' | 'assistant' }>;
  speaking?: boolean;
  onToggleSpeak?: () => void;
  identity?: ConversationIdentity;
}) {
  if (item.kind === 'user') {
    return (
      <div className="msg-in flex justify-end" data-testid="msg-user">
        <div className="max-w-[82%] rounded-2xl rounded-br-md border border-line-strong/65 bg-panel-3/90 px-4 py-2.5 text-[0.925rem] leading-relaxed break-words whitespace-pre-wrap text-fg shadow-[var(--shadow-card)]">
          {item.media && item.media.length > 0 && <MessageMedia media={item.media} />}
          {item.text}
        </div>
      </div>
    );
  }
  return (
    <div
      className="group/assistant msg-in flex gap-3.5"
      data-testid="msg-assistant"
      data-streaming={item.streaming}
    >
      {identity?.avatar ? (
        <span className="mt-0.5 shrink-0">{identity.avatar}</span>
      ) : (
        <LogoMark size={24} className="mt-1 max-md:hidden" />
      )}
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2 text-xs font-medium text-fg-2">
          <span>{identity?.name ?? 'Lumio'}</span>
          {!item.streaming && item.text.trim() && onToggleSpeak && (
            <button
              type="button"
              onClick={onToggleSpeak}
              aria-label={speaking ? 'Arrêter la lecture' : 'Écouter la réponse'}
              title={speaking ? 'Arrêter la lecture' : 'Écouter avec la voix de Lumio'}
              data-testid="msg-speak"
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition ${
                speaking
                  ? 'bg-accent/15 text-accent opacity-100'
                  : 'text-fg-2 opacity-0 pointer-coarse:opacity-100 group-hover/assistant:opacity-100 focus-visible:opacity-100 hover:bg-panel-3 hover:text-fg'
              }`}
            >
              {speaking ? <IconStop /> : <IconVolume />}
            </button>
          )}
        </div>
        <Markdown text={item.text} />
        {item.streaming && (
          <span
            aria-hidden
            className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-accent align-middle"
          />
        )}
      </div>
    </div>
  );
}

const SUGGESTIONS = [
  {
    icon: <IconCode />,
    title: 'Prototype web',
    text: 'Crée une jolie page HTML de présentation pour un café de quartier.',
  },
  {
    icon: <IconFileText />,
    title: 'Plan structuré',
    text: 'Rédige en Markdown un plan de projet clair avec des étapes et des échéances.',
  },
  {
    icon: <IconGlobe />,
    title: 'Recherche web',
    text: 'Ouvre le navigateur et résume-moi les dernières actualités sur un sujet de mon choix.',
  },
  {
    icon: <IconSparkles />,
    title: 'Explication claire',
    text: 'Explique-moi simplement comment fonctionne le chiffrement SSH.',
  },
] as const;

function Welcome({
  toolsOn,
  onPick,
  disabled,
}: {
  toolsOn: boolean;
  onPick: (text: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center gap-6 px-6 pb-8 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl border border-line-strong/80 bg-panel shadow-[var(--shadow-card)]">
        <LogoMark size={30} />
      </div>
      <div>
        <h2 className="text-[22px] font-semibold tracking-[-0.025em] text-fg">
          Comment puis-je t’aider ?
        </h2>
        <p className="mx-auto mt-2 max-w-md text-[13px] leading-relaxed text-fg-2">
          {toolsOn
            ? 'Serveurs MCP, mémoire et navigateur intégré prêts. Ajuste le modèle et les outils sous la zone de saisie.'
            : 'Pose une question : réponses en streaming avec aperçu HTML, SVG et Markdown.'}
        </p>
      </div>
      <div className="grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
        {SUGGESTIONS.map((sg) => (
          <button
            key={sg.title}
            type="button"
            disabled={disabled}
            data-testid="suggestion"
            onClick={() => onPick(sg.text)}
            className="group flex items-start gap-3 rounded-xl border border-line/85 bg-panel/85 p-3.5 text-left transition hover:border-line-strong hover:bg-panel hover:shadow-[var(--shadow-card)] disabled:opacity-50"
          >
            <span
              aria-hidden
              className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-accent/12 text-accent ring-1 ring-inset ring-accent/20 transition group-hover:bg-accent/18 [&_svg]:size-4"
            >
              {sg.icon}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-semibold text-fg">{sg.title}</span>
              <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-fg-2 transition group-hover:text-fg">
                {sg.text}
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Skeleton() {
  return (
    <div
      className="mx-auto max-w-3xl animate-pulse space-y-4 p-6"
      aria-busy="true"
      aria-label="Chargement de la conversation"
      data-testid="conv-skeleton"
    >
      <div className="ml-auto h-10 w-1/2 rounded-2xl bg-panel-3" />
      <div className="h-4 w-3/4 rounded bg-panel-3" />
      <div className="h-4 w-2/3 rounded bg-panel-3" />
      <div className="h-4 w-1/2 rounded bg-panel-3" />
    </div>
  );
}

export function ConversationView({
  embedded = false,
  identity,
  emptyState,
  listCollapsed = false,
  onToggleList,
}: ConversationViewProps = {}) {
  const { controller, engine, store, browser, voice } = useRuntime();
  const dictating = useVoice((s) => s.dictating);
  const speakingMessageId = useVoice((s) => s.speakingMessageId);
  const selectedId = useChat((s) => s.selectedId);
  const session = useChat((s) => (s.selectedId ? s.sessions[s.selectedId] : undefined));
  const events = useChat((s) => (s.selectedId ? s.events[s.selectedId] : undefined));
  const loaded = useChat((s) => (s.selectedId ? Boolean(s.loaded[s.selectedId]) : true));
  const link = useChat((s) => s.link);
  const coreState = useChat((s) => s.core?.state);
  const settings = useChat((s) => s.settings);
  const providers = useChat((s) => s.providers);
  const enabledProviders = useMemo(
    () => enabledProviderList(settings, providers),
    [settings, providers],
  );
  const pickedProvider = useChat((s) => s.draftChatProvider);
  const setDraftProvider = store.actions.setDraftChatProvider;
  const draftProvider: Provider =
    pickedProvider && enabledProviders.includes(pickedProvider)
      ? pickedProvider
      : enabledProviders.includes(settings.defaultChatProvider)
        ? settings.defaultChatProvider
        : enabledProviders[0]!;
  const provider: Provider = session?.provider ?? draftProvider;
  const caps = capabilitiesOf(provider, providers);
  const availableModels = useMemo(
    () => modelsForProvider(provider, providers, settings),
    [provider, providers, settings],
  );
  const pickedModel = useChat((s) => s.draftChatModel);
  const setDraftModel = store.actions.setDraftChatModel;
  const fallbackModel =
    (provider === settings.defaultChatProvider ? settings.defaultChatModel : undefined) ??
    availableModels[0]?.id ??
    settings.defaultModel;
  const draftModel =
    pickedModel && availableModels.some((m) => m.id === pickedModel) ? pickedModel : fallbackModel;
  const model = session?.model ?? draftModel;
  const choices = useMemo(() => groupModels(availableModels), [availableModels]);
  const [draftMode, setDraftMode] = useState<PermissionMode>(controller.draftMode);
  const draftEffort = useChat((s) => s.draftChatEffort);
  const draftTools = useChat((s) => s.draftChatTools);
  const draftBrowser = useChat((s) => s.draftChatBrowser);
  const draftMemory = useChat((s) => s.draftChatMemory);
  const effort = session ? session.effort : (draftEffort ?? settings.defaultChatEffort);
  const effortCtl = effortControl(choices, model, effort);
  const modelChoice = choiceOf(choices, model);
  const chatTools = settings.chatTools !== false;
  const mcpCount = useChat((s) => s.mcp.servers.filter((m) => m.enabled && m.enabledGlobal).length);
  const browserPresent = useStore(browser.store, (b) => b.state.available);
  const effectiveToolsOn = (session ? session.toolsEnabled : draftTools) ?? chatTools;
  const effectiveBrowserOn =
    (session ? session.browserEnabled : draftBrowser) ?? (chatTools && settings.browserForAgent);
  const effectiveMemoryOn = (session ? session.memoryEnabled : draftMemory) ?? settings.memoryEnabled;
  const modelChangeDisabled = Boolean(session) && !caps.switchModelMidSession;

  const items = useMemo(() => buildTranscript(events ?? []), [events]);
  const working = session?.status === 'working' || session?.status === 'waiting';
  const thinking = isThinking(items, session?.status);

  // Défilement collant : repart toujours en bas à l'ouverture/changement de conversation et suit le streaming.
  const { scroller, content, onScroll } = useStickToBottom({
    conversationKey: selectedId,
    loaded,
    contentDeps: [items, thinking],
  });

  const unavailable = link !== 'open' || coreState === 'failed' || coreState === 'restarting';

  useEffect(() => {
    voice.updateSendContext({ model, provider, effort });
  }, [voice, model, provider, effort]);
  const reason =
    coreState === 'failed'
      ? 'Le cœur est arrêté'
      : link !== 'open'
        ? 'Reconnexion au cœur…'
        : undefined;

  const composerToolbar = (
    <>
      <Select
        variant="ghost"
        placement="top"
        value={provider}
        ariaLabel="Fournisseur"
        testId="chat-provider-select"
        disabled={Boolean(session)}
        title={
          session
            ? 'Le fournisseur est fixé à la création de la conversation.'
            : 'Choisir le fournisseur pour la nouvelle conversation'
        }
        leading={
          <span aria-hidden className={`size-2 rounded-full ${PROVIDER_INFO[provider].dotClass}`} />
        }
        options={enabledProviders.map((p) => ({
          value: p,
          label: PROVIDER_INFO[p].name,
          hint: PROVIDER_INFO[p].vendor,
        }))}
        onChange={(v) => {
          const nextP = v as Provider;
          setDraftProvider(nextP);
          const nextModels = modelsForProvider(nextP, providers, settings);
          setDraftModel(nextModels[0]?.id ?? null);
        }}
      />
      <Select
        variant="ghost"
        placement="top"
        value={modelChoice?.id ?? model}
        ariaLabel="Modèle"
        testId="chat-model-select"
        disabled={modelChangeDisabled}
        title={
          modelChangeDisabled
            ? `${PROVIDER_INFO[provider].name} ne permet pas de changer de modèle en cours de session.`
            : undefined
        }
        options={modelSelectOptions(choices)}
        searchPlaceholder="Rechercher un modèle…"
        onChange={(v) => {
          setDraftModel(v);
          void controller.setModel(selectedId, v);
        }}
        className="max-w-[11rem]"
      />
      {effortCtl && (
        <EffortBar
          stops={effortCtl.stops}
          value={effortCtl.current}
          testId="chat-effort"
          disabled={modelChangeDisabled && !modelChoice?.efforts}
          title="Effort de réflexion : de faible (rapide) à élevé (approfondi)"
          onChange={(v) => {
            const r = effortCtl.apply(v as Effort);
            if ('model' in r) {
              setDraftModel(r.model);
              void controller.setModel(selectedId, r.model);
            } else {
              void controller.setEffort(selectedId, r.effort);
            }
          }}
        />
      )}
      <span aria-hidden className="mx-0.5 hidden h-3.5 w-px bg-line/80 sm:inline-block" />
      <Select
        variant="ghost"
        placement="top"
        value={session ? session.permissionMode : draftMode}
        ariaLabel="Mode de permission"
        testId="chat-mode"
        title="Auto : les outils MCP sont acceptés sans demander"
        options={[
          { value: 'default', label: 'Demander' },
          { value: 'auto', label: 'Auto (MCP)' },
        ]}
        onChange={(v) => {
          const mode = v as PermissionMode;
          controller.setDraftMode(mode);
          setDraftMode(mode);
          if (selectedId) void controller.setMode(selectedId, mode);
        }}
      />
      <span data-testid="chat-tools-chip" className="hidden items-center gap-1 sm:inline-flex">
        {settings.memoryEnabled && (
          <button
            type="button"
            aria-pressed={effectiveMemoryOn}
            data-testid="chat-toggle-memory"
            disabled={Boolean(working)}
            title={
              effectiveMemoryOn
                ? 'Mémoire active sur cette conversation (cliquer pour passer en mode privé sans mémoire)'
                : 'Mode privé : mémoire désactivée sur cette conversation (cliquer pour réactiver)'
            }
            onClick={() =>
              void controller.setSessionTools(session?.id ?? null, {
                memoryEnabled: !effectiveMemoryOn,
              })
            }
            className={`inline-flex h-6.5 items-center gap-1 rounded-md px-1.5 text-[11px] transition disabled:opacity-40 [&_svg]:size-3 ${
              effectiveMemoryOn
                ? 'bg-accent/10 text-fg hover:bg-accent/15'
                : 'text-fg-2/50 line-through hover:bg-panel-3 hover:text-fg-2'
            }`}
          >
            <IconBrain />
            {effectiveMemoryOn ? 'Mémoire' : 'Privé'}
          </button>
        )}
        {mcpCount > 0 && (
          <button
            type="button"
            aria-pressed={effectiveToolsOn}
            data-testid="chat-toggle-mcp"
            disabled={Boolean(working)}
            title={
              effectiveToolsOn
                ? 'Serveurs MCP actifs dans cette conversation (cliquer pour couper et économiser des tokens)'
                : 'Serveurs MCP désactivés pour cette conversation (cliquer pour réactiver)'
            }
            onClick={() =>
              void controller.setSessionTools(session?.id ?? null, {
                toolsEnabled: !effectiveToolsOn,
              })
            }
            className={`inline-flex h-6.5 items-center gap-1 rounded-md px-1.5 text-[11px] transition disabled:opacity-40 [&_svg]:size-3 ${
              effectiveToolsOn
                ? 'bg-panel-3/90 text-fg-2 hover:text-fg'
                : 'text-fg-2/50 line-through hover:bg-panel-3 hover:text-fg-2'
            }`}
          >
            <IconPlug />
            {mcpCount} MCP
          </button>
        )}
        {browserPresent && settings.browserForAgent && (
          <button
            type="button"
            aria-pressed={effectiveBrowserOn}
            data-testid="chat-toggle-browser"
            disabled={Boolean(working)}
            title={
              effectiveBrowserOn
                ? 'Navigateur intégré actif dans cette conversation (cliquer pour couper et économiser des tokens)'
                : 'Navigateur intégré désactivé pour cette conversation (cliquer pour réactiver)'
            }
            onClick={() =>
              void controller.setSessionTools(session?.id ?? null, {
                browserEnabled: !effectiveBrowserOn,
              })
            }
            className={`inline-flex h-6.5 items-center gap-1 rounded-md px-1.5 text-[11px] transition disabled:opacity-40 [&_svg]:size-3 ${
              effectiveBrowserOn
                ? 'bg-panel-3/90 text-fg-2 hover:text-fg'
                : 'text-fg-2/50 line-through hover:bg-panel-3 hover:text-fg-2'
            }`}
          >
            <IconGlobe />
            Web
          </button>
        )}
      </span>
      {embedded && session && <ContextMeter sessionId={session.id} provider={session.provider} />}
    </>
  );

  return (
    <>
      {!embedded && (
        <header className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line/70 px-4">
          {listCollapsed && onToggleList && (
            <button
              type="button"
              onClick={onToggleList}
              aria-label="Afficher la liste des conversations"
              title="Afficher la liste des conversations"
              data-testid="chat-list-expand"
              className="flex size-7 shrink-0 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg max-md:hidden"
            >
              <IconPanelLeft />
            </button>
          )}
          <h1
            className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight text-fg"
            data-testid="conv-title"
          >
            {session?.title ?? 'Nouveau chat'}
          </h1>
          {engine() === 'fake' && (
            <span
              className="shrink-0 rounded-md border border-warn/40 bg-warn/10 px-1.5 py-0.5 font-mono text-[10px] text-warn"
              title="Moteur de démonstration : aucun appel à Claude"
            >
              moteur fake
            </span>
          )}
          {session && <ContextMeter sessionId={session.id} provider={session.provider} />}
        </header>
      )}
      {!caps.chatNoTools && (
        <DismissibleNotice id={`chat-tools-${provider}`} testId="chat-tools-warning">
          {PROVIDER_INFO[provider].name} ne propose pas de mode « aucun outil » : le chat s’exécute{' '}
          {provider === 'codex'
            ? 'dans le mode le plus restrictif (read-only).'
            : 'en mode auto : rien de dangereux sans ton accord.'}
        </DismissibleNotice>
      )}

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" onScroll={onScroll}>
        {!loaded ? (
          <Skeleton />
        ) : items.length === 0 && !thinking ? (
          emptyState ?? (
            <Welcome
              toolsOn={chatTools}
              disabled={unavailable}
              onPick={(text) => void controller.send(text, model, provider, effort)}
            />
          )
        ) : (
          <div
            ref={content}
            className="cv-children mx-auto flex max-w-3xl flex-col gap-5 px-6 py-6 max-md:px-3 max-md:py-4"
            data-testid="transcript"
          >
            {items.map((item) => {
              switch (item.kind) {
                case 'user':
                case 'assistant':
                  return (
                    <Message
                      key={`${item.kind}-${item.kind === 'user' ? item.seq : item.id}`}
                      item={item}
                      identity={identity}
                      speaking={item.kind === 'assistant' && speakingMessageId === item.id}
                      onToggleSpeak={
                        item.kind === 'assistant'
                          ? () => {
                              if (speakingMessageId === item.id) voice.stopSpeaking();
                              else voice.speakText(item.text, { messageId: item.id });
                            }
                          : undefined
                      }
                    />
                  );
                case 'error':
                  return (
                    <ErrorCard key={`e-${item.seq}`} item={item} provider={session?.provider} />
                  );
                case 'permission':
                  return (
                    <PermissionCard
                      key={item.requestId}
                      item={item}
                      onRespond={(d) =>
                        session && void controller.respondPermission(session.id, item.requestId, d)
                      }
                    />
                  );
                case 'interrupted':
                  return (
                    <p
                      key={`i-${item.seq}`}
                      className="text-center text-xs text-fg-2"
                      data-testid="interrupted"
                    >
                      Réponse interrompue
                    </p>
                  );
                case 'compacted':
                  return <CompactedDivider key={`c-${item.seq}`} item={item} />;
                case 'memory':
                  return <MemoryPill key={`mem-${item.seq}`} item={item} />;
                case 'artifact':
                  return <ArtifactCard key={`art-${item.artifact.id}`} item={item} />;
                case 'tool':
                  return session ? <ToolCard key={item.id} item={item} cwd={session.cwd} /> : null;
              }
            })}
            {thinking && <Thinking label={identity?.thinkingLabel} />}
          </div>
        )}
      </div>

      <Composer
        disabled={unavailable}
        {...(reason ? { disabledReason: reason } : {})}
        working={Boolean(working)}
        focusKey={selectedId}
        dictating={dictating}
        toolbar={composerToolbar}
        onToggleDictation={(appendText) => {
          if (dictating) {
            void voice.stopDictation().then((spoken) => {
              if (spoken) appendText(spoken);
            });
          } else {
            void voice.startDictation();
          }
        }}
        onOpenVoiceChat={() => void voice.openVoiceChat({ model, provider, effort })}
        onUploadMedia={(file, name, mediaType) => controller.uploadMedia(file, name, mediaType)}
        onSend={(text, mediaIds) => void controller.send(text, model, provider, effort, mediaIds)}
        onStop={() => session && void controller.interrupt(session.id)}
      />
      <VoiceChatOverlay />
    </>
  );
}
