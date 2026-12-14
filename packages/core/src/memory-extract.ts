import {
  containsMemorySecret,
  type AgentEvent,
  type MemoryCategory,
  type MemoryConsolidationResult,
  type MemoryScope,
} from '@lumio/protocol';
import { z } from 'zod';
import type { AgentAdapter } from './adapter';
import { fastCommitModel } from './commit-message';
import {
  MEMORY_ITEM_MAX_CHARS,
  type MemoryItem,
  type MemoryService,
} from './memory';
import { fallbackExtractiveSummary } from './summarize';

const EXTRACT_TRANSCRIPT_MAX_CHARS = 14_000;
const DAY_MS = 86_400_000;

const ExtractedOpSchema = z.object({
  action: z.enum(['add', 'supersede']).default('add'),
  fact: z.string().trim().min(5).max(MEMORY_ITEM_MAX_CHARS),
  category: z
    .enum(['profile', 'preference', 'decision', 'project', 'goal', 'procedure', 'fact'])
    .default('fact'),
  scope: z.enum(['global', 'project']).default('global'),
  importance: z.number().int().min(1).max(5).default(3),
  entities: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
  replacesId: z.string().trim().min(1).nullable().optional(),
});

const ExtractionResponseSchema = z.object({
  ops: z.array(ExtractedOpSchema).max(3).default([]),
  sessionSummary: z.string().trim().max(1200).optional(),
  sessionKeywords: z.string().trim().max(300).optional(),
});

const ConsolidationActionSchema = z.object({
  merges: z
    .array(
      z.object({
        keepContent: z.string().trim().min(5).max(MEMORY_ITEM_MAX_CHARS),
        category: z
          .enum(['profile', 'preference', 'decision', 'project', 'goal', 'procedure', 'fact'])
          .optional(),
        replacesIds: z.array(z.string().min(1)).min(1).max(10),
      }),
    )
    .max(15)
    .default([]),
  supersede: z
    .array(
      z.object({
        obsoleteId: z.string().min(1),
        byId: z.string().min(1),
      }),
    )
    .max(15)
    .default([]),
  coreSummary: z.string().trim().max(700).optional(),
});

/** Extrait un objet JSON d'une réponse modèle (tolère les clôtures ```json ... ```). */
export function parseJsonFromModel(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = (fenced?.[1] ?? trimmed).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Exécute un prompt court sur une session éphémère SANS outil avec modèle rapide (`fastCommitModel`). */
async function runEphemeralPrompt(
  adapter: AgentAdapter,
  cwd: string,
  prompt: string,
  timeoutMs = 45_000,
): Promise<string> {
  const model = fastCommitModel(adapter.engine);
  return new Promise<string>((resolve, reject) => {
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
      () => finish(() => reject(new Error('Délai dépassé lors de l’analyse mémoire'))),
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
            finish(() => (out ? resolve(out) : reject(new Error('Réponse vide'))));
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
}

/** Construit un transcript compact des nouveaux échanges depuis `afterSeq`. */
function buildDeltaTranscript(
  events: readonly AgentEvent[],
  afterSeq: number,
): { text: string; userMessages: number; userChars: number; maxSeq: number } {
  const lines: string[] = [];
  let userMessages = 0;
  let userChars = 0;
  let maxSeq = afterSeq;
  for (const e of events) {
    if (e.seq > maxSeq) maxSeq = e.seq;
    if (e.seq <= afterSeq) continue;
    if (e.type === 'message.user' && e.text.trim()) {
      userMessages++;
      userChars += e.text.trim().length;
      lines.push(`Utilisateur : ${e.text.trim().slice(0, 1400)}`);
    } else if (e.type === 'message.completed' && e.text.trim()) {
      lines.push(`Assistant : ${e.text.trim().slice(0, 1400)}`);
    }
  }
  const full = lines.join('\n');
  const text =
    full.length <= EXTRACT_TRANSCRIPT_MAX_CHARS
      ? full
      : `${full.slice(0, 2000)}\n…\n${full.slice(-(EXTRACT_TRANSCRIPT_MAX_CHARS - 2010))}`;
  return { text, userMessages, userChars, maxSeq };
}

export interface MemoryUpdateNotice {
  action: 'added' | 'superseded';
  item: MemoryItem;
  previousContent?: string;
}

export interface ExtractSessionResult {
  extracted: number;
  lastSeq: number;
  summarySaved: boolean;
  notices: MemoryUpdateNotice[];
}

/**
 * Extraction automatique transparente (façon ChatGPT) :
 * - Extrait uniquement les faits durables et utiles (préférences, profil, décisions, projets, objectifs).
 * - Ignore le bruit, les détails ponctuels de debug et les secrets.
 * - Remplace proprement (`supersede`) un fait existant qui a évolué.
 * - Met aussi à jour le résumé épisodique de la session (`session_summaries`).
 */
export async function extractMemoriesFromSession(opts: {
  adapter?: AgentAdapter;
  cwd: string;
  sessionId: string;
  scopeId: string;
  events: readonly AgentEvent[];
  afterSeq: number;
  memory: MemoryService;
  force?: boolean;
  onMemoryUpdated?: (notice: MemoryUpdateNotice) => void;
}): Promise<ExtractSessionResult> {
  const delta = buildDeltaTranscript(opts.events, opts.afterSeq);
  if (!delta.text.trim()) {
    return { extracted: 0, lastSeq: delta.maxSeq, summarySaved: false, notices: [] };
  }
  if (!opts.force && delta.userMessages < 2 && delta.userChars < 140) {
    return { extracted: 0, lastSeq: opts.afterSeq, summarySaved: false, notices: [] };
  }

  // Sans adaptateur (ou en secours), sauvegarder au moins un résumé extractif épisodique (0 token).
  if (!opts.adapter) {
    const fallback = fallbackExtractiveSummary(opts.events, 800);
    if (fallback) {
      opts.memory.saveSessionSummary(opts.sessionId, fallback, '', delta.maxSeq);
      return { extracted: 0, lastSeq: delta.maxSeq, summarySaved: true, notices: [] };
    }
    return { extracted: 0, lastSeq: delta.maxSeq, summarySaved: false, notices: [] };
  }

  // Faits existants pertinents sur TOUT le transcript (début + milieu + fin) + profil/préférences
  // pour éviter de ré-enregistrer ce qui existe déjà (ex. matériel, dépôts, études…).
  const slices: string[] = [];
  const len = delta.text.length;
  slices.push(delta.text.slice(0, 500));
  if (len > 1000) slices.push(delta.text.slice(Math.floor(len / 2) - 250, Math.floor(len / 2) + 250));
  if (len > 600) slices.push(delta.text.slice(-500));

  const existingById = new Map<string, MemoryItem>();
  for (const s of slices) {
    const hits = await opts.memory.searchHybrid(s, opts.scopeId, 10, { bumpUsage: false });
    for (const h of hits) existingById.set(h.item.id, h.item);
  }
  for (const item of opts.memory.list(opts.scopeId)) {
    if (existingById.size >= 28) break;
    if (item.pinned || item.category === 'profile' || item.category === 'preference') {
      existingById.set(item.id, item);
    }
  }
  const existingList = [...existingById.values()].slice(0, 28);
  const existingBlock = existingList.length
    ? existingList.map((i) => `- [${i.id}] (${i.category}) ${i.content}`).join('\n')
    : '(aucun fait existant proche)';

  const hasProject = Boolean(opts.scopeId);
  const prompt =
    'Tu es le module de mémoire durable de Lumio. Analyse l’extrait de conversation ci-dessous et réponds UNIQUEMENT en JSON valide (sans texte autour).\n' +
    'Règles STRICTES de sobriété et de qualité :\n' +
    '1. Sois TRÈS SÉLECTIF : extrais 0 à 2 faits maximum (3 grand max si la conversation contient vraiment 3 sujets distincts). Sur une discussion ordinaire ou technique ponctuelle, renvoie `"ops": []`.\n' +
    '2. SYNTHÉTISE : regroupe TOUS les critères/contraintes d’un même sujet en UN seul fait concis (≤ 260 car.). Ne crée JAMAIS plusieurs faits séparés pour un même objectif ou brainstorm.\n' +
    '3. ZÉRO DOUBLON : si une information (matériel, études, compétences, projet…) figure déjà — même partiellement ou en anglais — dans « Faits déjà en mémoire », ne l’ajoute PAS. Utilise `"action": "supersede"` avec `"replacesId"` uniquement si une info existante a réellement changé.\n' +
    '4. CATÉGORISATION STRICTE :\n' +
    '   - `preference` : UNIQUEMENT comment l’utilisateur veut que l’IA réponde/travaille (langue, ton, style, conventions de code). Jamais des critères de projet !\n' +
    '   - `profile` : identité durable (études, poste, matériel principal).\n' +
    '   - `goal` : objectifs, projets envisagés, critères de monétisation/candidature.\n' +
    '   - `project` : projet précis en cours de développement ou suivi.\n' +
    '   - `decision` / `procedure` / `fact` : décisions durables, routines, faits stables.\n' +
    '5. Jamais de secrets (clés API, mots de passe, jetons) ni de détails de debug temporaires.\n' +
    `6. Utilise "scope": "${hasProject ? 'project" pour les conventions propres au projet courant, sinon "global"' : 'global"'} ; rédige en français concis.\n` +
    '7. Ajoute `"sessionSummary"` (2-3 phrases) et `"sessionKeywords"` (5-8 mots-clés séparés par virgules).\n\n' +
    'Format JSON attendu :\n' +
    '{"ops":[{"action":"add","fact":"...","category":"goal","scope":"global","importance":3,"entities":["..."],"expiresInDays":null,"replacesId":null}],"sessionSummary":"...","sessionKeywords":"..."}\n\n' +
    `Faits déjà en mémoire :\n${existingBlock}\n\n` +
    `Échanges à analyser :\n${delta.text}`;

  let parsed: z.infer<typeof ExtractionResponseSchema> | null = null;
  try {
    const raw = await runEphemeralPrompt(opts.adapter, opts.cwd, prompt, 45_000);
    const json = parseJsonFromModel(raw);
    const res = ExtractionResponseSchema.safeParse(json);
    if (res.success) parsed = res.data;
  } catch {
    parsed = null;
  }

  let summarySaved = false;
  if (!parsed) {
    const fallback = fallbackExtractiveSummary(opts.events, 800);
    if (fallback) {
      opts.memory.saveSessionSummary(opts.sessionId, fallback, '', delta.maxSeq);
      summarySaved = true;
    }
    return { extracted: 0, lastSeq: delta.maxSeq, summarySaved, notices: [] };
  }

  if (parsed.sessionSummary) {
    opts.memory.saveSessionSummary(
      opts.sessionId,
      parsed.sessionSummary,
      parsed.sessionKeywords ?? '',
      delta.maxSeq,
    );
    summarySaved = true;
  }

  const notices: MemoryUpdateNotice[] = [];
  for (const op of parsed.ops) {
    if (containsMemorySecret(op.fact)) continue;
    const scope: MemoryScope = op.scope === 'project' && hasProject ? 'project' : 'global';
    const scopeId = scope === 'project' ? opts.scopeId : '';

    // Éviter les doublons lexicaux ou sémantiques évidents si ce n'est pas un supersede explicite
    if (op.action !== 'supersede') {
      const near = await opts.memory.findSimilarAsync(op.fact, scopeId, {
        threshold: 0.68,
        limit: 1,
      });
      if (near.length > 0) continue;
    }

    const previous =
      op.action === 'supersede' && op.replacesId ? opts.memory.get(op.replacesId) : undefined;
    const expiresAt =
      op.expiresInDays && op.expiresInDays > 0 ? Date.now() + op.expiresInDays * DAY_MS : null;

    try {
      const item = opts.memory.remember(op.fact, {
        scope,
        scopeId,
        category: op.category as MemoryCategory,
        entities: op.entities,
        importance: op.importance,
        confidence: 0.85,
        sourceType: 'auto_extract',
        sessionId: opts.sessionId,
        expiresAt,
        ...(previous ? { replacesId: previous.id } : {}),
      });
      const notice: MemoryUpdateNotice = {
        action: previous ? 'superseded' : 'added',
        item,
        ...(previous ? { previousContent: previous.content } : {}),
      };
      notices.push(notice);
      opts.onMemoryUpdated?.(notice);
    } catch {
      /* ignore individual invalid op */
    }
  }

  return {
    extracted: notices.length,
    lastSeq: delta.maxSeq,
    summarySaved,
    notices,
  };
}

/**
 * Passe de consolidation (« Dreaming / Maintenance ») :
 * 1. Nettoyage déterministe : archive les artefacts YAML et les faits expirés.
 * 2. Si un adaptateur modèle est disponible : fusionne les quasi-doublons, résout les contradictions
 *    et régénère le profil synthétique Core (`memory_meta.core_summary`).
 */
export async function consolidateMemories(opts: {
  adapter?: AgentAdapter;
  cwd: string;
  memory: MemoryService;
}): Promise<MemoryConsolidationResult> {
  const before = opts.memory.health();
  const yamlCleaned = before.yamlArtifacts.length
    ? opts.memory.bulkRemove(before.yamlArtifacts)
    : 0;
  const expiredArchived = before.expired.length ? opts.memory.bulkRemove(before.expired) : 0;
  opts.memory.backfillLegacyMetadata();

  let merged = 0;
  let superseded = 0;
  let coreUpdated = false;
  const active = opts.memory.listAll();

  if (!active.length) {
    return {
      merged: 0,
      superseded: 0,
      archived: expiredArchived,
      yamlCleaned,
      coreUpdated: false,
      summary: yamlCleaned || expiredArchived
        ? `Nettoyage effectué : ${yamlCleaned} artefact(s) YAML et ${expiredArchived} fait(s) expiré(s) archivés.`
        : 'Aucun fait actif à consolider.',
    };
  }

  if (opts.adapter) {
    const healthAfterClean = opts.memory.health();
    const listText = active
      .slice(0, 90)
      .map((i) => `- [${i.id}] (${i.category}${i.pinned ? ', épinglé' : ''}) ${i.content}`)
      .join('\n');
    const dupHints = healthAfterClean.duplicates.length
      ? `\nPaires potentiellement redondantes :\n${healthAfterClean.duplicates
          .slice(0, 15)
          .map((d) => `- ${d.a} <-> ${d.b} (sim=${d.similarity})`)
          .join('\n')}`
      : '';

    const prompt =
      'Tu es le moteur de consolidation de la mémoire de Lumio. Réponds UNIQUEMENT en JSON valide.\n' +
      'Tâches :\n' +
      '1. `merges` : regroupe les faits redondants/quasiment identiques en UNE phrase complète, claire et en français (`keepContent` ≤ 400 car.), en listant tous les `replacesIds`.\n' +
      '2. `supersede` : si un fait ancien est clairement contredit ou rendu obsolète par un fait plus précis/récent, liste `{obsoleteId, byId}`.\n' +
      '3. `coreSummary` : rédige un profil synthétique ultra-concis (≤ 500 caractères, en français) qui résume qui est l’utilisateur, ses préférences clés et ses objectifs actuels (sera injecté en tête de chaque session).\n' +
      'Ne supprime jamais d’information unique ; ne fusionne que de vrais doublons ou reformulations.\n\n' +
      'Format JSON :\n' +
      '{"merges":[{"keepContent":"...","category":"goal","replacesIds":["id1","id2"]}],"supersede":[{"obsoleteId":"id1","byId":"id2"}],"coreSummary":"..."}\n\n' +
      `Mémoire actuelle :\n${listText}${dupHints}`;

    try {
      const raw = await runEphemeralPrompt(opts.adapter, opts.cwd, prompt, 60_000);
      const parsed = ConsolidationActionSchema.safeParse(parseJsonFromModel(raw));
      if (parsed.success) {
        for (const m of parsed.data.merges) {
          if (containsMemorySecret(m.keepContent)) continue;
          const existingItems = m.replacesIds
            .map((id) => opts.memory.get(id))
            .filter((x): x is MemoryItem => Boolean(x && x.status === 'active'));
          if (existingItems.length < 2) continue;
          const first = existingItems[0]!;
          const pinned = existingItems.some((x) => x.pinned);
          const importance = Math.max(...existingItems.map((x) => x.importance));
          const mergedTags = [...new Set(existingItems.flatMap((x) => x.tags))];
          const mergedEntities = [...new Set(existingItems.flatMap((x) => x.entities))];
          const created = opts.memory.remember(m.keepContent, {
            scope: first.scope,
            scopeId: first.scopeId,
            category: m.category ?? first.category,
            tags: mergedTags,
            entities: mergedEntities,
            importance,
            pinned,
            sourceType: 'consolidation',
            replacesId: first.id,
          });
          for (const old of existingItems.slice(1)) {
            if (old.id !== created.id) {
              opts.memory.forget(old.id);
              opts.memory.addLink(created.id, old.id, 'supersedes', 1.0);
            }
          }
          merged++;
        }

        for (const s of parsed.data.supersede) {
          const obs = opts.memory.get(s.obsoleteId);
          const newer = opts.memory.get(s.byId);
          if (!obs || !newer || obs.id === newer.id || obs.status !== 'active') continue;
          opts.memory.forget(obs.id);
          opts.memory.addLink(newer.id, obs.id, 'supersedes', 1.0);
          superseded++;
        }

        if (parsed.data.coreSummary && parsed.data.coreSummary.length >= 20) {
          opts.memory.setMeta('core_summary', parsed.data.coreSummary);
          coreUpdated = true;
        }
      }
    } catch {
      /* en cas d'échec modèle, le nettoyage déterministe a déjà été appliqué */
    }
  }

  // Repli déterministe pour le résumé Core si aucun modèle n'a tourné
  if (!coreUpdated) {
    const coreFacts = opts.memory
      .listAll()
      .filter((i) => i.scope === 'global' && (i.pinned || i.category === 'profile' || i.category === 'preference'))
      .slice(0, 6);
    if (coreFacts.length) {
      const synth = coreFacts
        .map((f) => f.content)
        .join(' ; ')
        .slice(0, 500);
      opts.memory.setMeta('core_summary', synth);
      coreUpdated = true;
    }
  }

  const parts: string[] = [];
  if (yamlCleaned) parts.push(`${yamlCleaned} artefact(s) YAML nettoyé(s)`);
  if (expiredArchived) parts.push(`${expiredArchived} expiré(s) archivé(s)`);
  if (merged) parts.push(`${merged} doublon(s) fusionné(s)`);
  if (superseded) parts.push(`${superseded} fait(s) obsolète(s) remplacé(s)`);
  if (coreUpdated) parts.push('profil Core mis à jour');
  const summary = parts.length ? `Consolidation terminée : ${parts.join(', ')}.` : 'La mémoire est déjà propre.';

  return {
    merged,
    superseded,
    archived: expiredArchived,
    yamlCleaned,
    coreUpdated,
    summary,
  };
}
