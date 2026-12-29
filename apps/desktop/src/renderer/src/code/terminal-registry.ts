import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITheme } from '@xterm/xterm';
import type { TerminalHost } from './panel-controller';

interface Entry {
  term: Terminal;
  fit: FitAddon;
  /** Élément persistant : détaché de l'écran quand l'onglet est caché, mais l'historique reste dans xterm. */
  host: HTMLDivElement;
  onInput: (data: string) => void;
}

const entries = new Map<string, Entry>();

/** Couleurs lues dans les tokens CSS (aucune valeur en dur, comme le reste de l'UI). */
function themeFromTokens(): ITheme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: v('--color-bg'),
    foreground: v('--color-fg'),
    cursor: v('--color-code'),
    cursorAccent: v('--color-bg'),
    selectionBackground: v('--color-selection') || v('--color-line'),
    brightBlack: v('--color-fg-2'),
    red: v('--color-danger'),
    green: v('--color-ok'),
    yellow: v('--color-warn'),
    blue: v('--color-code'),
    magenta: v('--color-chat'),
  };
}

function copySelection(term: Terminal): void {
  const text = term.getSelection();
  if (text) void navigator.clipboard.writeText(text).catch(() => undefined);
}

export const xtermHost: TerminalHost & {
  mount(id: string, container: HTMLElement): void;
  unmount(id: string): void;
  fit(id: string): void;
  focus(id: string): void;
  sendInput(id: string, data: string): void;
  refreshTheme(): void;
} = {
  create(info, handlers) {
    const css = getComputedStyle(document.documentElement);
    const term = new Terminal({
      fontFamily: css.getPropertyValue('--font-mono').trim() || 'monospace',
      fontSize: 13,
      cursorBlink: true,
      scrollback: 5000,
      theme: themeFromTokens(),
      allowProposedApi: false,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // Liens http(s) cliquables : ouverture déléguée au processus principal (setWindowOpenHandler), jamais ici.
    term.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri, '_blank', 'noopener')));
    const host = document.createElement('div');
    host.className = 'h-full w-full';
    host.dataset['terminalId'] = info.id;
    term.open(host);
    if (info.history) term.write(info.history);
    term.onData(handlers.onInput);
    term.onResize(({ cols, rows }) => {
      host.dataset['cols'] = String(cols);
      host.dataset['rows'] = String(rows);
      handlers.onResize(cols, rows);
    });
    host.dataset['cols'] = String(term.cols);
    host.dataset['rows'] = String(term.rows);
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const ctrl = e.ctrlKey || e.metaKey;
      // Raccourci global du panneau (Ctrl+J) : xterm ne le consomme pas, l'événement remonte.
      if (
        ctrl &&
        !e.shiftKey &&
        ['j', 'k', '/', ',', '1', '2', '3', '4', 'n'].includes(e.key.toLowerCase())
      )
        return false;
      // Copier : Ctrl+Maj+C, ou Ctrl+C quand du texte est sélectionné (sinon Ctrl+C reste un SIGINT).
      if (ctrl && e.key.toLowerCase() === 'c' && (e.shiftKey || term.hasSelection())) {
        copySelection(term);
        return false;
      }
      // Coller (Ctrl+V / Ctrl+Maj+V) : l'événement `paste` natif est géré par xterm.
      return true;
    });
    entries.set(info.id, { term, fit, host, onInput: handlers.onInput });
  },
  has: (id) => entries.has(id),
  write(id, data) {
    entries.get(id)?.term.write(data);
  },
  reset(id, history) {
    const e = entries.get(id);
    if (!e) return;
    e.term.reset();
    if (history) e.term.write(history);
  },
  dispose(id) {
    const e = entries.get(id);
    if (!e) return;
    e.term.dispose();
    e.host.remove();
    entries.delete(id);
  },
  size() {
    // Mesure approximative avant l'affichage ; le FitAddon corrige dès que l'onglet est monté.
    return { cols: 100, rows: 16 };
  },
  mount(id, container) {
    const e = entries.get(id);
    if (!e) return;
    if (e.host.parentElement !== container) {
      container.replaceChildren(e.host);
    }
    xtermHost.fit(id);
    // La mesure des caractères dépend de la police et de la mise en page : on recale après le premier rendu.
    requestAnimationFrame(() => xtermHost.fit(id));
    void document.fonts?.ready.then(() => xtermHost.fit(id));
  },
  unmount(id) {
    entries.get(id)?.host.remove();
  },
  fit(id) {
    const e = entries.get(id);
    if (!e || !e.host.isConnected || e.host.clientWidth === 0 || e.host.clientHeight === 0) return;
    try {
      e.fit.fit();
    } catch {
      /* conteneur pas encore mesurable */
    }
  },
  focus(id) {
    entries.get(id)?.term.focus();
  },
  sendInput(id, data) {
    entries.get(id)?.onInput(data);
  },
  refreshTheme() {
    if (entries.size === 0 || typeof document === 'undefined') return;
    const theme = themeFromTokens();
    for (const e of entries.values()) {
      e.term.options.theme = theme;
    }
  },
};
