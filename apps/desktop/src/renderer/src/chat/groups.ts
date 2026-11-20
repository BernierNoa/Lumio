import type { SessionInfo } from '@lumio/protocol';

export interface ConversationGroup {
  id: 'today' | 'yesterday' | 'week' | 'older';
  label: string;
  sessions: SessionInfo[];
}

const LABELS: Record<ConversationGroup['id'], string> = {
  today: "Aujourd'hui",
  yesterday: 'Hier',
  week: '7 derniers jours',
  older: 'Plus ancien',
};

const startOfDay = (ts: number) => {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Minuscules sans accents, pour une recherche tolérante. */
export const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

export function matchesQuery(
  session: Pick<SessionInfo, 'title' | 'preview'>,
  query: string,
): boolean {
  const q = normalize(query.trim());
  if (!q) return true;
  return normalize(`${session.title} ${session.preview ?? ''}`).includes(q);
}

/** Conversations de chat filtrées par recherche, triées par activité récente, groupées par date. */
export function groupConversations(
  sessions: readonly SessionInfo[],
  now: number,
  query = '',
): ConversationGroup[] {
  const today = startOfDay(now);
  const day = 86_400_000;
  const buckets: Record<ConversationGroup['id'], SessionInfo[]> = {
    today: [],
    yesterday: [],
    week: [],
    older: [],
  };
  const chats = sessions
    .filter((s) => s.kind === 'chat' && matchesQuery(s, query))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  for (const s of chats) {
    const t = s.updatedAt;
    const id: ConversationGroup['id'] =
      t >= today
        ? 'today'
        : t >= today - day
          ? 'yesterday'
          : t >= today - 7 * day
            ? 'week'
            : 'older';
    buckets[id].push(s);
  }
  return (Object.keys(buckets) as ConversationGroup['id'][])
    .filter((id) => buckets[id].length > 0)
    .map((id) => ({ id, label: LABELS[id], sessions: buckets[id] }));
}

/** Date courte pour la liste : heure aujourd'hui, « Hier », sinon jour et mois. */
export function formatWhen(ts: number, now: number): string {
  const today = startOfDay(now);
  if (ts >= today)
    return new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (ts >= today - 86_400_000) return 'Hier';
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}
