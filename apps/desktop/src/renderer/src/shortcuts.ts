import type { SessionInfo } from '@lumio/protocol';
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

/** Pages de la barre latérale, dans l'ordre du rail : Ctrl+1…9 suivent cet ordre. */
export const NAV_PAGES: ReadonlyArray<{ route: Route; label: string; keywords?: string }> = [
  { route: 'chat', label: 'Chat', keywords: 'conversation discussion' },
  { route: 'projects', label: 'Projets', keywords: 'connaissances documents' },
  { route: 'agents', label: 'Agents', keywords: 'ia autonome planification cron mission équipe' },
  { route: 'code', label: 'Code', keywords: 'session projet agent' },
  { route: 'browser', label: 'Navigateur', keywords: 'web internet' },
  {
    route: 'tools',
    label: 'MCP & Skills',
    keywords: 'mcp serveurs outils skills compétences',
  },
  { route: 'usage', label: 'Quotas', keywords: 'tokens limites consommation usage' },
  { route: 'servers', label: 'Serveurs', keywords: 'vps distants ssh' },
  {
    route: 'workflows',
    label: 'Workflows',
    keywords: 'automatisation déclencheur étapes n8n flux cron',
  },
  {
    route: 'artifacts',
    label: 'Artéfacts',
    keywords: 'artefact artifact page html markdown svg partage lien aperçu',
  },
  {
    route: 'memory',
    label: 'Mémoire',
    keywords: 'souvenirs faits préférences contexte export import',
  },
  {
    route: 'kanban',
    label: 'Kanban',
    keywords: 'idées tâches tableau file autonome supervision',
  },
  {
    route: 'lumy',
    label: 'Lumy',
    keywords: 'compagnon agent persistant proactif missions routines approbations espaces heartbeat',
  },
  { route: 'settings', label: 'Réglages', keywords: 'préférences options paramètres' },
];

// Ctrl+1…9 : les neuf premières pages ; Réglages garde Ctrl+,.
const NAV_SHORTCUTS: ShortcutDef[] = NAV_PAGES.slice(0, 9).map((p, i) => ({
  id: `go-${p.route}`,
  group: 'Navigation',
  label: `Aller à ${p.label}`,
  keys: `Ctrl+${i + 1}`,
  global: { key: String(i + 1) },
}));

/** Raccourci d'une page (pour les infobulles du rail). */
export const keysOfRoute = (route: Route): string | undefined =>
  route === 'settings' ? 'Ctrl+,' : NAV_SHORTCUTS.find((s) => s.id === `go-${route}`)?.keys;

export const SHORTCUTS: ShortcutDef[] = [
  {
    id: 'new-window',
    group: 'Général',
    label: 'Nouvelle fenêtre',
    keys: 'Ctrl+Maj+N',
    global: { key: 'n', shift: true },
  },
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
  ...NAV_SHORTCUTS,
  {
    id: 'new',
    group: 'Conversation',
    label: 'Nouvelle conversation / session',
    keys: 'Ctrl+N',
    global: { key: 'n' },
  },
  {
    id: 'rail',
    group: 'Navigation',
    label: 'Déplier / réduire la colonne latérale',
    keys: 'Ctrl+B',
    global: { key: 'b' },
  },
  {
    id: 'topbar',
    group: 'Navigation',
    label: 'Réduire / afficher la barre supérieure',
    keys: 'Ctrl+Maj+H',
    global: { key: 'h', shift: true },
  },
  { id: 'send', group: 'Conversation', label: 'Envoyer le message', keys: 'Entrée' },
  { id: 'newline', group: 'Conversation', label: 'Saut de ligne', keys: 'Maj+Entrée' },
  { id: 'mode', group: 'Conversation', label: 'Changer de mode de permission', keys: 'Maj+Tab' },
  { id: 'interrupt', group: 'Conversation', label: 'Interrompre l’agent', keys: 'Échap' },
  { id: 'panel', group: 'Panneau', label: 'Afficher / masquer Diff et Terminal', keys: 'Ctrl+J' },
  { id: 'copy-term', group: 'Panneau', label: 'Copier dans le terminal', keys: 'Ctrl+Maj+C' },
  { id: 'code-split', group: 'Panneau', label: 'Scinder la vue Code côte à côte', keys: 'Ctrl+\\' },
  {
    id: 'code-close-tab',
    group: 'Panneau',
    label: 'Fermer l’onglet de code actif',
    keys: 'Ctrl+Maj+W',
  },
  { id: 'code-next-tab', group: 'Panneau', label: 'Onglet de code suivant', keys: 'Ctrl+Tab' },
  {
    id: 'code-prev-tab',
    group: 'Panneau',
    label: 'Onglet de code précédent',
    keys: 'Ctrl+Maj+Tab',
  },
  {
    id: 'code-focus-pane',
    group: 'Panneau',
    label: 'Focaliser le volet 1, 2 ou 3',
    keys: 'Alt+1…3',
  },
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

/** Conversations et sessions les plus récentes, proposées dans la palette (« Ouvrir : … »). */
export function recentSessions(
  state: { sessions: Record<string, SessionInfo> },
  open: (s: SessionInfo) => void,
  limit = 8,
): PaletteCommand[] {
  return Object.values(state.sessions)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit)
    .map((s) => ({
      id: `open-${s.id}`,
      label: `Ouvrir : ${s.title || 'Sans titre'}`,
      keywords: `${s.kind === 'chat' ? 'chat conversation' : 'code session'} récent`,
      run: () => open(s),
    }));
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
