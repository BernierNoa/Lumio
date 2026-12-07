import type { PermissionMode } from '@lumio/protocol';
import type { TranscriptItem } from '../chat/transcript';

export const MODES: ReadonlyArray<{ id: PermissionMode; label: string; hint: string }> = [
  { id: 'default', label: 'Demander', hint: 'Chaque action sensible demande ta validation' },
  {
    id: 'acceptEdits',
    label: 'Accepter les éditions',
    hint: 'Les modifications de fichiers sont acceptées, le reste demande',
  },
  {
    id: 'auto',
    label: 'Auto',
    hint: 'Toutes les actions et outils sont acceptés automatiquement sans demander',
  },
  {
    id: 'plan',
    label: 'Plan',
    hint: 'Lumio propose un plan, rien n’est modifié avant ton accord',
  },
];

export const modeLabel = (mode: PermissionMode): string =>
  MODES.find((m) => m.id === mode)?.label ?? mode;

/** Maj+Tab : default → acceptEdits → auto → plan → default. */
export function nextMode(mode: PermissionMode): PermissionMode {
  const i = MODES.findIndex((m) => m.id === mode);
  return MODES[(i + 1) % MODES.length]!.id;
}

export type PermissionItem = Extract<TranscriptItem, { kind: 'permission' }>;

/** `ExitPlanMode` n'est pas une permission d'outil : on présente le plan complet à approuver. */
export const isPlanRequest = (item: Pick<PermissionItem, 'tool'>): boolean =>
  item.tool === 'ExitPlanMode';

export function planText(item: Pick<PermissionItem, 'input'>): string {
  const plan = item.input['plan'];
  return typeof plan === 'string' ? plan : JSON.stringify(item.input, null, 2);
}

/** « Toujours autoriser » : libellé explicite sur sa portée (cette session, cet outil). */
export const alwaysLabel = (tool: string): string =>
  `Toujours autoriser ${tool} pour cette session`;

/** Libellé de l'état d'une demande tranchée. */
export function outcomeLabel(item: Pick<PermissionItem, 'state' | 'tool'>): string {
  if (item.state === 'pending') return 'En attente de ta réponse';
  if (item.state === 'deny') return isPlanRequest(item) ? 'Plan refusé' : 'Refusé';
  if (item.state === 'allowAlways') return `Autorisé pour toute la session (${item.tool})`;
  return isPlanRequest(item) ? 'Plan approuvé' : 'Autorisé une fois';
}

/** Dernière détection de « fichier mentionné » : `@` + début de chemin juste avant le curseur. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (!m) return null;
  return { start: caret - m[1]!.length - 1, query: m[1]! };
}

/** Remplace la mention en cours par le chemin choisi (suivi d'une espace). */
export function applyMention(
  text: string,
  caret: number,
  file: string,
): { text: string; caret: number } {
  const m = mentionAt(text, caret);
  if (!m) return { text, caret };
  const insert = `@${file} `;
  const out = text.slice(0, m.start) + insert + text.slice(caret);
  return { text: out, caret: m.start + insert.length };
}

/** Chemins `@fichier` présents dans un message (pour les envoyer comme pièces jointes validées par le core). */
export function extractMentions(text: string, known: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:^|\s)@([^\s]+)/g)) {
    if (known.has(m[1]!)) out.add(m[1]!);
  }
  return [...out];
}
