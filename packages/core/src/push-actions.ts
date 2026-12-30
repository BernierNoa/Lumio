import type { AgentEvent, SessionInfo } from '@lumio/protocol';
import { randomBytes } from 'node:crypto';
import { spokenPermission } from './lumy-speech';
import type { PushEvent } from './push';

export type PushDecision = 'approve' | 'reject';

/** Décision possible depuis la notification. */
export interface PushAction {
  /** Faux : la notification ne montre pas tout, ou l'action est risquée. On ne peut alors que refuser ou ouvrir. */
  canApprove: boolean;
  /** Applique la décision ; lève si la demande n'attend plus de réponse. */
  decide: (decision: PushDecision) => void;
}

const TOKEN_TTL_MS = 24 * 3600_000;
const MAX_TOKENS = 200;

/**
 * Jetons à usage unique joints au contenu chiffré d'une notification. Ils ne remplacent pas la session web : la route
 * HTTP exige les deux. En mémoire seulement : un redémarrage du cœur les périme.
 */
export class PushActionRegistry {
  private readonly tokens = new Map<string, PushAction & { expires: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  issue(action: PushAction): string {
    for (const [t, a] of this.tokens) if (a.expires <= this.now()) this.tokens.delete(t);
    while (this.tokens.size >= MAX_TOKENS) this.tokens.delete(this.tokens.keys().next().value!);
    const token = randomBytes(24).toString('base64url');
    this.tokens.set(token, { ...action, expires: this.now() + TOKEN_TTL_MS });
    return token;
  }

  /** `gone` : jeton inconnu, périmé, déjà utilisé, ou demande déjà traitée ailleurs. */
  consume(token: string, decision: PushDecision): 'ok' | 'gone' | 'forbidden' {
    const action = this.tokens.get(token);
    if (!action || action.expires <= this.now()) return 'gone';
    if (decision === 'approve' && !action.canApprove) return 'forbidden';
    this.tokens.delete(token);
    try {
      action.decide(decision);
      return 'ok';
    } catch {
      return 'gone';
    }
  }
}

/** Délai laissé pour répondre à l'écran avant de solliciter le téléphone. */
export const PERMISSION_PUSH_DELAY_MS = 10_000;

export interface PermissionPushDeps {
  session: (sessionId: string) => SessionInfo | undefined;
  /** Un appareil est-il abonné ? Sinon rien n'est programmé. */
  enabled: () => boolean;
  /** Sessions dont les demandes sont déjà relayées autrement (Lumy). */
  skip: (sessionId: string) => boolean;
  respond: (sessionId: string, requestId: string, decision: 'allow' | 'deny') => void;
  notify: (event: PushEvent) => void;
  urlOf: (session: SessionInfo) => string;
  delayMs?: number;
}

/** Envoie au téléphone les demandes de permission restées sans réponse. */
export class PermissionPush {
  private readonly timers = new Map<string, { sessionId: string; timer: NodeJS.Timeout }>();

  constructor(private readonly deps: PermissionPushDeps) {}

  onEvent(e: AgentEvent): void {
    if (e.type === 'permission.request') {
      if (!this.deps.enabled() || this.deps.skip(e.sessionId)) return;
      const key = `${e.sessionId}:${e.requestId}`;
      const timer = setTimeout(() => {
        this.timers.delete(key);
        this.send(e.sessionId, e.requestId, e.tool, e.input);
      }, this.deps.delayMs ?? PERMISSION_PUSH_DELAY_MS);
      timer.unref?.();
      this.timers.set(key, { sessionId: e.sessionId, timer });
    } else if (e.type === 'permission.response') this.cancel(`${e.sessionId}:${e.requestId}`);
    else if (e.type === 'turn.completed' || e.type === 'error')
      for (const [key, t] of [...this.timers]) if (t.sessionId === e.sessionId) this.cancel(key);
  }

  dispose(): void {
    for (const key of [...this.timers.keys()]) this.cancel(key);
  }

  private cancel(key: string): void {
    const t = this.timers.get(key);
    if (!t) return;
    clearTimeout(t.timer);
    this.timers.delete(key);
  }

  private send(
    sessionId: string,
    requestId: string,
    tool: string,
    input: Record<string, unknown>,
  ): void {
    const session = this.deps.session(sessionId);
    if (session?.status !== 'waiting') return;
    const { text, canApprove } = spokenPermission(tool, input);
    // Une question ou un plan appelle une vraie réponse : « Refuser » n'aurait pas de sens.
    const decidable = tool !== 'AskUserQuestion' && tool !== 'ExitPlanMode';
    this.deps.notify({
      type: 'approval_pending',
      title: `« ${session.title.slice(0, 60)} » attend ta réponse`,
      body: `L’agent veut ${text}`,
      url: this.deps.urlOf(session),
      dedupKey: `permission:${sessionId}:${requestId}`,
      pushOnly: true,
      ...(decidable
        ? {
            action: {
              canApprove,
              decide: (d) =>
                this.deps.respond(sessionId, requestId, d === 'approve' ? 'allow' : 'deny'),
            },
          }
        : {}),
    });
  }
}
