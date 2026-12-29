import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { win32 } from 'node:path';
import type { LumyActionKind } from '../lumy-policy';

export interface PcApp {
  name: string;
  id: string;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim();

/** Applications du menu Démarrer qui répondent à un nom dit ou tapé, limitées au meilleur niveau de ressemblance. */
export function matchApps(apps: readonly PcApp[], query: string): PcApp[] {
  const q = fold(query);
  if (!q) return [];
  const levels: Array<(name: string) => boolean> = [
    (n) => n === q,
    (n) => n.startsWith(`${q} `),
    (n) => ` ${n} `.includes(` ${q} `),
    (n) => n.replace(/ /g, '').includes(q.replace(/ /g, '')),
    (n) => q.split(' ').every((w) => n.includes(w)),
  ];
  for (const level of levels) {
    const found = apps.filter((a) => level(fold(a.name)));
    if (found.length) return found;
  }
  return [];
}

/** Le menu Démarrer contient aussi des désinstallateurs. */
export const appKind = (app: PcApp): LumyActionKind =>
  /uninstall|desinstall|remove|supprimer/.test(fold(app.name)) ? 'sensitive' : 'write';

/** Protocoles ouverts sans risque connu ; les autres (`ms-msdt:`, `search-ms:`…) ont servi à des attaques. */
const PROTOCOLS = new Set([
  'http:',
  'https:',
  'mailto:',
  'ms-settings:',
  'spotify:',
  'steam:',
  'discord:',
]);
const SHELL_FOLDERS: Record<string, string> = {
  downloads: 'Downloads',
  documents: 'Personal',
  desktop: 'Desktop',
  pictures: 'My Pictures',
  music: 'My Music',
  videos: 'My Video',
  recyclebin: 'RecycleBinFolder',
};
/** Fichiers qui s'affichent ou se lisent. Tout le reste peut exécuter du code et demande un accord. */
const PASSIVE = new Set(
  (
    'txt md log csv json pdf rtf docx xlsx pptx odt ods odp epub png jpg jpeg gif webp bmp ico tif tiff heic avif ' +
    'mp3 wav flac ogg m4a aac opus wma mp4 mkv avi mov webm wmv m4v srt zip 7z rar'
  ).split(' '),
);

const kindOnDisk = (path: string): 'folder' | 'file' | null => {
  try {
    return statSync(path).isDirectory() ? 'folder' : 'file';
  } catch {
    return null;
  }
};

/** Valide ce que Lumy veut ouvrir et dit si l'utilisateur doit donner son accord. Lève une erreur si c'est interdit. */
export function resolveTarget(
  input: string,
  onDisk: (path: string) => 'folder' | 'file' | null = kindOnDisk,
  home = homedir(),
): { target: string; kind: LumyActionKind } {
  const raw = input.trim();
  // eslint-disable-next-line no-control-regex -- caractères de contrôle refusés
  if (!raw || /[\x00-\x1f"]/.test(raw)) throw new Error('Cible invalide.');
  const folder = SHELL_FOLDERS[raw.toLowerCase()];
  if (folder) return { target: `shell:${folder}`, kind: 'write' };

  const expanded = /^~(?=[\\/]|$)/.test(raw) ? home + raw.slice(1) : raw;
  if (/^[a-z]:[\\/]/i.test(expanded)) {
    const path = win32.normalize(expanded);
    if (path.indexOf(':', 2) >= 0) throw new Error('Chemin invalide.');
    const found = onDisk(path);
    if (!found) throw new Error(`Introuvable : ${path}`);
    const ext = win32.extname(path).slice(1).toLowerCase();
    return { target: path, kind: found === 'folder' || PASSIVE.has(ext) ? 'write' : 'sensitive' };
  }
  // Un chemin réseau enverrait les identifiants Windows au serveur visé.
  if (/^[\\/]/.test(expanded)) throw new Error('Les chemins réseau et relatifs sont refusés.');

  let url: URL;
  try {
    url = new URL(expanded);
  } catch {
    throw new Error(
      'Donne une adresse complète (https://…), un chemin absolu ou un dossier connu.',
    );
  }
  if (!PROTOCOLS.has(url.protocol)) throw new Error(`Protocole refusé : ${url.protocol}`);
  return { target: url.href, kind: 'write' };
}

const NAMED_KEYS: Record<string, number> = {
  ctrl: 0x11,
  shift: 0x10,
  alt: 0x12,
  enter: 0x0d,
  tab: 0x09,
  escape: 0x1b,
  esc: 0x1b,
  space: 0x20,
  backspace: 0x08,
  delete: 0x2e,
  insert: 0x2d,
  home: 0x24,
  end: 0x23,
  pageup: 0x21,
  pagedown: 0x22,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
};

/** « ctrl+shift+s » → codes de touches Windows. La touche Windows, qui agit hors de la fenêtre visée, est refusée. */
export function parseShortcut(shortcut: string): number[] {
  const parts = shortcut
    .toLowerCase()
    .split('+')
    .map((p) => p.trim());
  const keys = parts.map((p) => {
    const named = Object.hasOwn(NAMED_KEYS, p) ? NAMED_KEYS[p] : undefined;
    if (named !== undefined) return named;
    if (/^[a-z0-9]$/.test(p)) return p.toUpperCase().charCodeAt(0);
    const fn = /^f([1-9]|1[0-2])$/.exec(p);
    if (fn) return 0x6f + Number(fn[1]);
    throw new Error(`Touche inconnue ou refusée : « ${p} ».`);
  });
  const modifiers = new Set([0x10, 0x11, 0x12]);
  if (
    keys.length > 4 ||
    !keys.slice(0, -1).every((k) => modifiers.has(k)) ||
    modifiers.has(keys.at(-1)!)
  )
    throw new Error(`Raccourci invalide : « ${shortcut} » (ex. ctrl+s, alt+f4, enter).`);
  return keys;
}

export const MEDIA_KEYS = { play_pause: 0xb3, next: 0xb0, previous: 0xb1, stop: 0xb2 } as const;
