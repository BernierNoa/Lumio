import type { CoreConnection } from '@lumio/protocol';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { CoreClient } from '../core/client';
import { createChatStore, type ChatState, type ChatStore } from '../store';
import { newlyWaiting } from '../code/attention';
import { ChatController } from './controller';
import { PanelController } from '../code/panel-controller';
import { AppController } from '../app/app-controller';
import { McpController } from '../mcp/mcp-controller';
import { xtermHost } from '../code/terminal-registry';
import { BrowserController } from '../browser/browser-controller';

export interface Runtime {
  store: ChatStore;
  client: CoreClient;
  controller: ChatController;
  /** Diff, commit et terminaux de l'onglet Code. */
  panel: PanelController;
  /** Registre MCP. */
  mcp: McpController;
  /** Réglages, connexion à Claude, informations du cœur. */
  app: AppController;
  /** Navigateur intégré (onglet Navigateur et Aperçu). */
  browser: BrowserController;
  /** Moteur annoncé par le main (« fake » en développement/test). */
  engine: () => CoreConnection['engine'];
}

const Ctx = createContext<Runtime | null>(null);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Attend que le core soit prêt avant d'ouvrir le WebSocket (pas de connexion refusée au démarrage, ni pendant
 * un redémarrage du core). Lève si le core est définitivement arrêté ou ne démarre pas.
 */
async function waitForCore(store: ChatStore): Promise<CoreConnection> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const { connection, status } = await window.lumio.core.connection();
      store.actions.setCoreStatus(status);
      if (status.state === 'ready') return connection;
      if (status.state === 'failed') throw new Error(status.message ?? 'Le cœur est arrêté');
    } catch (e) {
      if (!(e instanceof Error) || !/démarre/.test(e.message)) throw e; // « Le cœur démarre… » : on patiente
    }
    if (Date.now() > deadline) throw new Error('Le cœur ne démarre pas');
    await sleep(200);
  }
}

export function createRuntime(): Runtime {
  const store = createChatStore();
  let engine: CoreConnection['engine'] = 'claude';
  const client = new CoreClient({
    store,
    getConnection: async () => {
      const connection = await waitForCore(store);
      engine = connection.engine;
      return connection;
    },
  });
  const getEngine = () => engine;
  return {
    store,
    client,
    controller: new ChatController(client, store, getEngine),
    panel: new PanelController(client, store, xtermHost),
    mcp: new McpController(client, store),
    app: new AppController(client, store),
    browser: new BrowserController(client, store),
    engine: getEngine,
  };
}

/**
 * Démarre le client du core : le main fournit l'adresse et le jeton via le preload, puis tout passe par
 * WebSocket. Le renderer n'importe jamais @lumio/core.
 */
export function ChatRuntimeProvider({ children }: { children: ReactNode }) {
  const [runtime] = useState(createRuntime);

  useEffect(() => {
    const off = window.lumio.core.onStatus((s) => runtime.store.actions.setCoreStatus(s));
    runtime.client.connect();
    const stopPanel = runtime.panel.start();
    const stopBrowser = runtime.browser.start();

    // Une session de code non affichée qui attend ta réponse : pastille dans la liste + notification système.
    const stopWatch = runtime.store.subscribe((state, prev) => {
      if (state.sessions === prev.sessions) return;
      const waiting = newlyWaiting(prev.sessions, state.sessions, {
        selectedCodeId: state.selectedCodeId,
        onCodeTab: state.tab === 'code',
        windowFocused: document.hasFocus(),
      });
      for (const s of waiting) {
        runtime.store.actions.setAttention(s.id, true);
        const project = s.projectId ? state.projects[s.projectId]?.name : undefined;
        window.lumio.notify(
          'Lumio — validation demandée',
          `${s.title}${project ? ` · ${project}` : ''}`,
          s.id,
        );
      }
    });
    const clock = setInterval(() => runtime.store.actions.tick(), 60_000);
    return () => {
      off();
      stopWatch();
      stopPanel();
      stopBrowser();
      clearInterval(clock);
      runtime.client.close();
    };
  }, [runtime]);

  return <Ctx.Provider value={runtime}>{children}</Ctx.Provider>;
}

export function useRuntime(): Runtime {
  const r = useContext(Ctx);
  if (!r) throw new Error('ChatRuntimeProvider manquant');
  return r;
}

export function useChat<T>(selector: (s: ChatState) => T): T {
  return useStore(useRuntime().store, selector);
}
