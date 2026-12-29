import type { LumyAsk, LumyPresenceSettings, LumySpeechImportance } from '@lumio/protocol';

export interface LumyAnnouncement {
  text: string;
  importance: LumySpeechImportance;
  /** Conversation concernée (l'interface se tait si elle est déjà affichée). */
  sessionId?: string | undefined;
  /** Question fermée : dite seule (jamais regroupée), l'utilisateur peut y répondre à la voix. */
  ask?: LumyAsk | undefined;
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

export interface SpokenRequest {
  /** Ce qui est demandé, dit en entier : l'utilisateur n'accepte que ce qu'il a entendu. */
  text: string;
  /** Faux : l'accord se donne à l'écran. */
  canApprove: boolean;
}

const SPOKEN_MAX = 140;
/** Destructif, irréversible, publié, ou dont l'effet réel ne s'entend pas : à relire à l'écran. */
const SCREEN_ONLY =
  /\b(rm|rmdir|unlink|shred|dd|mkfs\S*|sudo|su|kill|pkill|killall|shutdown|reboot|truncate|drop|delete|destroy|purge|prune|eval|base64|publish|chmod|chown|deploy|clean|restore|reset|revert)\b|--?(force|delete|hard|mirror)\b|\s-[a-z]*[fdD]\b|\bpush\b.*\s\+|\|\s*\w*sh\b|<\(|\$\(|`|supprim|effac|détrui|paie|payer|envo[iy]|publi/i;
const SENSITIVE_PATH = /(^|[\\/])(\.env[^\\/]*|\.git|\.ssh|\.aws|\.claude|\.npmrc|\.\w*rc|\.\w*profile|credentials[^\\/]*|[^\\/]*\.(pem|key))([\\/]|$)/i;

/** Une phrase entièrement audible : courte, sur une ligne, sans caractère de contrôle ni invisible. */
function audible(s: string): boolean {
  return s.length > 0 && s.length <= SPOKEN_MAX && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);
}

export function safeAloud(s: string): boolean {
  return audible(s) && !SCREEN_ONLY.test(s);
}

const oneLine = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > SPOKEN_MAX ? `${t.slice(0, SPOKEN_MAX - 1)}…` : t;
};

/** Décrit une demande de permission d'un moteur. Tout outil inconnu est annoncé, mais se valide à l'écran. */
export function spokenPermission(tool: string, input: Record<string, unknown>): SpokenRequest {
  const str = (k: string) => (typeof input[k] === 'string' ? input[k].trim() : '');
  if (tool === 'AskUserQuestion') return { text: 'te poser une question', canApprove: false };
  if (tool === 'ExitPlanMode') return { text: 'te faire valider son plan', canApprove: false };
  const command = str('command');
  if (command && !tool.startsWith('mcp__')) {
    // Une option hors du commun (ex. sortie du bac à sable) ne s'entendrait pas.
    const plain = Object.keys(input).every((k) => ['command', 'description', 'timeout'].includes(k));
    return {
      text: `exécuter la commande : ${oneLine(command)}`,
      canApprove: plain && safeAloud(command),
    };
  }
  const path = str('file_path') || str('notebook_path');
  if (path && ['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool))
    return {
      text: `${tool === 'Read' ? 'lire' : 'modifier'} le fichier ${oneLine(path)}`,
      canApprove: audible(path) && !SENSITIVE_PATH.test(path),
    };
  return {
    text: `utiliser l’outil ${oneLine(tool.replace(/^mcp__(.+?)__/, '$1, ').replace(/_/g, ' '))}`,
    canApprove: false,
  };
}
