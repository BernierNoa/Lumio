import { ConversationList } from './ConversationList';
import { ConversationView } from './ConversationView';
import { useEffect, useSyncExternalStore } from 'react';
import { useAgentSessionIds } from '../agents/hooks';
import { useLumySessionIds } from '../lumy/hooks';
import { useChat, useRuntime } from './runtime';
import { paneClasses, useIsMobile, useMobilePane, useOpenDetailOn } from '../shell/mobile';
import { DailyWidget } from '../widget/DailyWidget';

const CHAT_LIST_KEY = 'lumio.chat.listCollapsed';
const listListeners = new Set<() => void>();
let chatListCollapsedState = (() => {
  try {
    return window.localStorage.getItem(CHAT_LIST_KEY) === '1';
  } catch {
    return false;
  }
})();

export function toggleChatList(): void {
  chatListCollapsedState = !chatListCollapsedState;
  try {
    window.localStorage.setItem(CHAT_LIST_KEY, chatListCollapsedState ? '1' : '0');
  } catch {
    /* stockage indisponible */
  }
  for (const l of listListeners) l();
}

function useChatListCollapsed(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listListeners.add(cb);
      return () => listListeners.delete(cb);
    },
    () => chatListCollapsedState,
  );
}

/** Bandeaux d'état : cœur arrêté / redémarré, reconnexion, messages invalides. */
export function StatusBanners() {
  const { store } = useRuntime();
  const link = useChat((s) => s.link);
  const core = useChat((s) => s.core);
  const notices = useChat((s) => s.notices);

  const banners: Array<{ key: string; tone: 'danger' | 'warn'; text: string }> = [];
  if (core?.state === 'failed') {
    banners.push({
      key: 'failed',
      tone: 'danger',
      text: `${core.message ?? 'Le cœur de Lumio est arrêté.'} Relance l’application.`,
    });
  } else if (core?.state === 'restarting') {
    banners.push({
      key: 'restarting',
      tone: 'warn',
      text: core.message ?? 'Le cœur de Lumio redémarre…',
    });
  } else if (link === 'closed' || (link === 'connecting' && core)) {
    banners.push({
      key: 'link',
      tone: 'warn',
      text: 'Connexion au cœur perdue — reconnexion automatique…',
    });
  }

  if (banners.length === 0 && notices.length === 0) return null;
  return (
    <div className="space-y-px" data-testid="banners">
      {banners.map((b) => (
        <div
          key={b.key}
          role="alert"
          data-testid={`banner-${b.key}`}
          className={`px-4 py-2 text-xs font-medium ${b.tone === 'danger' ? 'bg-danger/14 text-danger' : 'bg-warn/14 text-warn'}`}
        >
          {b.text}
        </div>
      ))}
      {notices.map((n) => (
        <div
          key={n.id}
          role="status"
          className="flex items-center justify-between gap-3 border-b border-line/60 bg-panel px-4 py-1.5 text-xs text-fg-2"
        >
          <span className="truncate">{n.message}</span>
          <button
            type="button"
            className="shrink-0 font-medium text-fg hover:underline"
            onClick={() => store.actions.dismissNotice(n.id)}
          >
            Fermer
          </button>
        </div>
      ))}
    </div>
  );
}

export function ChatView() {
  const { controller } = useRuntime();
  const selectedId = useChat((s) => s.selectedId);
  const agentSessions = useAgentSessionIds();
  const lumySessions = useLumySessionIds();
  const mobile = useIsMobile();
  const listCollapsed = useChatListCollapsed();
  // Une conversation d'agent ou de Lumy reste dans sa page : le Chat repart sur un nouveau chat.
  const agentSelected =
    !!selectedId && (agentSessions.has(selectedId) || lumySessions.has(selectedId));
  useEffect(() => {
    if (agentSelected) controller.newChat();
  }, [agentSelected, controller]);
  useOpenDetailOn('chat', selectedId);
  const cls = paneClasses(useMobilePane('chat'));
  return (
    <>
      {(!listCollapsed || mobile) && (
        <ConversationList onCollapse={toggleChatList} className={cls.list} />
      )}
      <main
        className={`studio-pane relative flex min-w-0 flex-1 flex-col overflow-hidden ${cls.detail}`}
        aria-label="Conversation"
      >
        <StatusBanners />
        <DailyWidget />
        <ConversationView listCollapsed={listCollapsed} onToggleList={toggleChatList} />
      </main>
    </>
  );
}
