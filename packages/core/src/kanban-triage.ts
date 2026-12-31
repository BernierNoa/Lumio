import type { KanbanComplexity } from '@lumio/protocol';
import type { AgentAdapter } from './adapter';
import { extractJson, schemaInstruction, validateJson } from './json-schema';
import { askReadOnly } from './read-only-ask';

const TRIAGE_TIMEOUT_MS = 5 * 60_000;
const BRIEF_MAX_CHARS = 6_000;

const SCHEMA = {
  type: 'object',
  properties: {
    complexity: { type: 'string', enum: ['small', 'medium', 'large'] },
    brief: { type: 'string', description: 'cahier des charges court, en français' },
    question: {
      type: 'string',
      description: 'question à l’utilisateur, ou chaîne vide si la demande est faisable telle quelle',
    },
  },
  required: ['complexity', 'brief', 'question'],
};

export interface TriageResult {
  complexity: KanbanComplexity;
  brief: string;
  /** Point à trancher par l'utilisateur avant de commencer. */
  question: string | null;
}

export interface TriageInput {
  cwd: string;
  model?: string | undefined;
  projectName: string;
  title: string;
  description: string;
  /** L'utilisateur délègue ses décisions : seule une grosse tâche justifie encore une question. */
  decideAlone?: boolean;
  /** Champ libre complet : Lumy tranche tout, même les grosses tâches, comme si elle était l'utilisateur. */
  fullAutonomy?: boolean;
  /** Instructions libres données par l'utilisateur lors de l'activation ou dans les réglages. */
  instructions?: string | undefined;
  signal: AbortSignal;
}

export function parseTriage(raw: string): TriageResult {
  const json = extractJson(raw);
  if (!json.ok) throw new Error('réponse illisible du modèle');
  const errors = validateJson(SCHEMA, json.value);
  if (errors.length) throw new Error('réponse incomplète du modèle');
  const v = json.value as { complexity: KanbanComplexity; brief: string; question: string };
  return {
    complexity: v.complexity,
    brief: v.brief.trim().slice(0, BRIEF_MAX_CHARS),
    question: v.question.trim().slice(0, 1_000) || null,
  };
}

export function triagePrompt(input: Omit<TriageInput, 'signal' | 'cwd'>): string {
  const instructions = input.instructions?.trim().slice(0, 4_000);
  return [
    `Tu es Lumy, qui supervise le Kanban du projet « ${input.projectName} ». Voici une idée de l’utilisateur. Prépare-la ` +
      'pour l’agent de code qui la réalisera. Tu es en lecture seule ; ouvre seulement les quelques fichiers utiles.',
    '`brief` : objectif, fichiers concernés, critères d’acceptation vérifiables. Reste fidèle à la demande, n’ajoute ' +
      'aucune fonctionnalité. Quelques lignes suffisent.',
    '`complexity` : `small` = changement localisé et sans risque ; `medium` = plusieurs fichiers ou logique à concevoir ; ' +
      '`large` = architecture, migration, sécurité ou plusieurs modules.',
    input.fullAutonomy
      ? '`question` : renvoie toujours une chaîne vide. L’utilisateur te donne champ libre comme si tu agissais à sa ' +
        'place : tranche toi-même toutes les ambiguïtés, même pour une tâche `large`, choisis la meilleure approche et ' +
        'note tes décisions dans `brief`.'
      : input.decideAlone
        ? '`question` : seulement pour une tâche `large` dont deux lectures mèneraient à des résultats vraiment ' +
          'différents. Sinon, décide à la place de l’utilisateur : prends l’option la plus simple et réversible, et ' +
          'note ton choix dans `brief`.'
        : '`question` : seulement si deux lectures de la demande mèneraient à des résultats vraiment différents, ou s’il ' +
          'manque une information que le code ne donne pas. Pour un détail, choisis et note-le dans `brief`.',
    instructions
      ? `Consignes de l’utilisateur pour cette supervision (à respecter et relayer dans \`brief\` si pertinent) :\n${instructions}`
      : '',
    `Idée : ${input.title}${input.description.trim() ? `\n${input.description.trim().slice(0, 12_000)}` : ''}`,
  ]
    .filter(Boolean)
    .join('\n\n')
    .concat(schemaInstruction(SCHEMA));
}

/** Cadre une idée : ampleur, cahier des charges, et question éventuelle. */
export async function triageIdea(adapter: AgentAdapter, input: TriageInput): Promise<TriageResult> {
  return parseTriage(
    await askReadOnly(adapter, {
      cwd: input.cwd,
      model: input.model,
      prompt: triagePrompt(input),
      signal: input.signal,
      timeoutMs: TRIAGE_TIMEOUT_MS,
      aborted: 'cadrage interrompu',
      timedOut: 'délai de cadrage dépassé',
    }),
  );
}
