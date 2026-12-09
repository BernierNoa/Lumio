import { z } from 'zod';

/** Un fait court : le même plafond côté cœur (MEMORY_ITEM_MAX_CHARS). */
export const MemoryContent = z.string().trim().min(1).max(1000);
export const MemoryScope = z.enum(['global', 'project']);
export type MemoryScope = z.infer<typeof MemoryScope>;

export const MemoryItemInfo = z.object({
  id: z.string(),
  scope: MemoryScope,
  /** `code:<id>` ou `chat:<id>` pour la portée projet, sinon vide. */
  scopeId: z.string(),
  /** Nom lisible du projet (vide si le projet n'existe plus ou portée globale). */
  scopeLabel: z.string(),
  content: z.string(),
  pinned: z.boolean(),
  uses: z.number().int(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type MemoryItemInfo = z.infer<typeof MemoryItemInfo>;

/** Entrée d'import / d'export (format portable, sans identifiant ni compteur). */
export const MemoryImportItem = z
  .object({
    content: MemoryContent,
    scope: MemoryScope.default('global'),
    scopeId: z.string().max(200).default(''),
    pinned: z.boolean().default(false),
  })
  .refine((v) => v.scope === 'global' || v.scopeId.length > 0, {
    message: 'Un fait de projet nécessite scopeId',
  });
export type MemoryImportItem = z.input<typeof MemoryImportItem>;

export const MEMORY_IMPORT_MAX = 500;

/** Fichier d'export : `{ lumioMemory: 1, items: [...] }`. */
export const MemoryExportFile = z.object({
  lumioMemory: z.literal(1),
  items: z.array(MemoryImportItem).max(MEMORY_IMPORT_MAX),
});
export type MemoryExportFile = z.infer<typeof MemoryExportFile>;
