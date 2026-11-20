import type { CoreConnection, SessionInfo } from '@lumio/protocol';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';

export const MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
] as const;
export const DEFAULT_MODEL: string = MODELS[0].id;

const MODEL_KEY = 'lumio.chat.model';
export function loadModel(): string {
  try {
    const m = localStorage.getItem(MODEL_KEY);
    return MODELS.some((x) => x.id === m) ? (m as string) : DEFAULT_MODEL;
  } catch {
    return DEFAULT_MODEL;
  }
}
export function saveModel(model: string): void {
  try {
    localStorage.setItem(MODEL_KEY, model);
  } catch {
    /* stockage indisponible : le modèle par défaut s'applique */
  }
}

/** Actions de l'onglet Chat : orchestre le client WebSocket et le store. Aucune logique d'affichage. */
export class ChatController {
  constructor(
    private readonly client: CoreClient,
    private readonly store: ChatStore,
    private readonly engine: () => CoreConnection['engine'],
  ) {}

  private fail(e: unknown): void {
    this.store.actions.addNotice('request', e instanceof Error ? e.message : String(e));
  }

  async select(sessionId: string | null): Promise<void> {
    this.store.actions.select(sessionId);
    if (sessionId && !this.store.getState().loaded[sessionId]) {
      try {
        await this.client.loadHistory(sessionId);
      } catch (e) {
        this.fail(e);
      }
    }
  }

  /** Nouveau chat vide, sélectionné ; la session n'existe côté core qu'au premier message. */
  newChat(): void {
    this.store.actions.select(null);
  }

  private async createSession(model: string): Promise<SessionInfo> {
    const r = await this.client.request({
      type: 'session.create',
      kind: 'chat',
      engine: this.engine(),
      permissionMode: 'default', // explicite : le chat n'a de toute façon aucun outil
      model,
    });
    if (r.command !== 'session.create') throw new Error('Réponse inattendue');
    const session = r.data.session;
    this.store.actions.setHistory(session, []);
    this.store.actions.select(session.id);
    return session;
  }

  /** Envoie un message ; crée la conversation si aucune n'est sélectionnée. */
  async send(text: string, model: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    try {
      const { selectedId, sessions } = this.store.getState();
      const session =
        selectedId && sessions[selectedId] ? sessions[selectedId] : await this.createSession(model);
      await this.client.request({ type: 'session.send', sessionId: session.id, text: trimmed });
    } catch (e) {
      this.fail(e);
    }
  }

  async interrupt(sessionId: string): Promise<void> {
    try {
      await this.client.request({ type: 'session.interrupt', sessionId });
    } catch (e) {
      this.fail(e);
    }
  }

  async respondPermission(
    sessionId: string,
    requestId: string,
    decision: 'allow' | 'deny',
  ): Promise<void> {
    try {
      await this.client.request({ type: 'permission.respond', sessionId, requestId, decision });
    } catch (e) {
      this.fail(e);
    }
  }

  async rename(sessionId: string, title: string): Promise<void> {
    const t = title.trim();
    if (!t) return;
    try {
      await this.client.request({ type: 'session.rename', sessionId, title: t });
    } catch (e) {
      this.fail(e);
    }
  }

  async remove(sessionId: string): Promise<void> {
    try {
      await this.client.request({ type: 'session.delete', sessionId });
    } catch (e) {
      this.fail(e);
    }
  }

  async setModel(sessionId: string | null, model: string): Promise<void> {
    saveModel(model);
    if (!sessionId) return;
    try {
      await this.client.request({ type: 'session.setModel', sessionId, model });
    } catch (e) {
      this.fail(e);
    }
  }
}
