import type {
  KanbanTaskInfo,
  LumyLiveSource,
  LumyStageAction,
  LumyStageLive,
  LumyStageMetric,
  LumyStageSceneInput,
  SessionInfo,
  UsageLimit,
  UsageSummary,
} from '@lumio/protocol';
import { cpus, freemem, platform, totalmem, uptime } from 'node:os';

type Tone = LumyStageMetric['tone'];

/** Données lues par les scènes en direct : uniquement ce que Lumio connaît déjà, sans appel externe. */
export interface LumyLiveDeps {
  sessions: () => SessionInfo[];
  projects: () => Array<{ id: string; name: string }>;
  kanbanTasks: (projectId: string) => KanbanTaskInfo[];
  usage: (days: number) => UsageSummary;
  limits: () => UsageLimit[];
}

export interface LumyLiveCounts {
  activeTasks: number;
  pendingApprovals: number;
}

export interface LumyLiveScene {
  title: string;
  scene: LumyStageSceneInput;
  actions: LumyStageAction[];
}

/** Cadence de rafraîchissement : la consommation relit le journal des tours, inutile de la recalculer sans cesse. */
export const LIVE_REFRESH_MS: Record<LumyLiveSource, number> = {
  system: 3_000,
  sessions: 3_000,
  kanban: 5_000,
  usage: 30_000,
  quotas: 30_000,
};

const PROVIDER_LABELS: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'Antigravity',
  opencode: 'OpenCode',
};
const providerLabel = (id: string) => PROVIDER_LABELS[id] ?? id;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const clock = (t: number) =>
  new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const usd = (n: number) => `${n.toFixed(2).replace('.', ',')} $`;

function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const c of cpus()) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle;
  }
  return { idle, total };
}

/** Charge processeur entre deux lectures (`loadavg` vaut toujours 0 sous Windows). */
export class CpuMeter {
  private last: { idle: number; total: number };
  private percent = 0;

  constructor(private readonly read: () => { idle: number; total: number } = cpuTimes) {
    this.last = this.read();
  }

  sample(): number {
    const now = this.read();
    const total = now.total - this.last.total;
    // Deux lectures trop rapprochées : les compteurs n'ont pas bougé, la dernière mesure reste valable.
    if (total <= 0) return this.percent;
    const busy = total - (now.idle - this.last.idle);
    this.percent = Math.min(100, Math.max(0, Math.round((busy / total) * 100)));
    this.last = now;
    return this.percent;
  }
}

const COLUMNS = [
  ['todo', 'À faire', 'accent'],
  ['in_progress', 'En cours', 'warn'],
  ['review', 'À relire', 'accent'],
  ['done', 'Terminées', 'ok'],
] as const satisfies ReadonlyArray<readonly [string, string, string]>;

/** Construit les scènes alimentées par les vraies données de Lumio (jamais par le modèle). */
export class LumyLive {
  constructor(
    private readonly deps: LumyLiveDeps,
    private readonly cpu = new CpuMeter(),
  ) {}

  cpuPercent(): number {
    return this.cpu.sample();
  }

  build(live: LumyStageLive, counts: LumyLiveCounts): LumyLiveScene {
    switch (live.source) {
      case 'system':
        return this.system(counts);
      case 'sessions':
        return this.sessions();
      case 'usage':
        return this.usage();
      case 'quotas':
        return this.quotas();
      case 'kanban':
        return this.kanban(live.projectId);
    }
  }

  private system(counts: LumyLiveCounts): LumyLiveScene {
    const total = Math.round(totalmem() / 1_048_576);
    const sessions = this.deps.sessions();
    const waiting = sessions.filter((s) => s.status === 'waiting').length;
    const errors = sessions.filter((s) => s.status === 'error').length;
    const metric = (id: string, label: string, value: number, tone: Tone): LumyStageMetric => ({
      id,
      label,
      value,
      tone,
      displayValue: String(value),
    });
    return {
      title: 'Système en direct',
      scene: {
        kind: 'telemetry',
        cpuPercent: this.cpu.sample(),
        memUsedMb: Math.max(0, total - Math.round(freemem() / 1_048_576)),
        memTotalMb: total,
        // À la minute : inutile de diffuser une mise à jour juste pour une seconde de plus.
        uptimeSec: Math.floor(uptime() / 60) * 60,
        platform: platform(),
        activeSessions: sessions.filter((s) => s.status === 'working' || s.status === 'waiting')
          .length,
        activeTasks: counts.activeTasks,
        metrics: [
          metric('waiting', 'Sessions en attente de toi', waiting, waiting ? 'warn' : 'ok'),
          metric('errors', 'Sessions en erreur', errors, errors ? 'danger' : 'ok'),
          metric(
            'approvals',
            'Validations à donner',
            counts.pendingApprovals,
            counts.pendingApprovals ? 'warn' : 'ok',
          ),
        ],
      },
      actions: [
        { type: 'navigate', label: 'Ouvrir le code', route: 'code' },
        {
          type: 'message',
          label: 'Analyser',
          text: 'Regarde l’état actuel de la machine et des sessions, et dis-moi en deux phrases si quelque chose mérite mon attention.',
        },
      ],
    };
  }

  private sessions(): LumyLiveScene {
    const names = new Map(this.deps.projects().map((p) => [p.id, p.name]));
    const rank = { waiting: 0, working: 1, error: 2, idle: 3 } as Record<string, number>;
    const list = this.deps
      .sessions()
      .filter((s) => !s.archivedAt)
      .sort((a, b) => (rank[a.status] ?? 4) - (rank[b.status] ?? 4) || b.updatedAt - a.updatedAt)
      .slice(0, 12);
    const label: Record<string, string> = {
      waiting: 'Attend ta réponse',
      working: 'Travaille',
      error: 'Arrêtée sur une erreur',
      idle: 'Au repos',
    };
    const waiting = list.find((s) => s.status === 'waiting' && s.kind === 'code');
    return {
      title: 'Sessions en direct',
      scene: {
        kind: 'timeline',
        items: list.length
          ? list.map((s) => ({
              id: s.id.slice(0, 64),
              title: clip(s.title.trim() || 'Sans titre', 160),
              detail: [
                label[s.status] ?? s.status,
                s.projectId ? clip(names.get(s.projectId) ?? '', 120) : undefined,
                providerLabel(s.provider),
              ]
                .filter(Boolean)
                .join(' · '),
              time: clock(s.updatedAt),
              status:
                s.status === 'error'
                  ? ('error' as const)
                  : s.status === 'working' || s.status === 'waiting'
                    ? ('active' as const)
                    : ('done' as const),
            }))
          : [{ id: 'none', title: 'Aucune session', status: 'pending' as const }],
      },
      actions: [
        waiting
          ? { type: 'navigate', label: 'Répondre', route: 'code', sessionId: waiting.id }
          : { type: 'navigate', label: 'Ouvrir le code', route: 'code' },
        {
          type: 'message',
          label: 'Résumer',
          text: 'Résume-moi où en sont mes sessions en cours.',
        },
      ],
    };
  }

  private usage(): LumyLiveScene {
    const week = this.deps.usage(7);
    const today = week.byDay.at(-1);
    const days = week.byDay.map((d) => ({
      id: d.day,
      label: new Date(`${d.day}T12:00:00`).toLocaleDateString('fr-FR', {
        weekday: 'short',
        day: 'numeric',
      }),
      value: d.costUsd,
      displayValue: usd(d.costUsd),
      trend: `${d.turns} tour${d.turns > 1 ? 's' : ''}`,
      tone: d === today ? ('accent' as const) : ('ok' as const),
    }));
    const max = Math.max(0.01, ...days.map((d) => d.value));
    return {
      title: 'Consommation en direct',
      scene: {
        kind: 'metrics',
        layout: 'bars',
        subtitle: `Aujourd’hui ${usd(today?.costUsd ?? 0)} · 7 jours ${usd(week.totals.costUsd)} (équivalent API)`,
        items: days.map((d) => ({ ...d, max })),
      },
      actions: [
        { type: 'navigate', label: 'Voir les quotas', route: 'usage' },
        {
          type: 'message',
          label: 'Expliquer',
          text: 'Explique-moi ce qui a le plus consommé ces 7 derniers jours.',
        },
      ],
    };
  }

  private quotas(): LumyLiveScene {
    const limits = this.deps
      .limits()
      .filter((l) => !l.expired && l.utilization !== undefined)
      .sort((a, b) => (b.utilization ?? 0) - (a.utilization ?? 0))
      .slice(0, 12);
    const windows: Record<string, string> = {
      five_hour: '5 heures',
      seven_day: '7 jours',
      seven_day_opus: '7 jours Opus',
      seven_day_sonnet: '7 jours Sonnet',
    };
    return {
      title: 'Quotas en direct',
      scene: {
        kind: 'metrics',
        layout: 'radial',
        items: limits.length
          ? limits.map((l, i) => {
              const pct = Math.round((l.utilization ?? 0) * 100);
              const tone: Tone = pct >= 90 ? 'danger' : pct >= 75 ? 'warn' : 'ok';
              return {
                id: clip(`${l.provider}-${l.window}-${i}`, 64),
                label: clip(
                  `${providerLabel(l.provider)} · ${l.label ?? windows[l.window] ?? l.window}`,
                  120,
                ),
                value: Math.min(100, pct),
                max: 100,
                displayValue: `${pct} %`,
                ...(l.resetsAt ? { trend: `remise à zéro ${clock(l.resetsAt)}` } : {}),
                tone,
              };
            })
          : [
              {
                id: 'none',
                label: 'Aucun quota connu pour l’instant',
                value: 0,
                max: 100,
                displayValue: '—',
                tone: 'accent' as const,
              },
            ],
      },
      actions: [{ type: 'navigate', label: 'Voir les quotas', route: 'usage' }],
    };
  }

  private kanban(projectId?: string): LumyLiveScene {
    const all = this.deps.projects();
    const projects = projectId ? all.filter((p) => p.id === projectId) : all;
    const tasks = projects.flatMap((p) => this.deps.kanbanTasks(p.id));
    const running = tasks.filter((t) => t.column === 'in_progress').map((t) => t.title);
    return {
      title:
        projectId && projects[0] ? clip(`Kanban · ${projects[0].name}`, 160) : 'Kanban en direct',
      scene: {
        kind: 'metrics',
        layout: 'grid',
        subtitle: `${tasks.length} tâche${tasks.length > 1 ? 's' : ''}`,
        items: COLUMNS.map(([id, label, tone]) => {
          const value = tasks.filter((t) => t.column === id).length;
          return {
            id,
            label,
            value,
            max: Math.max(1, tasks.length),
            displayValue: String(value),
            tone,
          };
        }),
        ...(running.length ? { caption: clip(`En cours : ${running.join(', ')}`, 1_000) } : {}),
      },
      actions: [
        { type: 'navigate', label: 'Ouvrir le code', route: 'code' },
        {
          type: 'message',
          label: 'Quoi faire ensuite ?',
          text: 'Regarde le Kanban et propose-moi la prochaine tâche à lancer.',
        },
      ],
    };
  }
}
