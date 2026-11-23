import { Logo } from '@lumio/ui';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from '../shell/EmptyState';
import { IconChat } from '../shell/icons';
import { MODELS } from './controller';
import { Composer } from './Composer';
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
        <div className="max-w-[85%] rounded-2xl rounded-br-md border border-line bg-panel-3 px-4 py-2.5 text-[0.9375rem] leading-relaxed break-words whitespace-pre-wrap">
          {item.text}
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-3" data-testid="msg-assistant" data-streaming={item.streaming}>
      <span aria-hidden className="bg-brand shadow-halo mt-1 block size-5 shrink-0 rounded-md" />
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
  const { controller, engine } = useRuntime();
  const selectedId = useChat((s) => s.selectedId);
  const session = useChat((s) => (s.selectedId ? s.sessions[s.selectedId] : undefined));
  const events = useChat((s) => (s.selectedId ? s.events[s.selectedId] : undefined));
  const loaded = useChat((s) => (s.selectedId ? Boolean(s.loaded[s.selectedId]) : true));
  const link = useChat((s) => s.link);
  const coreState = useChat((s) => s.core?.state);
  // Modèle du prochain chat : celui choisi ici, sinon le modèle par défaut des Réglages.
  const defaultModel = useChat((s) => s.settings.defaultModel);
  const [picked, setDraftModel] = useState<string | null>(null);
  const draftModel = picked ?? defaultModel;
  const model = session?.model ?? draftModel;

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
          Modèle
          <select
            value={model}
            aria-label="Modèle"
            onChange={(e) => {
              setDraftModel(e.target.value);
              void controller.setModel(selectedId, e.target.value);
            }}
            className="h-8 rounded-lg border border-line bg-panel-2 px-2 text-sm text-fg focus-visible:border-accent"
          >
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      </header>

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
            action={<Logo size={16} className="mt-2 text-xs text-fg-2" />}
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
        onSend={(text) => void controller.send(text, model)}
        onStop={() => session && void controller.interrupt(session.id)}
      />
    </>
  );
}
