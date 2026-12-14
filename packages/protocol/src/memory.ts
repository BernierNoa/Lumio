import { z } from 'zod';

/** Plafond d'un fait en mémoire (caractères) — assez long pour rester complet sans tronquer. */
export const MEMORY_CONTENT_MAX_CHARS = 600;

export const MemoryContent = z.string().trim().min(1).max(1000);
export const MemoryScope = z.enum(['global', 'project', 'agent']);
export type MemoryScope = z.infer<typeof MemoryScope>;

export const MemoryCategory = z.enum([
  'profile',
  'preference',
  'decision',
  'project',
  'goal',
  'procedure',
  'fact',
]);
export type MemoryCategory = z.infer<typeof MemoryCategory>;

export const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  profile: 'Profil',
  preference: 'Préférence',
  decision: 'Décision',
  project: 'Projet',
  goal: 'Objectif',
  procedure: 'Procédure',
  fact: 'Fait',
};

export const MemoryStatus = z.enum(['active', 'superseded', 'archived']);
export type MemoryStatus = z.infer<typeof MemoryStatus>;

export const MemorySourceType = z.enum([
  'manual',
  'import',
  'mcp',
  'auto_extract',
  'consolidation',
]);
export type MemorySourceType = z.infer<typeof MemorySourceType>;

const TagList = z
  .array(z.string().trim().min(1).max(60))
  .max(20)
  .default([]);

export const MemoryItemInfo = z.object({
  id: z.string(),
  scope: MemoryScope,
  /** `code:<id>`, `chat:<id>`, `agent:<id>` ou vide pour `global`. */
  scopeId: z.string(),
  /** Nom lisible du projet / de l'agent (vide si portée globale ou cible supprimée). */
  scopeLabel: z.string(),
  content: z.string(),
  category: MemoryCategory.default('fact'),
  tags: TagList,
  entities: TagList,
  importance: z.number().int().min(1).max(5).default(3),
  confidence: z.number().min(0).max(1).default(1),
  status: MemoryStatus.default('active'),
  supersededBy: z.string().nullable().default(null),
  sourceType: MemorySourceType.default('manual'),
  sourceSession: z.string().nullable().default(null),
  pinned: z.boolean(),
  uses: z.number().int(),
  lastAccessedAt: z.number().nullable().default(null),
  expiresAt: z.number().nullable().default(null),
  archivedAt: z.number().nullable().default(null),
  hasEmbedding: z.boolean().default(false),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type MemoryItemInfo = z.infer<typeof MemoryItemInfo>;

export const MemoryPatch = z
  .object({
    content: MemoryContent.optional(),
    scope: MemoryScope.optional(),
    scopeId: z.string().max(200).optional(),
    category: MemoryCategory.optional(),
    tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    entities: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    importance: z.number().int().min(1).max(5).optional(),
    pinned: z.boolean().optional(),
    expiresAt: z.number().int().positive().nullable().optional(),
  })
  .strict();
export type MemoryPatch = z.infer<typeof MemoryPatch>;

/** Entrée d'import / d'export (format portable v1 et v2, sans identifiant ni compteur). */
export const MemoryImportItem = z
  .object({
    content: MemoryContent,
    scope: MemoryScope.default('global'),
    scopeId: z.string().max(200).default(''),
    category: MemoryCategory.default('fact'),
    tags: TagList,
    entities: TagList,
    importance: z.number().int().min(1).max(5).default(3),
    pinned: z.boolean().default(false),
  })
  .refine((v) => v.scope === 'global' || v.scopeId.length > 0, {
    message: 'Un fait de projet ou d’agent nécessite scopeId',
  });
export type MemoryImportItem = z.input<typeof MemoryImportItem>;

export const MEMORY_IMPORT_MAX = 500;

/** Fichier d'export : `{ lumioMemory: 1 | 2, items: [...] }`. */
export const MemoryExportFile = z.object({
  lumioMemory: z.union([z.literal(1), z.literal(2)]),
  items: z.array(MemoryImportItem).max(MEMORY_IMPORT_MAX),
});
export type MemoryExportFile = z.infer<typeof MemoryExportFile>;

/** Diagnostic de santé de la base mémoire. */
export const MemoryHealthReport = z.object({
  total: z.number().int(),
  active: z.number().int(),
  archived: z.number().int(),
  superseded: z.number().int(),
  embedded: z.number().int(),
  yamlArtifacts: z.array(z.string()),
  truncated: z.array(z.string()),
  expired: z.array(z.string()),
  duplicates: z.array(
    z.object({
      a: z.string(),
      b: z.string(),
      similarity: z.number(),
    }),
  ),
  estimatedTokens: z.number().int(),
  coreSummary: z.string().nullable(),
});
export type MemoryHealthReport = z.infer<typeof MemoryHealthReport>;

/** Aperçu du bloc mémoire réellement injecté au démarrage d'une session. */
export const MemoryPreviewResult = z.object({
  block: z.string(),
  chars: z.number().int(),
  tokens: z.number().int(),
  coreItems: z.array(MemoryItemInfo),
  projectItems: z.array(MemoryItemInfo),
  dynamicItems: z.array(
    z.object({
      item: MemoryItemInfo,
      score: z.number(),
    }),
  ),
  topics: z.array(
    z.object({
      name: z.string(),
      count: z.number().int(),
    }),
  ),
});
export type MemoryPreviewResult = z.infer<typeof MemoryPreviewResult>;

/** État du moteur d'embeddings local (ONNX multilingue, < 500 Mo RAM). */
export const MemoryEmbeddingStatus = z.object({
  enabled: z.boolean(),
  state: z.enum(['disabled', 'not_downloaded', 'downloading', 'ready', 'error']),
  modelId: z.string(),
  dims: z.number().int(),
  embeddedCount: z.number().int(),
  totalCount: z.number().int(),
  progressPct: z.number().min(0).max(100).optional(),
  ramEstimateMb: z.number().int().optional(),
  error: z.string().optional(),
});
export type MemoryEmbeddingStatus = z.infer<typeof MemoryEmbeddingStatus>;

/** Résultat d'une passe de consolidation (« dreaming » / maintenance). */
export const MemoryConsolidationResult = z.object({
  merged: z.number().int(),
  superseded: z.number().int(),
  archived: z.number().int(),
  yamlCleaned: z.number().int(),
  coreUpdated: z.boolean(),
  summary: z.string(),
});
export type MemoryConsolidationResult = z.infer<typeof MemoryConsolidationResult>;

/** Graphe léger d'entités et de liens entre souvenirs. */
export const MemoryEntityGraph = z.object({
  entities: z.array(
    z.object({
      name: z.string(),
      count: z.number().int(),
    }),
  ),
  links: z.array(
    z.object({
      sourceId: z.string(),
      targetId: z.string(),
      relation: z.enum(['relates_to', 'supersedes', 'contradicts']),
      weight: z.number(),
    }),
  ),
});
export type MemoryEntityGraph = z.infer<typeof MemoryEntityGraph>;

// ───────────────────────── Garde-fous & Parseur Markdown / Obsidian ─────────────────────────

const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:sk|pk)_(?:live|test|proj|ant)_[A-Za-z0-9_-]{16,}\b/,
  /\bsk-ant-[A-Za-z0-9_-]{20,}\b/,
  /\bsk-[A-Za-z0-9]{20,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z\-_]{30,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/,
  /\b(?:password|mot de passe|passwd|secret_key|api_key|access_token)\s*[:=]\s*['"]?[^\s'"]{8,}/i,
];

/** Vrai si le texte ressemble à un secret (clé API, jeton, mot de passe, clé privée). */
export function containsMemorySecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

/** Vrai si une ligne ressemble à un artefact de frontmatter YAML importé par erreur. */
export function isYamlArtifactLine(text: string): boolean {
  const t = text.trim();
  if (!t || /^-{3,}$/.test(t) || /^\.{3,}$/.test(t)) return true;
  if (/^(?:name|description|title|type|tags|aliases|created|updated|date|id|status)\s*:\s*/i.test(t))
    return true;
  return false;
}

/** Extrait les `[[wikilinks]]` d'un texte et renvoie le texte nettoyé + les entités trouvées. */
export function cleanWikilinks(raw: string): { text: string; entities: string[] } {
  const entities: string[] = [];
  const seen = new Set<string>();
  const text = raw.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => {
    const cleanTarget = target.trim();
    const display = (alias ?? target).trim();
    if (cleanTarget && !seen.has(cleanTarget.toLowerCase())) {
      seen.add(cleanTarget.toLowerCase());
      entities.push(cleanTarget.slice(0, 60));
    }
    return display;
  });
  return { text, entities };
}

/** Déduit une catégorie probable depuis un nom de fichier/section/tag (import Markdown/Obsidian). */
export function inferCategoryFromHint(hint: string): MemoryCategory {
  const h = hint.toLowerCase();
  if (/(pref|style|tone|format|comment .* aide|langue|règle)/.test(h)) return 'preference';
  if (/(profil|profile|who |bio|identit|background|alternance)/.test(h)) return 'profile';
  if (/(goal|objectif|candidature|école|ecole|vis[ée]|plan)/.test(h)) return 'goal';
  if (/(projet|project|software|repo|sae|app|tool)/.test(h)) return 'project';
  if (/(décision|decision|choisi|écarté|arbitrage)/.test(h)) return 'decision';
  if (/(procédure|procedure|workflow|routine|méthode|habitude)/.test(h)) return 'procedure';
  return 'fact';
}

/** Découpe un texte trop long proprement aux frontières de phrases (sans couper au milieu d'un mot). */
export function splitLongMemoryText(text: string, maxChars = MEMORY_CONTENT_MAX_CHARS): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const sentences = clean.split(/(?<=[.!?;])\s+/);
  const chunks: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if (!cur) {
      if (s.length <= maxChars) {
        cur = s;
      } else {
        // Repli : découpe sur le dernier espace avant maxChars
        let rest = s;
        while (rest.length > maxChars) {
          const cut = rest.lastIndexOf(' ', maxChars);
          const idx = cut > maxChars * 0.4 ? cut : maxChars;
          chunks.push(rest.slice(0, idx).trim());
          rest = rest.slice(idx).trim();
        }
        cur = rest;
      }
    } else if (cur.length + 1 + s.length <= maxChars) {
      cur = `${cur} ${s}`;
    } else {
      chunks.push(cur);
      cur = s.slice(0, maxChars);
    }
  }
  if (cur) chunks.push(cur);
  return chunks.filter(Boolean);
}

/**
 * Parse un contenu d'import mémoire :
 * - JSON Lumio v1/v2 (`{ lumioMemory: 1|2, items }`)
 * - Tableau JSON de chaînes ou d'objets
 * - Markdown / Obsidian / Claude memory (frontmatter YAML extrait en tags/catégorie,
 *   titres `#` utilisés comme contexte, `[[wikilinks]]` extraits en entités, puces nettoyées,
 *   paragraphes longs découpés proprement sans troncature en plein mot).
 */
export function parseMemoryText(raw: string, fileNameHint = ''): MemoryImportItem[] {
  const text = raw.trim();
  if (!text) throw new Error('Fichier vide');

  let items: MemoryImportItem[];
  if (text.startsWith('{') || text.startsWith('[')) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('JSON invalide');
    }
    if (Array.isArray(json)) {
      items = json.map((v) => (typeof v === 'string' ? { content: v } : (v as MemoryImportItem)));
    } else {
      const parsed = MemoryExportFile.safeParse(json);
      if (!parsed.success) throw new Error('Format non reconnu (attendu : export Lumio)');
      items = parsed.data.items;
    }
  } else {
    items = parseMarkdownMemory(text, fileNameHint);
  }

  const valid: MemoryImportItem[] = [];
  for (const item of items) {
    const parsed = MemoryImportItem.safeParse(item);
    if (!parsed.success) continue;
    const chunks = splitLongMemoryText(parsed.data.content);
    for (const chunk of chunks) {
      valid.push({ ...parsed.data, content: chunk });
    }
  }
  if (!valid.length) throw new Error('Aucun fait exploitable dans ce fichier');
  if (valid.length > MEMORY_IMPORT_MAX) {
    throw new Error(`Trop de faits (${valid.length}) : maximum ${MEMORY_IMPORT_MAX} par import`);
  }
  return valid;
}

function parseMarkdownMemory(raw: string, fileNameHint: string): MemoryImportItem[] {
  const lines = raw.split(/\r?\n/);
  const baseTags: string[] = [];
  let categoryHint = fileNameHint.replace(/\.[^.]+$/, '');
  let i = 0;

  // 1. Frontmatter YAML en tête (`--- ... ---`) : converti en tags/catégorie, jamais importé en fait.
  if (lines[0]?.trim() === '---') {
    let end = -1;
    for (let j = 1; j < Math.min(lines.length, 40); j++) {
      if (lines[j]?.trim() === '---') {
        end = j;
        break;
      }
    }
    if (end > 0) {
      for (let j = 1; j < end; j++) {
        const line = lines[j] ?? '';
        const nameMatch = /^name\s*:\s*["']?([^"'\n]+)["']?/i.exec(line.trim());
        if (nameMatch?.[1]) {
          const slug = nameMatch[1].trim().slice(0, 60);
          if (slug) {
            baseTags.push(slug);
            categoryHint = `${categoryHint} ${slug}`;
          }
        }
        const descMatch = /^description\s*:\s*["']?([^"'\n]+)["']?/i.exec(line.trim());
        if (descMatch?.[1]) categoryHint = `${categoryHint} ${descMatch[1]}`;
        const tagsMatch = /^tags\s*:\s*\[([^\]]+)\]/i.exec(line.trim());
        if (tagsMatch?.[1]) {
          for (const t of tagsMatch[1].split(',')) {
            const clean = t.trim().replace(/^["']|["']$/g, '').slice(0, 60);
            if (clean) baseTags.push(clean);
          }
        }
      }
      i = end + 1;
    }
  }

  let currentHeading = '';
  let inCodeBlock = false;
  const out: MemoryImportItem[] = [];

  for (; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock || !trimmed) continue;
    if (/^-{3,}$/.test(trimmed) || /^\*{3,}$/.test(trimmed) || /^_{3,}$/.test(trimmed)) continue;

    // Frontmatter YAML secondaire (cas de fichiers concaténés)
    if (isYamlArtifactLine(trimmed)) {
      const nameMatch = /^name\s*:\s*["']?([^"'\n]+)["']?/i.exec(trimmed);
      if (nameMatch?.[1]) {
        currentHeading = nameMatch[1].trim().slice(0, 60);
      }
      continue;
    }

    // Titre Markdown → contexte de section (pas un fait brut)
    const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (headingMatch?.[1]) {
      currentHeading = headingMatch[1].replace(/[*_`]/g, '').trim().slice(0, 60);
      continue;
    }

    // Puces & lignes de texte
    const cleanedLine = trimmed
      .replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')
      .replace(/^\[[ xX]\]\s+/, '')
      .trim();
    if (!cleanedLine || isYamlArtifactLine(cleanedLine)) continue;

    const { text: withoutLinks, entities } = cleanWikilinks(cleanedLine);
    const content = withoutLinks.replace(/\s+/g, ' ').trim();
    if (content.length < 1) continue;

    const tags = [...new Set([...baseTags, ...(currentHeading ? [currentHeading] : [])])].slice(
      0,
      10,
    );
    const category = inferCategoryFromHint(`${categoryHint} ${currentHeading} ${content.slice(0, 40)}`);
    out.push({
      content,
      scope: 'global',
      scopeId: '',
      category,
      tags,
      entities,
      importance: category === 'preference' || category === 'profile' ? 4 : 3,
      pinned: false,
    });
  }

  return out;
}
