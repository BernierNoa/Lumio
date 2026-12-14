import { EffortBar, LogoMark, Select } from '@lumio/ui';
import type { Effort, PermissionMode, Provider } from '@lumio/protocol';
import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import {
  PROVIDER_INFO,
  capabilitiesOf,
  enabledProviderList,
  modelSelectOptions,
  modelsForProvider,
} from '../app/providers-ui';
import { ToolCard } from '../code/ToolCard';
import { IconBrain, IconChat, IconGlobe, IconPlug, IconStop, IconVolume } from '../shell/icons';
import { DismissibleNotice } from '../shell/Notice';
import { Composer } from './Composer';
import { choiceOf, effortControl, groupModels } from './effort';
import { CompactedDivider, ContextMeter } from './ContextMeter';
import { ErrorCard, PermissionCard } from './ErrorCards';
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

export function Thinking() {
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
      Lumio réfléchit…
    </div>
  );
}

export function Message({
  item,
  speaking,
  onToggleSpeak,
}: {
  item: Extract<TranscriptItem, { kind: 'user' | 'assistant' }>;
  speaking?: boolean;
  onToggleSpeak?: () => void;
}) {
  if (item.kind === 'user') {
    return (
      <div className="msg-in flex justify-end" data-testid="msg-user">
        <div className="max-w-[85%] rounded-2xl rounded-br-md border border-accent/30 bg-gradient-to-br from-accent/20 to-accent/10 px-4 py-2.5 text-[0.9375rem] leading-relaxed break-words whitespace-pre-wrap shadow-[var(--shadow-card)]">
          {item.media && item.media.length > 0 && <MessageMedia media={item.media} />}
          {item.text}
        </div>
      </div>
    );
  }
  return (
    <div className="msg-in flex gap-3" data-testid="msg-assistant" data-streaming={item.streaming}>
      <LogoMark size={28} className="mt-0.5 max-md:hidden" />
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2 text-xs font-medium text-fg-2">
          <span>Lumio</span>
          {!item.streaming && item.text.trim() && onToggleSpeak && (
            <button
              type="button"
              onClick={onToggleSpeak}
              aria-label={speaking ? 'Arrêter la lecture' : 'Écouter la réponse'}
              title={speaking ? 'Arrêter la lecture' : 'Écouter avec la voix de Lumio'}
              data-testid="msg-speak"
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition ${
                speaking ? 'bg-accent/15 text-accent' : 'text-fg-2 hover:bg-panel-3 hover:text-fg'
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
    title: 'Page web',
    text: 'Crée une jolie page HTML de présentation pour un café de quartier.',
  },
  {
    title: 'Document',
    text: 'Rédige en Markdown un plan de projet clair avec des étapes et des échéances.',
  },
  {
    title: 'Recherche',
    text: 'Ouvre le navigateur et résume-moi les dernières actualités sur un sujet de mon choix.',
  },
  { title: 'Explication', text: 'Explique-moi simplement comment fonctionne le chiffrement SSH.' },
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
    <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center gap-6 px-6 pb-10 text-center">
      <div className="flex size-16 items-center justify-center rounded-2xl border border-line-strong bg-panel text-accent shadow-accent [&_svg]:size-7">
        <IconChat />
      </div>
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-fg">Comment puis-je t’aider ?</h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-fg-2">
          {toolsOn
            ? 'Je peux utiliser tes serveurs MCP et le navigateur intégré, et te montrer pages HTML et documents Markdown en aperçu.'
            : 'Pose une question : les réponses arrivent en streaming, avec aperçu des pages HTML et des documents Markdown.'}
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
            className="group rounded-xl border border-line bg-panel px-4 py-3 text-left transition hover:border-accent/60 hover:bg-panel-3 disabled:opacity-50"
          >
            <div className="text-xs font-medium text-accent">{sg.title}</div>
            <div className="mt-1 text-sm leading-snug text-fg-2 transition group-hover:text-fg">
              {sg.text}
            </div>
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

export function ConversationView() {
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

  return (
    <>
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-1.5 max-md:min-h-0 max-md:py-2">
        <h1 className="min-w-[8rem] flex-1 truncate text-sm font-medium" data-testid="conv-title">
          {session?.title ?? 'Nouveau chat'}
        </h1>
        <span data-testid="chat-tools-chip" className="hidden items-center gap-1 md:inline-flex">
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
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition disabled:opacity-40 [&_svg]:size-3 ${
                effectiveMemoryOn
                  ? 'border-line bg-panel text-fg-2 hover:text-fg'
                  : 'border-line/60 bg-transparent text-fg-2/50 line-through hover:text-fg-2'
              }`}
            >
              <IconBrain />
              {effectiveMemoryOn ? 'Mémoire' : 'Sans mémoire'}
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
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition disabled:opacity-40 [&_svg]:size-3 ${
                  effectiveToolsOn
                    ? 'border-line bg-panel text-fg-2 hover:text-fg'
                    : 'border-line/60 bg-transparent text-fg-2/50 line-through hover:text-fg-2'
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
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition disabled:opacity-40 [&_svg]:size-3 ${
                  effectiveBrowserOn
                    ? 'border-line bg-panel text-fg-2 hover:text-fg'
                    : 'border-line/60 bg-transparent text-fg-2/50 line-through hover:text-fg-2'
                }`}
              >
              <IconGlobe />
              Navigateur
            </button>
          )}
        </span>
        {engine() === 'fake' && (
          <span
            className="rounded border border-warn/50 px-1.5 py-0.5 font-mono text-[10px] text-warn"
            title="Moteur de démonstration : aucun appel à Claude"
          >
            moteur fake
          </span>
        )}
        {/* Mobile : réglages de la conversation sur une ligne qui défile horizontalement. */}
        <div className="contents max-md:-mx-4 max-md:flex max-md:w-[calc(100%+2rem)] max-md:items-center max-md:gap-2 max-md:overflow-x-auto max-md:px-4 max-md:pb-0.5 max-md:[scrollbar-width:none] max-md:[&>*]:shrink-0">
          <Select
            value={provider}
            ariaLabel="Fournisseur"
            testId="chat-provider-select"
            disabled={Boolean(session)}
            align="right"
            title={
              session
                ? 'Le fournisseur est fixé à la création de la conversation.'
                : 'Choisir le fournisseur pour la nouvelle conversation'
            }
            leading={
              <span
                aria-hidden
                className={`size-2 rounded-full ${PROVIDER_INFO[provider].dotClass}`}
              />
            }
            options={enabledProviders.map((p) => ({
              value: p,
              label: `${PROVIDER_INFO[p].name} (${PROVIDER_INFO[p].vendor})`,
            }))}
            onChange={(v) => {
              const nextP = v as Provider;
              setDraftProvider(nextP);
              const nextModels = modelsForProvider(nextP, providers, settings);
              setDraftModel(nextModels[0]?.id ?? null);
            }}
          />
          <Select
            value={modelChoice?.id ?? model}
            ariaLabel="Modèle"
            testId="chat-model-select"
            disabled={modelChangeDisabled}
            align="right"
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
          <Select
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
          {session && <ContextMeter sessionId={session.id} provider={session.provider} />}
        </div>
      </header>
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
          <Welcome
            toolsOn={chatTools}
            disabled={unavailable}
            onPick={(text) => void controller.send(text, model, provider, effort)}
          />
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
                case 'tool':
                  return session ? <ToolCard key={item.id} item={item} cwd={session.cwd} /> : null;
              }
            })}
            {thinking && <Thinking />}
          </div>
        )}
      </div>

      <Composer
        disabled={unavailable}
        {...(reason ? { disabledReason: reason } : {})}
        working={Boolean(working)}
        focusKey={selectedId}
        dictating={dictating}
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
