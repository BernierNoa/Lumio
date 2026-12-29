import type { LumyPresenceSettings, LumySpeechImportance } from '@lumio/protocol';

export interface LumyAnnouncement {
  text: string;
  importance: LumySpeechImportance;
  /** Conversation concernée (l'interface se tait si elle est déjà affichée). */
  sessionId?: string | undefined;
}

const RANK: Record<LumySpeechImportance, number> = { low: 0, medium: 1, high: 2 };
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Heures de silence ; la plage peut passer minuit (22:00 → 08:00). Début = fin : aucune plage. */
export function isQuiet(p: LumyPresenceSettings, at: Date): boolean {
  if (!p.quietHours) return false;
  const now = at.getHours() * 60 + at.getMinutes();
  const start = minutesOf(p.quietStart);
  const end = minutesOf(p.quietEnd);
  return start <= end ? now >= start && now < end : now >= start || now < end;
}

export function maySpeak(p: LumyPresenceSettings, importance: LumySpeechImportance, at: Date): boolean {
  return p.speech && RANK[importance] >= RANK[p.minImportance] && !isQuiet(p, at);
}

/** Première phrase d'un texte Markdown, lisible à voix haute. */
export function spokenSummary(markdown: string, max = 160): string {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*(#{1,6}|[-*+>]|\d+\.)\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`~|]/g, '')
    .trim();
  const line = plain.split('\n').find((l) => l.trim())?.trim() ?? '';
  const sentence = /^.*?[.!?…](?=\s|$)/.exec(line)?.[0] ?? line;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}

/** Regroupe une rafale : deux annonces au plus sont dites en entier, les plus importantes d'abord. */
export function mergeAnnouncements(items: readonly LumyAnnouncement[]): LumyAnnouncement | null {
  const [first, second, ...others] = [...items].sort(
    (a, b) => RANK[b.importance] - RANK[a.importance],
  );
  if (!first) return null;
  if (!second) return first;
  const text = [first.text, second.text];
  if (others.length)
    text.push(others.length === 1 ? 'Et une autre nouvelle.' : `Et ${others.length} autres nouvelles.`);
  return { text: text.join(' '), importance: first.importance };
}
