import type {
  AgentEvent,
  KanbanCiResult,
  KanbanTaskInfo,
  LumyPresenceSettings,
  Provider,
  RateLimitWindow,
  SessionInfo,
} from '@lumio/protocol';
import { classifyError } from './errors';
import type { Logger } from './logger';
import { spokenPermission, spokenSummary, type LumyAnnouncement } from './lumy-speech';

/** Action proposée par Lumy à la suite d'un événement : rien n'est fait sans le « oui » de l'utilisateur. */
export interface LumyProposal {
  title: string;
  action: string;
  /** Phrase dite à voix haute, terminée par la question. */
  question: string;
  run: () => Promise<void> | void;
}

export interface LumyCiSource {
  tasks: () => KanbanTaskInfo[];
  check: (taskId: string) => Promise<KanbanCiResult>;
  fix: (taskId: string) => Promise<unknown>;
}

export interface LumyEventsDeps {
  now: () => number;
  logger: Logger;
  presence: () => LumyPresenceSettings | undefined;
  /** Session de code de l'utilisateur (undefined : autre type de session, ou session de Lumy). */
  codeSession: (id: string) => SessionInfo | undefined;
  /** Fournisseur de n'importe quelle session. */
  providerOf: (id: string) => Provider | undefined;
  announce: (a: LumyAnnouncement) => string | null;
  /** Question sur une permission : renvoie la raison du silence, ou null si elle est posée. */
  askPermission: (sessionId: string, requestId: string, a: LumyAnnouncement) => string | null;
  closeAsk: (askId: string) => void;
  alert: (title: string, body: string) => void;
  /** Une entrée de même titre (et même texte, s'il est donné) existe déjà dans la boîte de réception. */
  alreadyReported: (title: string, sinceMs: number, body?: string) => boolean;
  propose: (p: LumyProposal) => string;
  withdraw: (proposalId: string, note: string) => void;
  resume: (sessionId: string) => Promise<void> | void;
  ci?: LumyCiSource | undefined;
}

/** En dessous, l'utilisateur attend devant l'écran : annoncer la fin du tour serait du bruit. */
const ANNOUNCE_TURN_MIN_MS = 60_000;
const REMIND_AFTER_MS = 10 * 60_000;
const CI_EVERY_MS = 5 * 60_000;
const CI_MAX_BACKOFF_MS = 60 * 60_000;
const CI_MAX_TASKS = 10;
const CI_MAX_AGE_MS = 14 * 86_400_000;
const QUOTA_WARN = 0.8;
const HOUR = 3_600_000;

const WINDOW_NAME: Record<string, string> = { five_hour: '5 heures', seven_day: 'la semaine' };
const PROVIDER_NAME: Partial<Record<Provider, string>> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'Gemini',
  ollama: 'Ollama',
  opencode: 'OpenCode',
};
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface CiState {
  failed: boolean;
  proposalId?: string | undefined;
  errors: number;
  nextAt: number;
}

/**
 * Proactivité de Lumy : réagit à ce que Lumio sait déjà (sessions de code, quotas, CI des PR du Kanban). La
 * détection est du code, sans appel à un modèle : elle ne coûte rien et ne peut pas être détournée par un contenu lu.
 */
export class LumyEvents {
  private readonly lastText = new Map<string, string>();
  /** Sessions dont l'échec en cours a déjà été signalé (`error` puis `turn.completed`). */
  private readonly failing = new Set<string>();
  /** Relance déjà proposée ; effacé par un tour réussi, pour ne pas proposer en boucle. */
  private readonly resumed = new Set<string>();
  private readonly resumeProposals = new Map<string, string>();
  private readonly waiting = new Map<
    string,
    { sessionId: string; requestId: string; tool: string; input: Record<string, unknown>; at: number }
  >();
  private readonly ci = new Map<string, CiState>();
  private nextCiAt = 0;
  private checking = false;
  private stopped = false;

  constructor(private readonly deps: LumyEventsDeps) {}

  onEvent(e: AgentEvent): void {
    if (e.type === 'rate.limit') return this.onQuota(e.sessionId, e.windows);
    if (
      e.type !== 'message.user' &&
      e.type !== 'message.completed' &&
      e.type !== 'permission.request' &&
      e.type !== 'permission.response' &&
      e.type !== 'turn.completed' &&
      e.type !== 'error'
    )
      return;
    const id = e.sessionId;
    if (e.type === 'permission.response') return this.settlePermission(`${id}:${e.requestId}`);
    if (e.type === 'turn.completed' || e.type === 'error')
      for (const [key, w] of this.waiting) if (w.sessionId === id) this.settlePermission(key);

    const s = this.deps.codeSession(id);
    if (!s) return;
    const watched = !!this.deps.presence()?.watchSessions;
    switch (e.type) {
      case 'message.user': {
        this.failing.delete(id);
        this.lastText.delete(id);
        const proposal = this.resumeProposals.get(id);
        this.resumeProposals.delete(id);
        if (proposal) this.deps.withdraw(proposal, 'La session a repris');
        return;
      }
      case 'message.completed':
        if (e.text.trim()) this.lastText.set(id, e.text.slice(0, 4_000));
        return;
      case 'permission.request': {
        const key = `${id}:${e.requestId}`;
        this.waiting.set(key, {
          sessionId: id,
          requestId: e.requestId,
          tool: e.tool,
          input: e.input,
          at: this.deps.now(),
        });
        if (watched) this.askPermission(s, e.requestId, e.tool, e.input, false);
        return;
      }
      case 'error':
        return this.onFailure(s, e.message, watched);
      case 'turn.completed': {
        const text = this.lastText.get(id) ?? '';
        this.lastText.delete(id);
        if (e.reason === 'error') return this.onFailure(s, '', watched);
        if (e.reason !== 'completed') return;
        this.resumed.delete(id);
        if (!watched || e.durationMs < ANNOUNCE_TURN_MIN_MS) return;
        this.deps.announce({
          text: `${this.nameOf(s)} a terminé. ${spokenSummary(text)}`.trim(),
          importance: 'medium',
          sessionId: id,
        });
      }
    }
  }

  stop(): void {
    this.stopped = true;
  }

  /** Appelé régulièrement par le planificateur de Lumy. */
  async tick(): Promise<void> {
    this.remind();
    await this.checkCi();
  }

  private nameOf(s: SessionInfo): string {
    return `La session « ${clip(s.title, 80)} »`;
  }

  // ---------- sessions de code ----------

  private askPermission(
    s: SessionInfo,
    requestId: string,
    tool: string,
    input: Record<string, unknown>,
    reminder: boolean,
  ): void {
    const { text, canApprove } = spokenPermission(tool, input);
    this.deps.askPermission(s.id, requestId, {
      text: `${this.nameOf(s)} ${reminder ? 'attend toujours : elle ' : ''}veut ${text}. ${canApprove ? 'Tu autorises ?' : 'Réponds à l’écran.'}`,
      importance: 'high',
      sessionId: s.id,
      ask: { id: `${s.id}:${requestId}`, canApprove },
    });
  }

  private settlePermission(key: string): void {
    if (this.waiting.delete(key)) this.deps.closeAsk(key);
  }

  /** Une seule relance par demande restée sans réponse. */
  private remind(): void {
    const now = this.deps.now();
    for (const [key, w] of [...this.waiting]) {
      if (now - w.at < REMIND_AFTER_MS) continue;
      const s = this.deps.codeSession(w.sessionId);
      if (!s || s.status !== 'waiting') this.waiting.delete(key);
      else if (this.deps.presence()?.watchSessions) {
        w.at = Number.POSITIVE_INFINITY;
        this.askPermission(s, w.requestId, w.tool, w.input, true);
      }
    }
  }

  private onFailure(s: SessionInfo, message: string, watched: boolean): void {
    if (this.failing.has(s.id)) return;
    this.failing.add(s.id);
    if (!watched) return;
    const cause = classifyError(message, s.provider);
    const title = `${this.nameOf(s)} s’est arrêtée sur une erreur`;
    // Connexion, quota ou binaire manquant : relancer échouerait de la même façon.
    if ((cause && cause !== 'network') || this.resumed.has(s.id)) {
      this.deps.alert(title, message);
      this.deps.announce({ text: `${title}. ${spokenSummary(message)}`.trim(), importance: 'high', sessionId: s.id });
      return;
    }
    this.resumed.add(s.id);
    const proposal = this.deps.propose({
      title: `Relancer « ${clip(s.title, 80)} »`,
      action: clip(message || 'La session s’est arrêtée sur une erreur.', 1_000),
      question: `${title}. ${spokenSummary(message)} Je la relance ?`.replace(/\s+/g, ' '),
      run: () => this.deps.resume(s.id),
    });
    this.resumeProposals.set(s.id, proposal);
  }

  // ---------- quotas ----------

  private onQuota(sessionId: string, windows: readonly RateLimitWindow[]): void {
    if (!this.deps.presence()?.watchQuota) return;
    const provider = this.deps.providerOf(sessionId);
    if (!provider) return;
    const now = this.deps.now();
    for (const w of windows) {
      if (w.resetsAt !== undefined && w.resetsAt <= now) continue;
      const reached = w.status === 'rejected';
      if (!reached && w.status !== 'allowed_warning' && (w.utilization ?? 0) < QUOTA_WARN) continue;
      const who = PROVIDER_NAME[provider] ?? provider;
      const span = WINDOW_NAME[w.window] ?? w.window.replace(/_/g, ' ');
      const title = `Quota ${who} (${span}) ${reached ? 'atteint' : 'presque atteint'}`;
      // Une alerte par fenêtre : on remonte jusqu'à son ouverture, même après un redémarrage.
      const length = w.window === 'five_hour' ? 5 * HOUR : 7 * 24 * HOUR;
      if (this.deps.alreadyReported(title, (w.resetsAt ?? now) - length)) continue;
      const used = w.utilization === undefined ? '' : `${Math.round(w.utilization * 100)} % utilisés. `;
      const reset =
        w.resetsAt === undefined
          ? ''
          : `Remise à zéro ${new Date(w.resetsAt).toLocaleString('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}.`;
      const body = `${used}${reset}`.trim();
      this.deps.alert(title, body);
      this.deps.announce({
        text: `${title}. ${body}`.trim(),
        importance: reached ? 'high' : 'medium',
      });
    }
  }

  // ---------- CI des PR du Kanban ----------

  private async checkCi(): Promise<void> {
    const ci = this.deps.ci;
    const now = this.deps.now();
    if (!ci || this.checking || now < this.nextCiAt || !this.deps.presence()?.watchCi) return;
    this.nextCiAt = now + CI_EVERY_MS;
    this.checking = true;
    try {
      const tasks = ci
        .tasks()
        .filter((t) => t.prUrl && t.column !== 'done' && now - t.updatedAt < CI_MAX_AGE_MS)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, CI_MAX_TASKS);
      const open = new Set(tasks.map((t) => t.id));
      for (const [id, st] of this.ci) {
        if (open.has(id)) continue;
        if (st.proposalId) this.deps.withdraw(st.proposalId, 'La PR n’est plus suivie');
        this.ci.delete(id);
      }
      // L'une après l'autre : `gh` interroge le réseau à chaque appel.
      for (const t of tasks) if (!this.stopped) await this.checkTask(ci, t);
    } finally {
      this.checking = false;
    }
  }

  private async checkTask(ci: LumyCiSource, t: KanbanTaskInfo): Promise<void> {
    const st = this.ci.get(t.id) ?? { failed: false, errors: 0, nextAt: 0 };
    this.ci.set(t.id, st);
    if (this.deps.now() < st.nextAt) return;
    let result: KanbanCiResult;
    try {
      result = await ci.check(t.id);
      st.errors = 0;
    } catch (e) {
      // `gh` absent, hors ligne, PR supprimée… : on espace les essais sans déranger l'utilisateur.
      st.errors++;
      st.nextAt = this.deps.now() + Math.min(CI_MAX_BACKOFF_MS, CI_EVERY_MS * 2 ** st.errors);
      if (st.errors === 1) this.deps.logger.warn('Lumy : CI illisible', { task: t.title, error: errMsg(e) });
      return;
    }
    if (this.stopped) return;
    const name = `« ${clip(t.title, 80)} »`;
    if (result.status !== 'failed') {
      if (st.proposalId) this.deps.withdraw(st.proposalId, 'La CI n’est plus en échec');
      st.proposalId = undefined;
      if (st.failed && result.status === 'passed') {
        st.failed = false;
        this.deps.announce({ text: `La CI de ${name} repasse au vert.`, importance: 'medium' });
      } else if (result.status === 'pending') st.failed = false;
      return;
    }
    if (st.failed) return;
    // Session au travail : elle corrige peut-être déjà. On regardera au prochain passage.
    const session = t.sessionId ? this.deps.codeSession(t.sessionId) : undefined;
    if (session?.status === 'working' || session?.status === 'waiting') return;
    st.failed = true;
    const failing = result.checks
      .filter((c) => c.bucket === 'fail' || c.bucket === 'cancel' || /FAIL|ERROR|CANCEL/i.test(c.state))
      .map((c) => `- ${clip(c.name, 120)}${c.link ? ` : ${c.link}` : ''}`)
      .sort();
    const body = clip([`${result.summary} — ${result.prUrl}`, ...failing].join('\n'), 1_000);
    const title = session ? `Corriger la CI de ${name}` : `La CI de ${name} est en échec`;
    if (this.deps.alreadyReported(title, this.deps.now() - CI_MAX_AGE_MS, body)) return;
    if (!session) {
      this.deps.alert(title, body);
      this.deps.announce({ text: `${title} : ${result.summary}.`, importance: 'high' });
      return;
    }
    st.proposalId = this.deps.propose({
      title,
      action: body,
      question: `La CI de ${name} est en échec : ${result.summary}. Je lance la correction ?`,
      run: async () => {
        await ci.fix(t.id);
      },
    });
  }
}
