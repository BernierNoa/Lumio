import type {
  AgentEvent,
  CoreStatus,
  ProjectInfo,
  ServerMessage,
  SessionInfo,
} from '@lumio/protocol';
import { createStore } from 'zustand/vanilla';

export type LinkState = 'connecting' | 'open' | 'closed';

export interface Notice {
  id: number;
  kind: 'protocol' | 'request';
  message: string;
}

export interface ChatState {
  /** Horloge d'affichage (dates relatives de la liste), rafraîchie chaque minute par le runtime. */
  now: number;
  link: LinkState;
  /** État du processus core (supervisé par le main). */
  core: CoreStatus | null;
  /** Vrai une fois la première liste de sessions reçue. */
  listLoaded: boolean;
  sessions: Record<string, SessionInfo>;
  projects: Record<string, ProjectInfo>;
  /** Onglet affiché (sert à décider des notifications). */
  tab: string;
  /** Sélection propre à l'onglet Code (indépendante de celle du Chat). */
  selectedCodeId: string | null;
  /** Sessions de code qui attendent ta réponse sans être affichées. */
  attention: Record<string, true>;
  /** Journal d'événements des sessions ouvertes, strictement ordonné par seq. */
  events: Record<string, AgentEvent[]>;
  /** Sessions dont l'historique a été chargé (session.get). */
  loaded: Record<string, true>;
  /** Sessions ayant manqué un événement : à resynchroniser. */
  stale: Record<string, true>;
  selectedId: string | null;
  search: string;
  notices: Notice[];
}

const initial = (): ChatState => ({
  now: Date.now(),
  link: 'connecting',
  core: null,
  listLoaded: false,
  sessions: {},
  projects: {},
  tab: 'chat',
  selectedCodeId: null,
  attention: {},
  events: {},
  loaded: {},
  stale: {},
  selectedId: null,
  search: '',
  notices: [],
});

let noticeCounter = 0;

function omit<T>(obj: Record<string, T>, key: string): Record<string, T> {
  const copy = { ...obj };
  delete copy[key];
  return copy;
}

/** Fusionne en gardant l'ordre strict par seq et en ignorant les doublons. */
export function mergeEvents(
  existing: readonly AgentEvent[],
  incoming: readonly AgentEvent[],
): AgentEvent[] {
  const out = [...existing];
  let last = out.at(-1)?.seq ?? -1;
  for (const e of [...incoming].sort((a, b) => a.seq - b.seq)) {
    if (e.seq <= last) continue;
    out.push(e);
    last = e.seq;
  }
  return out;
}

/**
 * Store de l'état du chat. Ne dépend que de @lumio/protocol : aucune logique réseau ni DOM,
 * donc testable seul. Le client WebSocket l'alimente via les actions.
 */
export function createChatStore() {
  const store = createStore<ChatState>(() => initial());
  const { setState: set, getState: get } = store;

  const actions = {
    setLink(link: LinkState) {
      set({ link });
    },
    setTab(tab: string) {
      set({ tab });
    },
    setCoreStatus(core: CoreStatus) {
      set({ core });
    },
    setSessions(list: readonly SessionInfo[]) {
      const sessions: Record<string, SessionInfo> = {};
      for (const s of list) sessions[s.id] = s;
      const { selectedId, selectedCodeId } = get();
      set({
        sessions,
        listLoaded: true,
        selectedId: selectedId && sessions[selectedId] ? selectedId : null,
        selectedCodeId: selectedCodeId && sessions[selectedCodeId] ? selectedCodeId : null,
      });
    },
    setProjects(list: readonly ProjectInfo[]) {
      const projects: Record<string, ProjectInfo> = {};
      for (const p of list) projects[p.id] = p;
      set({ projects });
    },
    upsertProject(project: ProjectInfo) {
      set((s) => ({ projects: { ...s.projects, [project.id]: project } }));
    },
    removeProject(projectId: string) {
      set((s) => ({ projects: omit(s.projects, projectId) }));
    },
    selectCode(sessionId: string | null) {
      set((s) => {
        // Si on quitte une session qui attend encore ta réponse, elle reste signalée dans la liste.
        const prev = s.selectedCodeId;
        const leaving =
          prev && prev !== sessionId && s.sessions[prev]?.status === 'waiting' ? prev : null;
        const attention = sessionId ? omit(s.attention, sessionId) : s.attention;
        return {
          selectedCodeId: sessionId,
          attention: leaving ? { ...attention, [leaving]: true as const } : attention,
        };
      });
    },
    setAttention(sessionId: string, on: boolean) {
      set((s) => ({
        attention: on
          ? { ...s.attention, [sessionId]: true as const }
          : omit(s.attention, sessionId),
      }));
    },
    upsertSession(session: SessionInfo) {
      set((s) => ({ sessions: { ...s.sessions, [session.id]: session } }));
    },
    removeSession(sessionId: string) {
      set((s) => ({
        sessions: omit(s.sessions, sessionId),
        events: omit(s.events, sessionId),
        loaded: omit(s.loaded, sessionId),
        stale: omit(s.stale, sessionId),
        attention: omit(s.attention, sessionId),
        selectedId: s.selectedId === sessionId ? null : s.selectedId,
        selectedCodeId: s.selectedCodeId === sessionId ? null : s.selectedCodeId,
      }));
    },
    /** Historique complet (ou à partir d'un seq) d'une session, avec sa fiche à jour. */
    setHistory(session: SessionInfo, events: readonly AgentEvent[]) {
      set((s) => ({
        sessions: { ...s.sessions, [session.id]: session },
        events: { ...s.events, [session.id]: mergeEvents(s.events[session.id] ?? [], events) },
        loaded: { ...s.loaded, [session.id]: true as const },
        stale: omit(s.stale, session.id),
      }));
    },
    /**
     * Événement en direct : ignoré si l'historique n'est pas chargé. En cas de trou de séquence on ne
     * l'ajoute pas (l'ordre strict prime) : la session est marquée à resynchroniser depuis le dernier seq connu.
     */
    pushEvent(event: AgentEvent) {
      const s = get();
      if (!s.loaded[event.sessionId]) return;
      const list = s.events[event.sessionId] ?? [];
      const last = list.at(-1)?.seq ?? -1;
      if (event.seq <= last) return;
      if (event.seq !== last + 1) {
        set({ stale: { ...s.stale, [event.sessionId]: true as const } });
        return;
      }
      set({ events: { ...s.events, [event.sessionId]: [...list, event] } });
    },
    select(sessionId: string | null) {
      set({ selectedId: sessionId });
    },
    tick() {
      set({ now: Date.now() });
    },
    setSearch(search: string) {
      set({ search });
    },
    addNotice(kind: Notice['kind'], message: string) {
      set((s) => ({ notices: [...s.notices.slice(-4), { id: ++noticeCounter, kind, message }] }));
    },
    dismissNotice(id: number) {
      set((s) => ({ notices: s.notices.filter((n) => n.id !== id) }));
    },
    /** Applique un message poussé par le core (hors réponses aux requêtes). */
    applyServerMessage(m: ServerMessage) {
      if (m.type === 'event') actions.pushEvent(m.event);
      else if (m.type === 'session.updated') actions.upsertSession(m.session);
      else if (m.type === 'session.removed') actions.removeSession(m.sessionId);
      else if (m.type === 'project.updated') actions.upsertProject(m.project);
      else if (m.type === 'project.removed') actions.removeProject(m.projectId);
    },
  };

  return Object.assign(store, { actions });
}

export type ChatStore = ReturnType<typeof createChatStore>;
