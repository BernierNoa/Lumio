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
      // Conversation réinitialisée (changement de fournisseur ou de projet) : on rouvre la nouvelle.
      if (
        r.command === 'agent.update' &&
        !r.data.agent.sessionId &&
        this.store.getState().openId === id
      )
        await this.open(id);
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
  if (mon !== '*') return expr;
  if (/^\d+$/.test(dom) && dow === '*' && /^\d+$/.test(mi) && /^\d+$/.test(h))
    return `le ${dom === '1' ? '1er' : dom} de chaque mois à ${h} h ${two(mi)}`;
  if (dom !== '*') return expr;
  if (
    /^\d(,\d)+$/.test(dow) &&
    /^\d+$/.test(mi) &&
    /^\d+$/.test(h) &&
    dow !== '6,0' &&
    dow !== '0,6'
  ) {
    const names = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    const list = [...new Set(dow.split(',').map((d) => Number(d) % 7))]
      .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
      .map((d) => names[d]);
    return `le ${list.join(', ')} à ${h} h ${two(mi)}`;
  }
  if (/^\d+$/.test(mi) && h === '*' && dow === '*') return `toutes les heures à :${two(mi)}`;
  const every = /^\*\/(\d+)$/.exec(mi);
  if (every && h === '*' && dow === '*') return `toutes les ${every[1]} minutes`;
  if (/^\d+$/.test(mi) && /^\d+$/.test(h) && days[dow]) return `${days[dow]} à ${h} h ${two(mi)}`;
  return expr;
}

/** Planification éditable sans écrire de cron : fréquence + heure (+ jours). `custom` garde l'expression brute. */
export type ScheduleMode = 'hourly' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'custom';
export interface ScheduleSpec {
  mode: ScheduleMode;
  /** Heure locale 0-23 (ignorée en `hourly`). */
  hour: number;
  /** Minute 0-59. */
  minute: number;
  /** Jours de la semaine (0 = dimanche … 6 = samedi), pour `weekly`. */
  days: number[];
  /** Jour du mois 1-31, pour `monthly`. */
  dayOfMonth: number;
}

export const WEEK_DAYS: ReadonlyArray<{ value: number; short: string; label: string }> = [
  { value: 1, short: 'L', label: 'Lundi' },
  { value: 2, short: 'M', label: 'Mardi' },
  { value: 3, short: 'M', label: 'Mercredi' },
  { value: 4, short: 'J', label: 'Jeudi' },
  { value: 5, short: 'V', label: 'Vendredi' },
  { value: 6, short: 'S', label: 'Samedi' },
  { value: 0, short: 'D', label: 'Dimanche' },
];

const num = (v: string) => (/^\d+$/.test(v) ? Number(v) : null);

/** Décompose une expression cron en `ScheduleSpec` ; `custom` si elle ne rentre pas dans les modes simples. */
export function parseSchedule(expr: string | null): ScheduleSpec {
  const base: ScheduleSpec = { mode: 'daily', hour: 8, minute: 0, days: [1], dayOfMonth: 1 };
  if (!expr) return base;
  const p = expr.trim().split(/\s+/);
  if (p.length !== 5) return { ...base, mode: 'custom' };
  const [mi, h, dom, mon, dow] = p as [string, string, string, string, string];
  const minute = num(mi);
  const hour = num(h);
  if (minute === null || mon !== '*') return { ...base, mode: 'custom' };
  if (h === '*' && dom === '*' && dow === '*') return { ...base, mode: 'hourly', minute };
  if (hour === null) return { ...base, mode: 'custom' };
  const time = { ...base, hour, minute };
  if (dom === '*' && dow === '*') return { ...time, mode: 'daily' };
  if (dom === '*' && dow === '1-5') return { ...time, mode: 'weekdays' };
  if (dom === '*' && /^\d(,\d)*$/.test(dow)) {
    const days = [...new Set(dow.split(',').map((d) => Number(d) % 7))];
    if (days.every((d) => d >= 0 && d <= 6)) return { ...time, mode: 'weekly', days };
  }
  const day = num(dom);
  if (day !== null && dow === '*') return { ...time, mode: 'monthly', dayOfMonth: day };
  return { ...base, mode: 'custom' };
}

/** Expression cron correspondant à la planification (null pour `custom` : l'expression est saisie à la main). */
export function buildCron(s: ScheduleSpec): string | null {
  const hm = `${s.minute} ${s.hour}`;
  switch (s.mode) {
    case 'hourly':
      return `${s.minute} * * * *`;
    case 'daily':
      return `${hm} * * *`;
    case 'weekdays':
      return `${hm} * * 1-5`;
    case 'weekly': {
      const days = s.days.length ? [...s.days].sort((a, b) => a - b) : [1];
      return `${hm} * * ${days.join(',')}`;
    }
    case 'monthly':
      return `${hm} ${s.dayOfMonth} * *`;
    case 'custom':
      return null;
  }
}
