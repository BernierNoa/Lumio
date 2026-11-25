import {
  BROWSER_UNAVAILABLE,
  detectLocalUrls,
  normalizeBrowserUrl,
  type BrowserState,
  type ServerMessage,
} from '@lumio/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';

export interface BrowserUiState {
  state: BrowserState;
  /** Adresses locales repérées (terminal, sorties d'outils de l'agent), la plus récente d'abord. */
  detected: string[];
  /** Dernière erreur à afficher (chargement impossible, adresse refusée…). */
  error: string | null;
  /** L'agent a utilisé le navigateur il y a moins de quelques secondes (indicateur). */
  agentActive: boolean;
}

const MAX_DETECTED = 5;
const AGENT_ACTIVE_MS = 8000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Navigateur intégré côté interface : les actions passent par le core (WebSocket), qui relaie au processus
 * principal ; l'état revient en `browser.state`. Le renderer ne touche que la mise en page (preload).
 */
export class BrowserController {
  readonly store: StoreApi<BrowserUiState> = createStore<BrowserUiState>(() => ({
    state: BROWSER_UNAVAILABLE,
    detected: [],
    error: null,
    agentActive: false,
  }));
  private agentTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly client: CoreClient,
    private readonly chat: ChatStore,
  ) {}

  start(): () => void {
    const offMsg = this.client.subscribe((m) => this.onMessage(m));
    let wasOpen = false;
    const sync = () => {
      const open = this.chat.getState().link === 'open';
      if (open && !wasOpen) void this.refresh();
      wasOpen = open;
    };
    const offStore = this.chat.subscribe(sync);
    sync();
    return () => {
      offMsg();
      offStore();
    };
  }

  private onMessage(m: ServerMessage): void {
    if (m.type === 'browser.state') this.setState(m.state);
    else if (m.type === 'terminal.data') this.detect(m.data);
    else if (m.type === 'event' && m.event.type === 'tool.result') this.detect(m.event.output);
  }

  private setState(state: BrowserState): void {
    const prevAt = this.store.getState().state.agentActiveAt;
    this.store.setState({ state });
    if (state.agentActiveAt === null || state.agentActiveAt === prevAt) return;
    // Nouvelle action de l'agent : indicateur allumé, éteint après un délai sans activité.
    this.store.setState({ agentActive: true });
    clearTimeout(this.agentTimer);
    this.agentTimer = setTimeout(
      () => this.store.setState({ agentActive: false }),
      AGENT_ACTIVE_MS,
    );
  }

  /** Mémorise les serveurs de développement repérés dans un texte (pour les proposer dans l'Aperçu). */
  detect(text: string): void {
    const found = detectLocalUrls(text);
    if (!found.length) return;
    const prev = this.store.getState().detected;
    const next = [...found.reverse(), ...prev.filter((u) => !found.includes(u))].slice(
      0,
      MAX_DETECTED,
    );
    if (next.join('\n') !== prev.join('\n')) this.store.setState({ detected: next });
  }

  private async refresh(): Promise<void> {
    try {
      const r = await this.client.request({ type: 'browser.state' });
      if (r.command === 'browser.state') this.setState(r.data.state);
    } catch {
      /* core ancien ou indisponible : l'état reste « indisponible » */
    }
  }

  private async run(
    req:
      | { type: 'browser.navigate'; url: string }
      | { type: 'browser.back' | 'browser.forward' | 'browser.reload' | 'browser.stop' },
  ): Promise<void> {
    this.store.setState({ error: null });
    try {
      const r = await this.client.request(req);
      if ('state' in r.data) this.setState(r.data.state as BrowserState);
    } catch (e) {
      this.store.setState({ error: message(e).replace(/^browser_error : /, '') });
    }
  }

  /** Saisie de la barre d'adresse (`localhost:5173`, `exemple.fr`…), normalisée puis ouverte. */
  async open(input: string): Promise<boolean> {
    const url = normalizeBrowserUrl(input);
    if (!url) {
      this.store.setState({
        error: 'Adresse invalide : seules les pages http(s) peuvent être ouvertes.',
      });
      return false;
    }
    await this.run({ type: 'browser.navigate', url });
    return true;
  }

  back = () => this.run({ type: 'browser.back' });
  forward = () => this.run({ type: 'browser.forward' });
  reload = () => this.run({ type: 'browser.reload' });
  stop = () => this.run({ type: 'browser.stop' });

  async clearData(): Promise<void> {
    await this.client.request({ type: 'browser.clearData' });
  }

  openExternal(): void {
    window.lumio.browser.openExternal();
  }
}
