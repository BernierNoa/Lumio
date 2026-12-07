import type { AgentEvent } from '@lumio/protocol';
import type { AgentAdapter } from './adapter';
import { fastCommitModel } from './commit-message';

/** Taille max du transcript envoyé au modèle pour résumer une session (~6 000 tokens). */
export const SUMMARY_TRANSCRIPT_MAX_CHARS = 24_000;
/** Taille max du résumé conservé en contexte de reprise (~1 000 tokens). */
export const SUMMARY_MAX_CHARS = 4_000;

/**
 * Extrait un transcript compact depuis la dernière compaction (uniquement les échanges texte et les noms
 * d'outils clés, sans les sorties JSON verbeuses) pour alimenter un résumé rapide.
 */
export function buildTranscriptForSummary(
  events: readonly AgentEvent[],
  maxChars: number = SUMMARY_TRANSCRIPT_MAX_CHARS,
): string {
  // On ne repart que depuis la dernière compaction déjà effectuée.
  let start = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i]?.type === 'context.compacted') {
      start = i + 1;
      break;
    }
  }
  const lines: string[] = [];
  for (let i = start; i < events.length; i++) {
    const e = events[i]!;
    if (e.type === 'message.user' && e.text.trim()) {
      lines.push(`Utilisateur : ${e.text.trim().slice(0, 1500)}`);
    } else if (e.type === 'message.completed' && e.text.trim()) {
      lines.push(`Assistant : ${e.text.trim().slice(0, 2000)}`);
    } else if (e.type === 'tool.call') {
      const inp = e.input as Record<string, unknown> | undefined;
      const hint =
        typeof inp?.['file_path'] === 'string'
          ? inp['file_path']
          : typeof inp?.['path'] === 'string'
            ? inp['path']
            : typeof inp?.['command'] === 'string'
              ? inp['command'].split('\n')[0]?.slice(0, 80)
              : '';
      lines.push(`[Outil ${e.name}${hint ? ` : ${hint}` : ''}]`);
    }
  }
  const full = lines.join('\n');
  if (full.length <= maxChars) return full;
  // Conserve le tout début (objectif initial) et la fin la plus récente.
  const headLen = Math.min(2_500, Math.floor(maxChars * 0.15));
  const tailLen = maxChars - headLen - 40;
  return `${full.slice(0, headLen)}\n… [échanges intermédiaires omis] …\n${full.slice(-tailLen)}`;
}

/**
 * Résumé extractif déterministe (sans appel modèle, 0 token) utilisé en secours si le moteur échoue ou expire.
 */
export function fallbackExtractiveSummary(
  events: readonly AgentEvent[],
  maxChars: number = 2_000,
): string {
  const users: string[] = [];
  const assistants: string[] = [];
  const touchedFiles = new Set<string>();
  for (const e of events) {
    if (e.type === 'message.user' && e.text.trim()) users.push(e.text.trim());
    else if (e.type === 'message.completed' && e.text.trim()) assistants.push(e.text.trim());
    else if (
      e.type === 'tool.call' &&
      /^(Write|Edit|MultiEdit|write_file|edit_file)$/i.test(e.name)
    ) {
      const inp = e.input as Record<string, unknown> | undefined;
      const fp =
        typeof inp?.['file_path'] === 'string'
          ? inp['file_path']
          : typeof inp?.['path'] === 'string'
            ? inp['path']
            : '';
      if (fp) touchedFiles.add(fp);
    }
  }
  const parts: string[] = [];
  if (users[0]) parts.push(`Objectif initial : ${users[0].slice(0, 400)}`);
  if (users.length > 1) parts.push(`Dernière demande : ${users.at(-1)!.slice(0, 400)}`);
  if (assistants.length > 0) parts.push(`Dernière réponse : ${assistants.at(-1)!.slice(0, 700)}`);
  if (touchedFiles.size > 0) {
    parts.push(`Fichiers modifiés : ${[...touchedFiles].slice(0, 15).join(', ')}`);
  }
  return parts.join('\n').slice(0, maxChars).trim();
}

/** Formate un résumé pour l'injecter comme mémoire de reprise dans une session neuve. */
export function formatCompactedContext(summary: string): string {
  const clean = summary.trim().slice(0, SUMMARY_MAX_CHARS);
  return (
    'Contexte résumé de la conversation précédente (les anciens messages ne sont plus dans la fenêtre) :\n' +
    `<conversation_summary>\n${clean.replace(/<\/conversation_summary>/gi, '<\\/conversation_summary>')}\n</conversation_summary>\n` +
    'Poursuis naturellement la tâche sans redemander ce qui est déjà établi dans ce résumé.'
  );
}

/**
 * Génère un résumé concis et structuré d'une conversation via une session éphémère SANS outil,
 * modèle léger et effort faible. Bascule sur un résumé extractif local en cas d'échec/délai.
 */
export async function summarizeConversation(
  adapter: AgentAdapter | undefined,
  cwd: string,
  events: readonly AgentEvent[],
  previousSummary?: string | null,
  timeoutMs = 45_000,
): Promise<string> {
  const transcript = buildTranscriptForSummary(events);
  const baseInput = [
    previousSummary?.trim() ? `Résumé précédent :\n${previousSummary.trim().slice(0, 2000)}` : '',
    transcript ? `Échanges récents :\n${transcript}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  if (!baseInput.trim()) return '';
  if (!adapter) return fallbackExtractiveSummary(events);

  const model = fastCommitModel(adapter.engine);
  const prompt =
    'Résume cette conversation de façon concise et factuelle (250 mots maximum, en français) pour poursuivre dans une nouvelle fenêtre de contexte :\n' +
    '1. Objectif et contexte\n' +
    '2. Décisions prises et faits établis\n' +
    '3. Fichiers modifiés ou résultats obtenus\n' +
    '4. Prochaines étapes en attente\n' +
    'Réponds uniquement par le résumé structuré, sans introduction ni formule de politesse.\n\n' +
    baseInput;

  try {
    const generated = await new Promise<string>((resolve, reject) => {
      const chunks: string[] = [];
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void session.close().catch(() => undefined);
        fn();
      };
      const timer = setTimeout(
        () => finish(() => reject(new Error('Délai dépassé lors du résumé'))),
        timeoutMs,
      );
      const session = adapter.start(
        {
          cwd,
          permissionMode: 'plan',
          restrictTools: true,
          useClaudeSettings: false,
          effort: 'low',
          ...(model ? { model } : {}),
        },
        {
          emit(d) {
            if (d.type === 'message.completed') chunks.push(d.text);
            else if (d.type === 'error') finish(() => reject(new Error(d.message)));
            else if (d.type === 'turn.completed') {
              const out = chunks.join('\n').trim();
              finish(() => (out ? resolve(out) : reject(new Error('Résumé vide'))));
            }
          },
          setEngineSessionId() {},
          crash(e) {
            finish(() => reject(e instanceof Error ? e : new Error(String(e))));
          },
        },
      );
      session.send(prompt);
    });
    return generated.slice(0, SUMMARY_MAX_CHARS).trim() || fallbackExtractiveSummary(events);
  } catch {
    return fallbackExtractiveSummary(events);
  }
}
