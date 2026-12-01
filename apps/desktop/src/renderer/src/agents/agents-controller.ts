import { AgentDraft, type AgentDraftInput, type AgentInfo, type AgentPatch } from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';

export interface AgentsUiState {
  agents: Record<string, AgentInfo>;
  loaded: boolean;
  /** Agent affiché ; null = aucun (accueil). */
  openId: string | null;
  error: string | null;
}

/** Agents : liste, création, réglages, exécution. Tout passe par le WebSocket du cœur. */
export class AgentsController {
  readonly store: StoreApi<AgentsUiState> = createStore<AgentsUiState>(() => ({
    agents: {},
    loaded: false,
    openId: null,
    error: null,
  }));

  constructor(
    private readonly client: CoreClient,
    private readonly chat: ChatStore,
    /** Sélection d'une conversation avec chargement de l'historique (ChatController.select). */
    private readonly select: (sessionId: string) => Promise<void>,
  ) {}

  start(): () => void {
    const offMsg = this.client.subscribe((m) => {
      if (m.type === 'agent.updated') this.upsert(m.agent);
      else if (m.type === 'agent.removed') {
        const agents = { ...this.store.getState().agents };
        delete agents[m.agentId];
        this.store.setState({ agents });
        if (this.store.getState().openId === m.agentId) this.store.setState({ openId: null });
      }
    });
    const offLink = this.chat.subscribe((s, prev) => {
      if (s.link === 'open' && prev.link !== 'open') void this.refresh();
    });
    if (this.chat.getState().link === 'open') void this.refresh();
    return () => {
      offMsg();
      offLink();
    };
  }

  private upsert(agent: AgentInfo): void {
    this.store.setState((s) => ({ agents: { ...s.agents, [agent.id]: agent } }));
  }

  private fail(e: unknown): never {
    const message = e instanceof Error ? e.message : String(e);
    this.store.setState({ error: message });
    throw e instanceof Error ? e : new Error(message);
  }

  async refresh(): Promise<void> {
    try {
      const r = await this.client.request({ type: 'agent.list' });
      if (r.command !== 'agent.list') return;
      this.store.setState({
        agents: Object.fromEntries(r.data.agents.map((a) => [a.id, a])),
        loaded: true,
        error: null,
      });
    } catch (e) {
      this.store.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Affiche un agent et sa conversation (créée au besoin, sans message). */
  async open(id: string | null): Promise<void> {
    this.store.setState({ openId: id, error: null });
    if (!id) return;
    try {
      const r = await this.client.request({ type: 'agent.session', agentId: id });
      if (r.command !== 'agent.session') return;
      this.upsert(r.data.agent);
      this.chat.actions.upsertSession(r.data.session);
      if (this.store.getState().openId === id) await this.select(r.data.session.id);
    } catch (e) {
      this.store.setState({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  async create(draft: AgentDraftInput): Promise<AgentInfo> {
    try {
      const r = await this.client.request({
        type: 'agent.create',
        draft: AgentDraft.parse(draft),
      });
      if (r.command !== 'agent.create') throw new Error('Réponse inattendue');
      this.upsert(r.data.agent);
      return r.data.agent;
    } catch (e) {
      return this.fail(e);
    }
  }

  async update(id: string, patch: AgentPatch): Promise<void> {
    try {
      const r = await this.client.request({ type: 'agent.update', agentId: id, patch });
      if (r.command === 'agent.update') this.upsert(r.data.agent);
      this.store.setState({ error: null });
    } catch (e) {
      this.fail(e);
    }
  }

  async remove(id: string): Promise<void> {
    try {
      await this.client.request({ type: 'agent.remove', agentId: id });
      if (this.store.getState().openId === id) this.store.setState({ openId: null });
    } catch (e) {
      this.fail(e);
    }
  }

  /** Lance la mission maintenant (consigne facultative). */
  async run(id: string, note?: string): Promise<void> {
    try {
      const r = await this.client.request({
        type: 'agent.run',
        agentId: id,
        ...(note?.trim() ? { note: note.trim() } : {}),
      });
      if (r.command !== 'agent.run') return;
      this.upsert(r.data.agent);
      this.chat.actions.upsertSession(r.data.session);
      if (this.store.getState().openId === id) await this.select(r.data.session.id);
    } catch (e) {
      this.fail(e);
    }
  }
}

/** Texte lisible d'une expression cron simple (sinon l'expression elle-même). */
export function describeCron(expr: string): string {
  const p = expr.trim().split(/\s+/);
  if (p.length !== 5) return expr;
  const [mi, h, dom, mon, dow] = p as [string, string, string, string, string];
  const two = (v: string) => v.padStart(2, '0');
  const days: Record<string, string> = {
    '*': 'chaque jour',
    '1-5': 'les jours ouvrés',
    '0': 'le dimanche',
    '7': 'le dimanche',
    '1': 'le lundi',
    '2': 'le mardi',
    '3': 'le mercredi',
    '4': 'le jeudi',
    '5': 'le vendredi',
    '6': 'le samedi',
    '6,0': 'le week-end',
    '0,6': 'le week-end',
  };
  if (dom !== '*' || mon !== '*') return expr;
  if (/^\d+$/.test(mi) && h === '*' && dow === '*') return `toutes les heures à :${two(mi)}`;
  const every = /^\*\/(\d+)$/.exec(mi);
  if (every && h === '*' && dow === '*') return `toutes les ${every[1]} minutes`;
  if (/^\d+$/.test(mi) && /^\d+$/.test(h) && days[dow]) return `${days[dow]} à ${h} h ${two(mi)}`;
  return expr;
}
