import { ProtocolError, type Engine } from '@lumio/protocol';
import type { AgentAdapter } from './adapter';

/** Taille maximale du diff envoyé au modèle pour proposer un message de commit (~3 000 tokens). */
export const COMMIT_DIFF_MAX_CHARS = 12_000;

const NOISY_DIFF_PATTERNS: readonly RegExp[] = [
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|Cargo\.lock|composer\.lock|poetry\.lock|Gemfile\.lock|go\.sum)$/i,
  /\.(min\.js|min\.css|map|snap)$/i,
  /(^|\/)(graphify-out|dist|build|coverage)\//i,
];

export function isNoisyDiffPath(path: string): boolean {
  return NOISY_DIFF_PATTERNS.some((re) => re.test(path));
}

/**
 * Allège un diff indexé avant envoi au modèle : remplace les fichiers de verrouillage / générés par
 * une ligne de mention, puis borne la taille totale à `maxChars` caractères.
 */
export function compactStagedDiff(
  stagedDiff: string,
  maxChars: number = COMMIT_DIFF_MAX_CHARS,
): string {
  const sections = stagedDiff.split(/(?=^diff --git )/m).filter(Boolean);
  const filtered = sections.map((sec) => {
    const m = /^diff --git a\/(.+?) b\/(.+?)(?:\r?\n|$)/.exec(sec);
    const targetPath = m?.[2] ?? m?.[1];
    if (targetPath && isNoisyDiffPath(targetPath)) {
      return `diff --git a/${targetPath} b/${targetPath}\n[fichier généré ou verrouillage omis : ${targetPath}]\n`;
    }
    return sec;
  });
  const joined = filtered.join('');
  if (joined.length <= maxChars) return joined;
  const omitted = joined.length - maxChars;
  return `${joined.slice(0, maxChars)}\n… [diff tronqué : ${omitted} caractères omis]`;
}

/** Modèle rapide et économique utilisé pour les tâches auxiliaires (message de commit). */
export function fastCommitModel(engine: Engine): string | undefined {
  switch (engine) {
    case 'claude':
      return 'claude-haiku-5-5';
    case 'codex':
      return 'gpt-5.4-mini';
    case 'agy':
      return 'gemini-3.8-flash-low';
    default:
      return undefined;
  }
}

/** Retire les clôtures de code et guillemets que les modèles ajoutent parfois autour d'un message. */
export function cleanCommitMessage(raw: string): string {
  let t = raw.trim();
  const fence = /^```[a-z]*\n([\s\S]*?)\n```$/i.exec(t);
  if (fence?.[1]) t = fence[1].trim();
  t = t.replace(/^["'“«]\s*([\s\S]*?)\s*["'”»]$/, '$1').trim();
  return t.slice(0, 4000);
}

/**
 * Propose un message de commit à partir du diff indexé. Session éphémère SANS outil (aucun accès fichier,
 * aucune commande), mode `plan`, modèle rapide + effort faible, réglages Claude non chargés ; fermée dès la
 * réponse reçue. Jamais auto-commité.
 * La balise `[commitmsg]` en tête sert uniquement au moteur factice (routage de fixture).
 */
export async function suggestCommitMessage(
  adapter: AgentAdapter,
  cwd: string,
  stagedDiff: string,
  timeoutMs = 90_000,
): Promise<string> {
  const diff = compactStagedDiff(stagedDiff);
  const model = fastCommitModel(adapter.engine);
  const prompt = `[commitmsg] Rédige un message de commit pour le diff indexé ci-dessous : une ligne de sujet à l'impératif (72 caractères max, style Conventional Commits), puis éventuellement une ligne vide et un court corps. Réponds uniquement avec le message, sans commentaire ni guillemets.\n\n${diff}`;
  return new Promise<string>((resolve, reject) => {
    const parts: string[] = [];
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void session.close().catch(() => undefined);
      fn();
    };
    const timer = setTimeout(
      () =>
        done(() =>
          reject(
            new ProtocolError('adapter_error', 'Délai dépassé pour la proposition de message'),
          ),
        ),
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
          if (d.type === 'message.completed') parts.push(d.text);
          else if (d.type === 'error')
            done(() => reject(new ProtocolError('adapter_error', d.message)));
          else if (d.type === 'turn.completed') {
            const msg = cleanCommitMessage(parts.join('\n'));
            done(() =>
              msg
                ? resolve(msg)
                : reject(new ProtocolError('adapter_error', 'Aucun message proposé')),
            );
          }
        },
        setEngineSessionId() {},
        crash(e) {
          done(() =>
            reject(new ProtocolError('adapter_error', e instanceof Error ? e.message : String(e))),
          );
        },
      },
    );
    session.send(prompt);
  });
}

export interface PrSummary {
  title: string;
  body: string;
}

/**
 * Parse la sortie texte d'un modèle pour une PR (`TITLE: ...` puis corps Markdown),
 * avec repli propre sur la première ligne non vide.
 */
export function parsePrSummary(raw: string, fallbackTitle: string, fallbackBody: string): PrSummary {
  const cleaned = cleanCommitMessage(raw);
  if (!cleaned) return { title: fallbackTitle.slice(0, 120), body: fallbackBody };
  const lines = cleaned.split(/\r?\n/);
  let title = '';
  let bodyStart = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const m = /^(?:TITLE|TITRE)\s*:\s*(.+)$/i.exec(line);
    if (m?.[1]) {
      title = m[1].trim();
      bodyStart = i + 1;
    } else {
      title = line.replace(/^#+\s*/, '').trim();
      bodyStart = i + 1;
    }
    break;
  }
  const rest = lines
    .slice(bodyStart)
    .join('\n')
    .replace(/^(?:BODY|DESCRIPTION)\s*:\s*/i, '')
    .trim();
  return {
    title: (title || fallbackTitle).slice(0, 120),
    body: (rest || fallbackBody).slice(0, 12_000),
  };
}

/**
 * Génère un titre et une description de Pull Request à partir du diff de la branche
 * via le modèle rapide (`fastCommitModel`), en session éphémère sans outil.
 */
export async function suggestPrSummary(
  adapter: AgentAdapter,
  cwd: string,
  diffText: string,
  taskTitle: string,
  taskDescription: string,
  timeoutMs = 90_000,
): Promise<PrSummary> {
  const diff = compactStagedDiff(diffText);
  const model = fastCommitModel(adapter.engine);
  const fallbackBody = taskDescription.trim() || `Modifications réalisées pour : ${taskTitle}`;
  const prompt = `[commitmsg] Rédige un titre et une description de Pull Request (en français, concis et clair) à partir du diff ci-dessous et du contexte de la tâche.
Format EXACT attendu :
TITLE: <titre court à l'impératif, 72 caractères max>

<courte description Markdown : résumé des changements et points de vérification>

Tâche : ${taskTitle}
${taskDescription.trim() ? `Contexte : ${taskDescription.trim().slice(0, 1500)}\n` : ''}
Diff :
${diff}`;
  return new Promise<PrSummary>((resolve, reject) => {
    const parts: string[] = [];
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void session.close().catch(() => undefined);
      fn();
    };
    const timer = setTimeout(
      () =>
        done(() =>
          reject(new ProtocolError('adapter_error', 'Délai dépassé pour la génération de PR')),
        ),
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
          if (d.type === 'message.completed') parts.push(d.text);
          else if (d.type === 'error')
            done(() => reject(new ProtocolError('adapter_error', d.message)));
          else if (d.type === 'turn.completed') {
            const parsed = parsePrSummary(parts.join('\n'), taskTitle, fallbackBody);
            done(() => resolve(parsed));
          }
        },
        setEngineSessionId() {},
        crash(e) {
          done(() =>
            reject(new ProtocolError('adapter_error', e instanceof Error ? e.message : String(e))),
          );
        },
      },
    );
    session.send(prompt);
  });
}
