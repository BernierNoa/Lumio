import {
  BROWSER_REPLY,
  BROWSER_STATE,
  BrowserRequestSchema,
  isAllowedBrowserUrl,
  type BrowserKey,
  type BrowserReply,
  type BrowserRequest,
  type BrowserState,
} from '@lumio/protocol';
import {
  LUMIO_WORLD,
  SELECT_ACTIVE_SCRIPT,
  SNAPSHOT_SCRIPT,
  locateScript,
} from './browser-scripts';

/** Sous-ensemble de `WebContents` utilisé (simulé en test). */
export interface BrowserWebContents {
  loadURL(url: string): Promise<void>;
  getURL(): string;
  getTitle(): string;
  isLoading(): boolean;
  reload(): void;
  stop(): void;
  navigationHistory: {
    canGoBack(): boolean;
    canGoForward(): boolean;
    goBack(): void;
    goForward(): void;
  };
  executeJavaScriptInIsolatedWorld(
    worldId: number,
    scripts: Array<{ code: string }>,
  ): Promise<unknown>;
  sendInputEvent(event: Record<string, unknown>): void;
  insertText(text: string): Promise<void>;
  capturePage(): Promise<{
    isEmpty(): boolean;
    getSize(): { width: number; height: number };
    resize(o: { width: number }): { toPNG(): Buffer; toJPEG?(quality: number): Buffer };
    toPNG(): Buffer;
    toJPEG?(quality: number): Buffer;
  }>;
  on(event: string, listener: (...args: never[]) => void): unknown;
  setWindowOpenHandler(handler: (d: { url: string }) => { action: 'deny' }): void;
}

/** Vue native (WebContentsView) : position, visibilité et contenu. */
export interface BrowserViewHandle {
  webContents: BrowserWebContents;
  setBounds(rect: { x: number; y: number; width: number; height: number }): void;
  setVisible(visible: boolean): void;
  /** Efface cookies, stockage et cache du profil. */
  clearData(): Promise<void>;
}

export interface BrowserControllerOptions {
  /** Crée la vue (au premier usage) avec un profil isolé et les protections ; appelée une seule fois. */
  createView: () => BrowserViewHandle;
  /** Chaque changement d'état (URL, titre, chargement, activité de l'agent). */
  onState: (state: BrowserState) => void;
  now?: () => number;
  /** Délai d'attente d'un chargement (ms). */
  loadTimeoutMs?: number;
  /** Pause après une action, le temps que la page réagisse (ms). */
  settleMs?: number;
}

const CONSOLE_LIMIT = 200;
const CONSOLE_RETURN_LIMIT = 60;
const SCREENSHOT_MAX_WIDTH = 1024;
const SCREENSHOT_JPEG_QUALITY = 80;

/**
 * Regroupe les lignes de console consécutives identiques (`ligne (×N)`) et ne conserve que les
 * `limit` dernières entrées pour éviter de saturer le contexte de l'agent avec des logs en boucle.
 */
export function dedupeConsoleLines(
  lines: readonly string[],
  limit: number = CONSOLE_RETURN_LIMIT,
): string[] {
  const out: string[] = [];
  let prev: string | null = null;
  let count = 0;
  const flush = () => {
    if (prev === null) return;
    out.push(count > 1 ? `${prev} (×${count})` : prev);
    prev = null;
    count = 0;
  };
  for (const line of lines) {
    if (line === prev) {
      count += 1;
    } else {
      flush();
      prev = line;
      count = 1;
    }
  }
  flush();
  return out.length > limit ? out.slice(-limit) : out;
}

const KEY_CODES: Record<BrowserKey, string> = {
  Enter: 'Enter',
  Tab: 'Tab',
  Escape: 'Escape',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Space: 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Home: 'Home',
  End: 'End',
};

/** Erreur montrée telle quelle à l'utilisateur ou à l'agent. */
export class BrowserError extends Error {}

/**
 * Navigateur intégré : UNE vue native partagée (page Navigateur et onglet Aperçu), créée au premier usage, utilisable
 * par l'agent même masquée. Seules les pages http(s) sont ouvertes ; tout le reste est refusé.
 */
export class BrowserController {
  private view: BrowserViewHandle | undefined;
  private readonly consoleLines: string[] = [];
  private agentActiveAt: number | null = null;
  private bounds: { x: number; y: number; width: number; height: number } | null = null;

  constructor(private readonly opts: BrowserControllerOptions) {}

  private get wc(): BrowserWebContents {
    return this.ensure().webContents;
  }

  private ensure(): BrowserViewHandle {
    if (this.view) return this.view;
    const view = this.opts.createView();
    this.view = view;
    const wc = view.webContents;
    const emit = () => this.emitState();
    for (const ev of [
      'did-start-loading',
      'did-stop-loading',
      'did-navigate',
      'did-navigate-in-page',
      'page-title-updated',
    ])
      wc.on(ev, emit);
    // Navigation et redirections vers autre chose que http(s) : refusées.
    const guard = (e: { preventDefault(): void }, url: string) => {
      if (!isAllowedBrowserUrl(url)) e.preventDefault();
    };
    wc.on('will-navigate', guard as never);
    wc.on('will-redirect', guard as never);
    // `window.open` / `target=_blank` : ouvert dans la même vue (jamais de nouvelle fenêtre).
    wc.setWindowOpenHandler(({ url }) => {
      if (isAllowedBrowserUrl(url)) void wc.loadURL(url).catch(() => undefined);
      return { action: 'deny' };
    });
    wc.on('console-message', ((e: { level?: string; message?: string }) => {
      const line = `[${e.level ?? 'log'}] ${String(e.message ?? '')}`.slice(0, 2000);
      this.consoleLines.push(line);
      if (this.consoleLines.length > CONSOLE_LIMIT) this.consoleLines.shift();
    }) as never);
    view.setVisible(false);
    return view;
  }

  state(): BrowserState {
    const wc = this.view?.webContents;
    return {
      available: true,
      url: wc ? wc.getURL() : '',
      title: wc ? wc.getTitle() : '',
      loading: wc ? wc.isLoading() : false,
      canGoBack: wc ? wc.navigationHistory.canGoBack() : false,
      canGoForward: wc ? wc.navigationHistory.canGoForward() : false,
      agentActiveAt: this.agentActiveAt,
    };
  }

  private emitState(): void {
    this.opts.onState(this.state());
  }

  /** Zone d'affichage donnée par l'interface (`null` : masquée — onglet fermé ou dialogue ouvert). */
  setBounds(rect: { x: number; y: number; width: number; height: number } | null): void {
    this.bounds = rect && rect.width > 0 && rect.height > 0 ? rect : null;
    if (!this.bounds) {
      this.view?.setVisible(false);
      return;
    }
    const view = this.ensure();
    view.setBounds(this.bounds);
    view.setVisible(true);
  }

  /** Vue affichée à l'écran (une zone est donnée) — utile aux tests. */
  visible(): boolean {
    return this.bounds !== null && this.view !== undefined;
  }

  /** URL courante (pour « ouvrir dans le navigateur système ») : seulement si c'est une page web. */
  currentUrl(): string | null {
    const url = this.view?.webContents.getURL() ?? '';
    return url && url !== 'about:blank' && isAllowedBrowserUrl(url) ? url : null;
  }

  async handle(req: BrowserRequest): Promise<Omit<BrowserReply, 'type' | 'id'>> {
    if (req.source === 'agent') {
      this.agentActiveAt = (this.opts.now ?? Date.now)();
      this.emitState();
    }
    switch (req.op) {
      case 'state':
        return { ok: true, state: this.state() };
      case 'navigate':
        await this.navigate(req.url);
        return { ok: true, state: this.state() };
      case 'back':
        if (this.wc.navigationHistory.canGoBack()) this.wc.navigationHistory.goBack();
        await this.settle();
        return { ok: true, state: this.state() };
      case 'forward':
        if (this.wc.navigationHistory.canGoForward()) this.wc.navigationHistory.goForward();
        await this.settle();
        return { ok: true, state: this.state() };
      case 'reload':
        this.wc.reload();
        return { ok: true, state: this.state() };
      case 'stop':
        this.wc.stop();
        return { ok: true, state: this.state() };
      case 'snapshot':
        return { ok: true, snapshot: await this.snapshot(), state: this.state() };
      case 'click':
        await this.click(req.ref);
        return { ok: true, state: this.state() };
      case 'type':
        await this.type(req.ref, req.text, req.submit);
        return { ok: true, state: this.state() };
      case 'press':
        this.press(req.key);
        await this.settle();
        return { ok: true, state: this.state() };
      case 'screenshot':
        return { ok: true, image: await this.screenshot(), state: this.state() };
      case 'console':
        return { ok: true, console: dedupeConsoleLines(this.consoleLines) };
      case 'clearData':
        await this.ensure().clearData();
        this.consoleLines.length = 0;
        await this.navigate('about:blank');
        return { ok: true, state: this.state() };
    }
  }

  private async navigate(url: string): Promise<void> {
    if (!isAllowedBrowserUrl(url))
      throw new BrowserError('Seules les adresses http(s) sont autorisées');
    const wc = this.wc;
    const timeout = this.opts.loadTimeoutMs ?? 15_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        wc.loadURL(url),
        new Promise<void>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(new BrowserError(`La page n'a pas fini de charger en ${timeout / 1000} s`)),
            timeout,
          );
        }),
      ]);
    } catch (e) {
      // Redirection ou navigation remplacée (ERR_ABORTED) : la page finale est chargée, ce n'est pas une erreur.
      const msg = e instanceof Error ? e.message : String(e);
      if (!/ERR_ABORTED|\(-3\)/.test(msg)) {
        throw e instanceof BrowserError
          ? e
          : new BrowserError(
              `Chargement impossible : ${msg.replace(/^.*?(ERR_[A-Z_]+).*$/s, '$1')}`,
            );
      }
    } finally {
      if (timer) clearTimeout(timer);
      this.emitState();
    }
  }

  private run<T>(code: string): Promise<T> {
    return this.wc.executeJavaScriptInIsolatedWorld(LUMIO_WORLD, [{ code }]) as Promise<T>;
  }

  private async snapshot(): Promise<string> {
    if (!this.view) return 'Aucune page ouverte : utilise d’abord browser_navigate.';
    return String(await this.run<string>(SNAPSHOT_SCRIPT));
  }

  private async locate(ref: string): Promise<{ x: number; y: number; editable: boolean }> {
    const pos = await this.run<{ x: number; y: number; editable: boolean } | null>(
      locateScript(ref),
    );
    if (!pos)
      throw new BrowserError(
        `Élément ${ref} introuvable ou invisible : refais une lecture de la page (browser_snapshot).`,
      );
    return pos;
  }

  private async click(ref: string): Promise<void> {
    const { x, y } = await this.locate(ref);
    const at = { x: Math.round(x), y: Math.round(y) };
    this.wc.sendInputEvent({ type: 'mouseMove', ...at });
    this.wc.sendInputEvent({ type: 'mouseDown', ...at, button: 'left', clickCount: 1 });
    this.wc.sendInputEvent({ type: 'mouseUp', ...at, button: 'left', clickCount: 1 });
    await this.settle();
  }

  private async type(ref: string, text: string, submit: boolean): Promise<void> {
    const { editable } = await this.locate(ref);
    if (!editable) throw new BrowserError(`L'élément ${ref} n'est pas un champ de saisie.`);
    await this.click(ref);
    await this.run(SELECT_ACTIVE_SCRIPT); // remplace le contenu existant
    await this.wc.insertText(text);
    if (submit) this.press('Enter');
    await this.settle();
  }

  private press(key: BrowserKey): void {
    const keyCode = KEY_CODES[key];
    this.wc.sendInputEvent({ type: 'keyDown', keyCode });
    if (key === 'Enter') this.wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    this.wc.sendInputEvent({ type: 'keyUp', keyCode });
  }

  private async screenshot(): Promise<string> {
    const img = await this.wc.capturePage();
    if (img.isEmpty()) throw new BrowserError('Capture vide : la page n’est pas encore affichée.');
    const { width } = img.getSize();
    const target = width > SCREENSHOT_MAX_WIDTH ? img.resize({ width: SCREENSHOT_MAX_WIDTH }) : img;
    // JPEG qualité 80 : 3× à 5× plus léger que PNG pour les captures web (repli PNG si absent en test).
    const buf = target.toJPEG ? target.toJPEG(SCREENSHOT_JPEG_QUALITY) : target.toPNG();
    return buf.toString('base64');
  }

  private settle(): Promise<void> {
    return new Promise((r) => setTimeout(r, this.opts.settleMs ?? 250));
  }
}

/** Canal privé parent ↔ enfant (`utilityProcess`) : sous-ensemble utilisé. */
export interface BrowserBridgeChild {
  on(event: 'message', listener: (message: unknown) => void): void;
  postMessage?(message: unknown): void;
}

/** Répond aux requêtes du core (outils de l'agent, commandes de l'interface). */
export function attachBrowserBridge(
  child: BrowserBridgeChild,
  controller: BrowserController,
): void {
  child.on('message', (message) => {
    const parsed = BrowserRequestSchema.safeParse(message);
    if (!parsed.success) return; // autre type de message (secrets…) : ignoré
    const req = parsed.data;
    controller.handle(req).then(
      (r) => child.postMessage?.({ type: BROWSER_REPLY, id: req.id, ...r } satisfies BrowserReply),
      (e: unknown) =>
        child.postMessage?.({
          type: BROWSER_REPLY,
          id: req.id,
          ok: false,
          error: e instanceof Error ? e.message : 'Erreur du navigateur',
        } satisfies BrowserReply),
    );
  });
}

/** Message d'état poussé au core. */
export const browserStateMessage = (state: BrowserState) => ({ type: BROWSER_STATE, state });
