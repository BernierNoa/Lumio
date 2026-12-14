import { z } from 'zod';
import { Effort, Provider } from './common';

/**
 * Agents : une IA nommée avec un rôle, des instructions, une mission et un contexte (connaissances), qui garde sa
 * propre conversation, utilise les serveurs MCP globaux, discute avec les autres agents (MCP interne
 * `lumio_agents`) et peut agir seule selon une planification cron.
 */

export const AgentName = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine((v) => !/[\0\r\n]/.test(v), 'Nom invalide');
export const AgentText = z.string().max(40_000);
/** Contexte (connaissances, notes) : texte libre plus long. */
export const AgentContext = z
  .string()
  .max(200_000)
  .refine((v) => !v.includes('\0'), 'Le contexte doit être du texte');

const FIELD = String.raw`(\*|\d{1,2}(-\d{1,2})?)(\/\d{1,2})?`;
const CRON_RE = new RegExp(`^${FIELD}(,${FIELD})*$`);
const CRON_LIMITS: Array<[number, number]> = [
  [0, 59], // minute
  [0, 23], // heure
  [1, 31], // jour du mois
  [1, 12], // mois
  [0, 7], // jour de la semaine (0 et 7 = dimanche)
];

/**
 * Expression cron à 5 champs (minute heure jour mois jour-de-semaine), heure locale : `*`, valeurs, plages `a-b`,
 * listes `a,b` et pas `*\/n`. Renvoie l'ensemble des valeurs de chaque champ, ou null si l'expression est invalide.
 */
export function parseCron(expr: string): number[][] | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const out: number[][] = [];
  for (let i = 0; i < 5; i++) {
    const field = parts[i]!;
    const [min, max] = CRON_LIMITS[i]!;
    if (!CRON_RE.test(field)) return null;
    const values = new Set<number>();
    for (const item of field.split(',')) {
      const [range, stepRaw] = item.split('/');
      const step = stepRaw ? Number(stepRaw) : 1;
      if (!step) return null;
      let lo = min;
      let hi = max;
      if (range !== '*') {
        const [a, b] = range!.split('-').map(Number);
        lo = a!;
        hi = b ?? (stepRaw ? max : a!);
      }
      if (lo < min || hi > max || lo > hi) return null;
      for (let v = lo; v <= hi; v += step) values.add(i === 4 && v === 7 ? 0 : v);
    }
    out.push([...values].sort((a, b) => a - b));
  }
  return out;
}

/** La date (heure locale) correspond-elle à l'expression ? Jour du mois et jour de semaine : « ou » si les deux sont restreints (comme cron). */
export function cronMatches(fields: number[][], d: Date): boolean {
  const [mi, h, dom, mon, dow] = fields as [number[], number[], number[], number[], number[]];
  if (!mi.includes(d.getMinutes()) || !h.includes(d.getHours())) return false;
  if (!mon.includes(d.getMonth() + 1)) return false;
  const domAll = dom.length === 31;
  const dowAll = dow.length === 7;
  const domOk = dom.includes(d.getDate());
  const dowOk = dow.includes(d.getDay());
  if (domAll || dowAll) return domOk && dowOk;
  return domOk || dowOk;
}

/** Prochaine échéance (à la minute) après `from`, cherchée sur un an ; null si aucune. */
export function nextCronRun(expr: string, from: Date): number | null {
  const fields = parseCron(expr);
  if (!fields) return null;
  const d = new Date(from.getTime());
  d.setSeconds(0, 0);
  for (let i = 0; i < 366 * 24 * 60; i++) {
    d.setMinutes(d.getMinutes() + 1);
    if (cronMatches(fields, d)) return d.getTime();
  }
  return null;
}

export const CronExpr = z
  .string()
  .trim()
  .max(120)
  .refine(
    (v) => parseCron(v) !== null,
    'Expression cron invalide (5 champs : min heure jour mois jour-semaine)',
  );

export const AgentRunTrigger = z.enum(['manual', 'schedule', 'agent']);
export type AgentRunTrigger = z.infer<typeof AgentRunTrigger>;

/** Accès d'un agent à la mémoire persistante : aucune, lecture seule (global+projet+agent), ou lecture/écriture. */
export const AgentMemoryMode = z.enum(['none', 'read', 'read_write']);
export type AgentMemoryMode = z.infer<typeof AgentMemoryMode>;

export const AgentInfo = z.object({
  id: z.string(),
  name: z.string(),
  /** Rôle en une phrase (affiché, et donné aux autres agents). */
  role: z.string(),
  instructions: z.string(),
  mission: z.string(),
  context: z.string(),
  provider: Provider,
  model: z.string().nullable(),
  effort: Effort.nullable(),
  /** Accès aux serveurs MCP de portée globale (et au navigateur intégré). */
  mcp: z.boolean(),
  /** Peut écrire aux autres agents (MCP `lumio_agents`). */
  talk: z.boolean(),
  /** Accès mémoire de l'agent (`none` | `read` | `read_write`). */
  memoryMode: AgentMemoryMode.default('none'),
  /** Agent « code » : travaille dans ce projet (conversation de code : lecture, édition, commandes). null = agent classique. */
  projectId: z.string().nullable().default(null),
  schedule: z.string().nullable(),
  scheduleEnabled: z.boolean(),
  /** Si vrai, chaque exécution planifiée repart d'un contexte moteur neuf (seul le dernier compte rendu est gardé). */
  freshSessionOnCron: z.boolean().default(false),
  /** Conversation de l'agent (créée à la première exécution). */
  sessionId: z.string().nullable(),
  lastRunAt: z.number().int().nullable(),
  lastRunTrigger: AgentRunTrigger.nullable(),
  /** Prochaine exécution planifiée (calculée), sinon null. */
  nextRunAt: z.number().int().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type AgentInfo = z.infer<typeof AgentInfo>;

export const AgentDraft = z
  .object({
    name: AgentName,
    role: z.string().max(300).default(''),
    instructions: AgentText.default(''),
    mission: AgentText.default(''),
    context: AgentContext.default(''),
    provider: Provider.default('claude'),
    model: z.string().max(120).nullable().default(null),
    effort: Effort.nullable().default(null),
    mcp: z.boolean().default(true),
    talk: z.boolean().default(true),
    memoryMode: AgentMemoryMode.default('none'),
    projectId: z.string().min(1).nullable().default(null),
    schedule: CronExpr.nullable().default(null),
    scheduleEnabled: z.boolean().default(false),
    freshSessionOnCron: z.boolean().default(false),
  })
  .strict();
export type AgentDraft = z.infer<typeof AgentDraft>;
export type AgentDraftInput = z.input<typeof AgentDraft>;

export const AgentPatch = z
  .object({
    name: AgentName.optional(),
    role: z.string().max(300).optional(),
    instructions: AgentText.optional(),
    mission: AgentText.optional(),
    context: AgentContext.optional(),
    provider: Provider.optional(),
    model: z.string().max(120).nullable().optional(),
    effort: Effort.nullable().optional(),
    mcp: z.boolean().optional(),
    talk: z.boolean().optional(),
    memoryMode: AgentMemoryMode.optional(),
    projectId: z.string().min(1).nullable().optional(),
    schedule: CronExpr.nullable().optional(),
    scheduleEnabled: z.boolean().optional(),
    freshSessionOnCron: z.boolean().optional(),
  })
  .strict();
export type AgentPatch = z.infer<typeof AgentPatch>;

/** Planifications proposées dans l'interface. */
export const CRON_PRESETS: ReadonlyArray<{ label: string; cron: string }> = [
  { label: 'Toutes les heures', cron: '0 * * * *' },
  { label: 'Chaque matin (8 h)', cron: '0 8 * * *' },
  { label: 'Jours ouvrés (9 h)', cron: '0 9 * * 1-5' },
  { label: 'Chaque soir (19 h)', cron: '0 19 * * *' },
  { label: 'Chaque lundi (9 h)', cron: '0 9 * * 1' },
];
