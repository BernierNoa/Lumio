import type { Provider } from '@lumio/protocol';
import { useLayoutEffect, useMemo, useRef } from 'react';
import {
  PROVIDER_INFO,
  capabilitiesOf,
  enabledProviderList,
  modelsForProvider,
} from '../app/providers-ui';
import { EmptyState } from '../shell/EmptyState';
import { IconChat } from '../shell/icons';
import { Composer } from './Composer';
import { CompactedDivider, ContextMeter } from './ContextMeter';
import { ErrorCard, PermissionCard } from './ErrorCards';
import { Markdown } from './Markdown';
import { useChat, useRuntime } from './runtime';
import { buildTranscript, isThinking, type TranscriptItem } from './transcript';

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
      Claude réfléchit…
    </div>
  );
}

export function Message({
  item,
}: {
  item: Extract<TranscriptItem, { kind: 'user' | 'assistant' }>;
}) {
  if (item.kind === 'user') {
    return (
      <div className="flex justify-end" data-testid="msg-user">
        <div className="max-w-[85%] rounded-2xl rounded-br-md border border-accent/20 bg-accent/10 px-4 py-2.5 text-[0.9375rem] leading-relaxed break-words whitespace-pre-wrap">
          {item.text}
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-3" data-testid="msg-assistant" data-streaming={item.streaming}>
      <span
        aria-hidden
        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/15 ring-1 ring-accent/30"
      >
        <span className="size-2 rounded-full bg-accent" />
      </span>
      <div className="min-w-0 flex-1">
        <Markdown text={item.text} />
        {item.streaming && (
          <span
            aria-hidden
            className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-accent align-middle"
          />
        )}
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
  const { controller, engine, store } = useRuntime();
  const selectedId = useChat((s) => s.selectedId);
  const session = useChat((s) => (s.selectedId ? s.sessions[s.selectedId] : undefined));
  const events = useChat((s) => (s.selectedId ? s.events[s.selectedId] : undefined));
  const loaded = useChat((s) => (s.selectedId ? Boolean(s.loaded[s.selectedId]) : true));
  const link = useChat((s) => s.link);
  const coreState = useChat((s) => s.core?.state);
  const settings = useChat((s) => s.settings);
  const providers = useChat((s) => s.providers);
  const enabledProviders = useMemo(() => enabledProviderList(settings), [settings]);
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
  const modelChangeDisabled = Boolean(session) && !caps.switchModelMidSession;

  const items = useMemo(() => buildTranscript(events ?? []), [events]);
  const working = session?.status === 'working' || session?.status === 'waiting';
  const thinking = isThinking(items, session?.status);

  // Défilement collant : suit le streaming sauf si l'utilisateur a remonté.
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items, thinking]);
  useLayoutEffect(() => {
    stick.current = true;
  }, [selectedId]);

  const unavailable = link !== 'open' || coreState === 'failed' || coreState === 'restarting';
  const reason =
    coreState === 'failed'
      ? 'Le cœur est arrêté'
      : link !== 'open'
        ? 'Reconnexion au cœur…'
        : undefined;

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium" data-testid="conv-title">
          {session?.title ?? 'Nouveau chat'}
        </h1>
        {engine() === 'fake' && (
          <span
            className="rounded border border-warn/50 px-1.5 py-0.5 font-mono text-[10px] text-warn"
            title="Moteur de démonstration : aucun appel à Claude"
          >
            moteur fake
          </span>
        )}
        <label className="flex items-center gap-2 text-xs text-fg-2">
          <span aria-hidden className={`size-2 rounded-full ${PROVIDER_INFO[provider].dotClass}`} />
          <select
            value={provider}
            aria-label="Fournisseur"
            data-testid="chat-provider-select"
            disabled={Boolean(session)}
            title={
              session
                ? 'Le fournisseur est fixé à la création de la conversation.'
                : 'Choisir le fournisseur pour la nouvelle conversation'
            }
            onChange={(e) => {
              const nextP = e.target.value as Provider;
              setDraftProvider(nextP);
              const nextModels = modelsForProvider(nextP, providers, settings);
              setDraftModel(nextModels[0]?.id ?? null);
            }}
            className="h-8 rounded-lg border border-transparent bg-transparent px-2 text-sm text-fg transition hover:border-line focus-visible:border-accent disabled:opacity-60"
          >
            {enabledProviders.map((p) => (
              <option key={p} value={p}>
                {PROVIDER_INFO[p].name} ({PROVIDER_INFO[p].vendor})
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs text-fg-2">
          <select
            value={model}
            aria-label="Modèle"
            data-testid="chat-model-select"
            disabled={modelChangeDisabled}
            title={
              modelChangeDisabled
                ? `${PROVIDER_INFO[provider].name} ne permet pas de changer de modèle en cours de session.`
                : undefined
            }
            onChange={(e) => {
              setDraftModel(e.target.value);
              void controller.setModel(selectedId, e.target.value);
            }}
            className="h-8 rounded-lg border border-transparent bg-transparent px-2 text-sm text-fg transition hover:border-line focus-visible:border-accent disabled:opacity-60"
          >
            {availableModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        {session && <ContextMeter sessionId={session.id} provider={session.provider} />}
      </header>
      {!caps.chatNoTools && (
        <div
          role="note"
          data-testid="chat-tools-warning"
          className="border-b border-warn/30 bg-warn/10 px-4 py-1.5 text-xs text-warn"
        >
          {PROVIDER_INFO[provider].name} ne propose pas de mode « aucun outil » : le chat s’exécute
          dans le mode le plus restrictif ({provider === 'codex' ? 'read-only' : 'plan'}).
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
        ) : items.length === 0 && !thinking ? (
          <EmptyState
            icon={<IconChat />}
            title="Commence une conversation"
            text="Pose une question à Claude. Les réponses arrivent en streaming. Cette conversation n’a accès ni à tes fichiers ni au terminal."
          />
        ) : (
          <div
            className="cv-children mx-auto flex max-w-3xl flex-col gap-5 px-6 py-6"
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
                    />
                  );
                case 'error':
                  return <ErrorCard key={`e-${item.seq}`} item={item} />;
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
                case 'tool':
                  return null; // aucun outil dans le chat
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
        onSend={(text) => void controller.send(text, model, provider)}
        onStop={() => session && void controller.interrupt(session.id)}
      />
    </>
  );
}
