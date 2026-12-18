import { z } from 'zod';
import { Id } from './common';

/** Types d'artéfact : page HTML autonome, document Markdown ou image SVG. */
export const ArtifactKind = z.enum(['html', 'markdown', 'svg']);
export type ArtifactKind = z.infer<typeof ArtifactKind>;

export const ARTIFACT_TITLE_MAX = 160;
export const ARTIFACT_MAX_CHARS = 2_000_000;

/**
 * Fiche d'un artéfact (sans son contenu, qui peut être volumineux). `sharePath` est renseigné quand l'artéfact est
 * partagé par lien public (`/a/<jeton>`) ; l'interface le préfixe avec l'adresse de base du cœur.
 */
export const ArtifactInfo = z.object({
  id: Id,
  /** Conversation d'origine (null si la session a été supprimée). */
  sessionId: Id.nullable(),
  title: z.string(),
  kind: ArtifactKind,
  version: z.number().int().positive(),
  shared: z.boolean(),
  sharePath: z.string().nullable(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type ArtifactInfo = z.infer<typeof ArtifactInfo>;

export const ArtifactDetail = ArtifactInfo.extend({ content: z.string() });
export type ArtifactDetail = z.infer<typeof ArtifactDetail>;

export const ArtifactTitle = z.string().trim().min(1).max(ARTIFACT_TITLE_MAX);
export const ArtifactContent = z.string().min(1).max(ARTIFACT_MAX_CHARS);
