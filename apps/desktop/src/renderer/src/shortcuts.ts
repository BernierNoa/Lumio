import type { Route } from './router';

/** Raccourcis de l'app : source UNIQUE pour le gestionnaire global, la palette (Ctrl+K) et l'aide (Ctrl+/). */
export interface ShortcutDef {
  id: string;
  group: 'Général' | 'Navigation' | 'Conversation' | 'Panneau';
  label: string;
  /** Affichage (ex. « Ctrl+K ») ; `Ctrl` devient `⌘` sur macOS à l'affichage. */
  keys: string;
  /** Raccourci géré globalement (sinon : indicatif, géré par le composant concerné). */
  global?: { key: string; shift?: boolean };
}

export const SHORTCUTS: ShortcutDef[] = [
  {
    id: 'palette',
    group: 'Général',
    label: 'Palette de commandes',
    keys: 'Ctrl+K',
    global: { key: 'k' },
  },
  {
    id: 'search',
    group: 'Général',
    label: 'Rechercher dans toutes les conversations',
    keys: 'Ctrl+Maj+F',
    global: { key: 'f', shift: true },
  },
  {
    id: 'help',
    group: 'Général',
    label: 'Aide des raccourcis',
    keys: 'Ctrl+/',
    global: { key: '/' },
  },
  {
    id: 'settings',
    group: 'Navigation',
    label: 'Ouvrir les réglages',
    keys: 'Ctrl+,',
    global: { key: ',' },
  },
  {
    id: 'go-chat',
    group: 'Navigation',
    label: 'Aller au Chat',
    keys: 'Ctrl+1',
    global: { key: '1' },
  },
  {
    id: 'go-code',
    group: 'Navigation',
    label: 'Aller à Code',
    keys: 'Ctrl+2',
    global: { key: '2' },
  },
  { id: 'go-mcp', group: 'Navigation', label: 'Aller à MCP', keys: 'Ctrl+3', global: { key: '3' } },
  {
    id: 'go-settings',
    group: 'Navigation',
    label: 'Aller aux Réglages',
    keys: 'Ctrl+4',
    global: { key: '4' },
  },
  {
    id: 'new',
    group: 'Conversation',
    label: 'Nouvelle conversation / session',
    keys: 'Ctrl+N',
    global: { key: 'n' },
  },
  { id: 'send', group: 'Conversation', label: 'Envoyer le message', keys: 'Entrée' },
  { id: 'newline', group: 'Conversation', label: 'Saut de ligne', keys: 'Maj+Entrée' },
  { id: 'mode', group: 'Conversation', label: 'Changer de mode de permission', keys: 'Maj+Tab' },
  { id: 'interrupt', group: 'Conversation', label: 'Interrompre l’agent', keys: 'Échap' },
  { id: 'panel', group: 'Panneau', label: 'Afficher / masquer Diff et Terminal', keys: 'Ctrl+J' },
  { id: 'copy-term', group: 'Panneau', label: 'Copier dans le terminal', keys: 'Ctrl+Maj+C' },
];

/** `e` correspond-il au raccourci global `def` ? (Ctrl ou ⌘, sans Alt ; Maj seulement si demandé.) */
export function matchesShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  def: ShortcutDef,
): boolean {
  if (!def.global) return false;
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
  if (!!def.global.shift !== e.shiftKey) return false;
  return e.key.toLowerCase() === def.global.key;
}

export function findShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): ShortcutDef | undefined {
  return SHORTCUTS.find((s) => matchesShortcut(e, s));
}

export const displayKeys = (keys: string, platform: string): string =>
  platform === 'darwin' ? keys.replace(/Ctrl\+/g, '⌘').replace(/Maj\+/g, '⇧') : keys;

// ───────── commandes de la palette ─────────

export interface PaletteCommand {
  id: string;
  label: string;
  /** Mots supplémentaires pour la recherche. */
  keywords?: string;
  keys?: string;
  run: () => void;
}

/** Normalise pour la recherche : minuscules, sans accents. */
export const normalize = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Filtre : tous les mots de la requête doivent se retrouver (insensible aux accents et à la casse) ; ordre conservé. */
export function filterCommands(
  commands: readonly PaletteCommand[],
  query: string,
): PaletteCommand[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...commands];
  return commands.filter((c) => {
    const hay = normalize(`${c.label} ${c.keywords ?? ''}`);
    return words.every((w) => hay.includes(w));
  });
}

export const ROUTE_OF_SHORTCUT: Record<string, Route> = {
  'go-chat': 'chat',
  'go-code': 'code',
  'go-mcp': 'mcp',
  'go-settings': 'settings',
  settings: 'settings',
};
