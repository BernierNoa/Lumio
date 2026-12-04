import { z } from 'zod';

/**
 * Pièces jointes riches (images collées/importées et documents PDF) déposées auprès du cœur via `media.upload`,
 * stockées hors SQLite (dossier `<dataDir>/media/`) et servies sur `GET /media/<id>`.
 */

export const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export const PDF_MEDIA_TYPE = 'application/pdf' as const;
export const MEDIA_TYPES = [...IMAGE_MEDIA_TYPES, PDF_MEDIA_TYPE] as const;

export const ImageMediaType = z.enum(IMAGE_MEDIA_TYPES);
export type ImageMediaType = z.infer<typeof ImageMediaType>;

export const MediaType = z.enum(MEDIA_TYPES);
export type MediaType = z.infer<typeof MediaType>;

export const MediaKind = z.enum(['image', 'pdf']);
export type MediaKind = z.infer<typeof MediaKind>;

/** Nombre maximal de pièces jointes riches (images + PDF) par message. */
export const MEDIA_MAX_PER_MESSAGE = 6;
/** Taille brute maximale d'une image (5 Mo). */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Taille brute maximale d'un PDF (15 Mo). */
export const PDF_MAX_BYTES = 15 * 1024 * 1024;
/** Taille maximale encodée en base64 (couvre un PDF de 15 Mo). */
export const MEDIA_BASE64_MAX_CHARS = Math.ceil((PDF_MAX_BYTES * 4) / 3) + 64;

/** Identifiant aléatoire non devinable (24 octets en hexadécimal, comme les artefacts). */
export const MediaId = z.string().regex(/^[0-9a-f]{48}$/, 'Identifiant média invalide');
export type MediaId = z.infer<typeof MediaId>;

/** Nom affiché uniquement (jamais utilisé comme chemin sur disque). */
export const MediaName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !/[\0\r\n]/.test(v), 'Nom de fichier invalide');

/** Référence légère persistée dans `message.user` (jamais de binaire en base SQLite). */
export const MediaRef = z.object({
  id: MediaId,
  kind: MediaKind,
  name: MediaName,
  mediaType: MediaType,
  size: z.number().int().positive(),
  /** Chemin HTTP servi par le cœur (`/media/<id>`). */
  url: z.string().regex(/^\/media\/[0-9a-f]{48}$/),
  /** Nombre de pages (PDF uniquement, si connu). */
  pages: z.number().int().positive().optional(),
  /** Estimation du poids en tokens (ex. texte extrait d'un PDF), pour affichage avant envoi. */
  estimatedTokens: z.number().int().nonnegative().optional(),
});
export type MediaRef = z.infer<typeof MediaRef>;

export const MEDIA_BASE64_SCHEMA = z.string().min(1).max(MEDIA_BASE64_MAX_CHARS);

export function isImageMediaType(t: string): t is ImageMediaType {
  return (IMAGE_MEDIA_TYPES as readonly string[]).includes(t);
}
