import { Button, Input } from '@lumio/ui';
import type { SessionInfo } from '@lumio/protocol';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ModelLogo } from '../app/BrandLogo';
import { IconPanelLeft, IconPencil, IconPlus, IconSearch, IconTrash } from '../shell/icons';
import { formatWhen, groupConversations } from './groups';
import { VirtualList } from '../shell/VirtualList';
import { useChat, useRuntime } from './runtime';
import { MoveToProject, ProjectChip } from '../projects/MoveToProject';
import { useAgentSessionIds } from '../agents/hooks';
import { useLumySessionIds } from '../lumy/hooks';
import { openMobileDetail } from '../shell/mobile';

function ConfirmDelete({
  session,
  onCancel,
  onConfirm,
}: {
  session: SessionInfo;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="del-title"
        aria-describedby="del-desc"
        className="w-full max-w-sm rounded-2xl border border-line-strong bg-panel lumio-pop p-5 shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="del-title" className="text-base font-semibold">
          Supprimer cette conversation ?
        </h2>
        <p id="del-desc" className="mt-2 text-sm text-fg-2">
          « {session.title} » et tout son historique seront supprimés définitivement.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button ref={cancelRef} variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
          <Button onClick={onConfirm} className="bg-danger! text-ink" data-testid="confirm-delete">
            Supprimer
          </Button>
        </div>
      </div>
    </div>
  );
}

function Row({ session, selected }: { session: SessionInfo; selected: boolean }) {
  const { controller } = useRuntime();
  const now = useChat((s) => s.now);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const [confirming, setConfirming] = useState(false);
  const working = session.status === 'working' || session.status === 'waiting';

  function commit() {
    setEditing(false);
    if (draft.trim() && draft.trim() !== session.title) void controller.rename(session.id, draft);
  }

  return (
    <div className="group/row relative px-1.5 pointer-coarse:flex pointer-coarse:items-center">
      {editing ? (
        <div className="px-2 py-1.5">
          <Input
            autoFocus
            value={draft}
            aria-label="Nouveau titre"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') {
                setDraft(session.title);
                setEditing(false);
              }
            }}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            openMobileDetail('chat');
            void controller.select(session.id);
          }}
          aria-current={selected ? 'true' : undefined}
          data-testid="conversation-item"
          className={`flex w-full min-w-0 flex-col gap-0.5 rounded-[10px] px-2.5 py-2 text-left transition-all max-md:min-h-12 max-md:py-2.5 ${
            selected
              ? 'bg-accent/12 text-fg ring-1 ring-inset ring-accent/25'
              : 'hover:bg-panel-3/65'
          }`}
        >
          <span className="flex items-center gap-2">
            <span className="flex-1 truncate text-[13px] font-medium text-fg">{session.title}</span>
            {working ? (
              <span
                className="thinking-dot size-1.5 shrink-0 rounded-full bg-accent"
                role="status"
                aria-label="Réponse en cours"
              />
            ) : (
              <span className="shrink-0 font-mono text-[10px] text-fg-muted tabular-nums">
                {formatWhen(session.updatedAt, now)}
              </span>
            )}
          </span>
          <span className="flex items-center gap-1.5">
            <ModelLogo model={session.model} provider={session.provider} className="size-3" />
            <ProjectChip session={session} />
            <span className="truncate text-[11.5px] text-fg-2">
              {session.preview ?? 'Conversation vide'}
            </span>
          </span>
        </button>
      )}
      {!editing && (
        <div className="absolute top-1.5 right-2 hidden gap-0.5 rounded-lg border border-line/80 bg-panel/95 p-0.5 shadow-xs backdrop-blur-xs group-focus-within/row:flex group-hover/row:flex pointer-coarse:static pointer-coarse:flex pointer-coarse:shrink-0 pointer-coarse:border-0 pointer-coarse:bg-transparent pointer-coarse:shadow-none pointer-coarse:opacity-100 max-md:opacity-100">
          <button
            type="button"
            aria-label={`Renommer « ${session.title} »`}
            onClick={() => {
              setDraft(session.title);
              setEditing(true);
            }}
            className="rounded-md p-1.5 text-fg-2 hover:text-fg max-md:size-10 max-md:flex max-md:items-center max-md:justify-center"
          >
            <IconPencil />
          </button>
          <MoveToProject session={session} />
          <button
            type="button"
            aria-label={`Supprimer « ${session.title} »`}
            onClick={() => setConfirming(true)}
            className="rounded-md p-1.5 text-fg-2 hover:text-danger max-md:size-10 max-md:flex max-md:items-center max-md:justify-center"
          >
            <IconTrash />
          </button>
        </div>
      )}
      {confirming && (
        <ConfirmDelete
          session={session}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void controller.remove(session.id);
          }}
        />
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div
      className="space-y-2 px-3 py-2"
      aria-busy="true"
      aria-label="Chargement des conversations"
      data-testid="list-skeleton"
    >
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="animate-pulse rounded-lg bg-panel-3 p-3">
          <div className="h-3 w-2/3 rounded bg-line" />
          <div className="mt-2 h-2.5 w-full rounded bg-line/70" />
        </div>
      ))}
    </div>
  );
}

type ListEntry =
  { type: 'header'; id: string; label: string } | { type: 'row'; session: SessionInfo };
const entryHeight = (e: ListEntry) => (e.type === 'header' ? 32 : 58);

export function ConversationList({
  onCollapse,
  className = '',
}: { onCollapse?: () => void; className?: string } = {}) {
  const { controller, store } = useRuntime();
  const sessions = useChat((s) => s.sessions);
  const selectedId = useChat((s) => s.selectedId);
  const search = useChat((s) => s.search);
  const listLoaded = useChat((s) => s.listLoaded);
  const now = useChat((s) => s.now);
  // Les conversations d'agents et de Lumy vivent dans leurs pages respectives.
  const agentSessions = useAgentSessionIds();
  const lumySessions = useLumySessionIds();
  const chats = useMemo(
    () => Object.values(sessions).filter((s) => !agentSessions.has(s.id) && !lumySessions.has(s.id)),
    [sessions, agentSessions, lumySessions],
  );
  const groups = useMemo(() => groupConversations(chats, now, search), [chats, search, now]);
  const total = chats.filter((s) => s.kind === 'chat').length;
  // Liste à plat (en-têtes de groupe + lignes) pour la virtualisation : hauteurs fixes.
  const entries = useMemo<ListEntry[]>(
    () =>
      groups.flatMap((g) => [
        { type: 'header' as const, id: g.id, label: g.label },
        ...g.sessions.map((session) => ({ type: 'row' as const, session })),
      ]),
    [groups],
  );

  return (
    <section
      aria-label="Conversations"
      className={`studio-sidebar flex w-[280px] shrink-0 flex-col overflow-hidden max-md:border-r max-md:border-line/75 ${className}`}
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3.5">
        <h2 className="font-display text-sm font-bold tracking-tight text-fg">Conversations</h2>
        <div className="flex items-center gap-1">
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              openMobileDetail('chat');
              controller.newChat();
            }}
            data-testid="new-chat"
            aria-label="Nouveau chat"
            className="h-7.5 gap-1 rounded-full px-2.5 text-xs font-semibold max-md:min-h-10 max-md:px-3"
          >
            <IconPlus />
            Nouveau
          </Button>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Masquer la liste des conversations"
              title="Masquer la liste des conversations (Ctrl+B)"
              data-testid="chat-list-collapse"
              className="flex size-7.5 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg max-md:hidden"
            >
              <IconPanelLeft />
            </button>
          )}
        </div>
      </div>
      <div className="relative px-2.5 pt-2.5 pb-1.5">
        <span className="pointer-events-none absolute top-4.5 left-5 text-fg-2 [&_svg]:size-3.5">
          <IconSearch />
        </span>
        <Input
          className="h-8 pl-7.5 pr-7 text-xs max-md:h-10 max-md:text-base"
          placeholder="Rechercher…"
          aria-label="Rechercher dans les conversations"
          value={search}
          onChange={(e) => store.actions.setSearch(e.target.value)}
        />
        {search && (
          <button
            type="button"
            aria-label="Effacer la recherche"
            onClick={() => store.actions.setSearch('')}
            className="absolute top-3.5 right-4 rounded px-1 text-xs text-fg-2 hover:text-fg max-md:size-9 max-md:flex max-md:items-center max-md:justify-center"
          >
            ×
          </button>
        )}
      </div>
      {!listLoaded ? (
        <div className="min-h-0 flex-1 overflow-y-auto pb-3">
          <ListSkeleton />
        </div>
      ) : total === 0 ? (
        <div className="min-h-0 flex-1 overflow-y-auto pb-3">
          <p className="px-5 py-8 text-center text-sm text-fg-2" data-testid="list-empty">
            Aucune conversation pour l’instant.
            <br />
            Écris un message pour commencer.
          </p>
        </div>
      ) : groups.length === 0 ? (
        <div className="min-h-0 flex-1 overflow-y-auto pb-3">
          <p className="px-5 py-8 text-center text-sm text-fg-2">
            Aucun résultat pour « {search} ».
          </p>
        </div>
      ) : (
        <VirtualList
          label="Liste des conversations"
          testId="conversation-list"
          className="min-h-0 flex-1 overflow-y-auto pb-3"
          items={entries}
          itemHeight={entryHeight}
          itemKey={(e) => (e.type === 'header' ? `h-${e.id}` : e.session.id)}
          renderItem={(e) =>
            e.type === 'header' ? (
              <h3 className="px-4 pt-3 pb-1 text-[11px] font-medium tracking-wider text-fg-2 uppercase">
                {e.label}
              </h3>
            ) : (
              <Row session={e.session} selected={e.session.id === selectedId} />
            )
          }
        />
      )}
    </section>
  );
}
