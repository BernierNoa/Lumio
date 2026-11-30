import { z } from 'zod';

/**
 * Projets du Chat (comme les « Projects » de claude.ai) : un espace qui regroupe des conversations et leur fournit
 * des instructions et une base de connaissances (documents texte). Rien à voir avec les projets de l'onglet Code
 * (dossiers locaux) : ici, aucun fichier de l'utilisateur n'est lu par le cœur, le contenu est envoyé par l'interface.
 */

/** Capacité de la base de connaissances (estimation : ~4 caractères par token). */
export const CHAT_PROJECT_CAPACITY_TOKENS = 160_000;
/** Taille maximale d'un document (caractères). */
export const CHAT_PROJECT_DOC_MAX_CHARS = 640_000;

/** Estimation grossière (≈ 4 caractères par token) : sert à la jauge de capacité, pas à la facturation. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export const ChatProjectName = z.string().trim().min(1).max(120);
export const ChatProjectDescription = z.string().max(2000);
export const ChatProjectInstructions = z.string().max(40_000);
/** Nom de document : affiché seulement (jamais utilisé comme chemin). */
export const ChatProjectDocName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !/[\0\r\n]/.test(v), 'Nom invalide');
export const ChatProjectDocContent = z
  .string()
  .min(1)
  .max(CHAT_PROJECT_DOC_MAX_CHARS)
  .refine((v) => !v.includes('\0'), 'Le document doit être du texte');

export const ChatProjectInfo = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  starred: z.boolean(),
  /** Projet archivé (masqué par défaut), sinon null. */
  archivedAt: z.number().int().nullable(),
  docCount: z.number().int().nonnegative(),
  /** Tokens estimés de la base de connaissances (instructions comprises). */
  knowledgeTokens: z.number().int().nonnegative(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type ChatProjectInfo = z.infer<typeof ChatProjectInfo>;

/** Document de la base de connaissances, sans son contenu (lu à la demande). */
export const ChatProjectDocInfo = z.object({
  id: z.string(),
  chatProjectId: z.string(),
  name: z.string(),
  chars: z.number().int().nonnegative(),
  lines: z.number().int().nonnegative(),
  tokens: z.number().int().nonnegative(),
  createdAt: z.number().int(),
});
export type ChatProjectDocInfo = z.infer<typeof ChatProjectDocInfo>;

export const ChatProjectPatch = z
  .object({
    name: ChatProjectName.optional(),
    description: ChatProjectDescription.optional(),
    instructions: ChatProjectInstructions.optional(),
    starred: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .strict();
export type ChatProjectPatch = z.infer<typeof ChatProjectPatch>;
