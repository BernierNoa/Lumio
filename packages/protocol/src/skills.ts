import { z } from 'zod';

/**
 * Skills (Phase 11). Les skills « Lumio » sont créés dans l'app et rangés par le cœur (`<données>/skills`) ; ils sont
 * fournis à Claude Code sous forme d'un plugin local `lumio` (`lumio:<nom>`). Les autres skills (intégrés à Claude
 * Code, ceux de l'utilisateur ou de plugins) sont découverts au démarrage des sessions et peuvent être cochés.
 */

/** Nom de skill : minuscules, chiffres, tirets (nom de dossier et `name` du SKILL.md). */
export const SkillName = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'minuscules, chiffres et tirets (64 caractères max.)');

export const SkillSource = z.enum(['lumio', 'claude']);
export type SkillSource = z.infer<typeof SkillSource>;

export const SkillInfo = z.object({
  /** Identifiant tel que vu par Claude Code : `lumio:<nom>` pour un skill Lumio, sinon son nom. */
  id: z.string().min(1).max(200),
  name: z.string(),
  description: z.string(),
  source: SkillSource,
  enabled: z.boolean(),
});
export type SkillInfo = z.infer<typeof SkillInfo>;

/** Contenu d'un skill Lumio (SKILL.md : frontmatter `name` / `description` + instructions). */
export const SkillDraft = z
  .object({
    name: SkillName,
    description: z.string().trim().min(1).max(1024),
    instructions: z.string().max(100_000),
  })
  .strict();
export type SkillDraft = z.infer<typeof SkillDraft>;

/** Skill trouvé dans `~/.claude/skills` (import). */
export const SkillImportItem = z.object({
  name: z.string(),
  description: z.string(),
  /** Déjà présent dans Lumio sous ce nom. */
  exists: z.boolean(),
});
export type SkillImportItem = z.infer<typeof SkillImportItem>;

/** Fichier SKILL.md minimal à partir d'un brouillon. */
export function renderSkillMd(d: SkillDraft): string {
  const desc = d.description.replace(/\s+/g, ' ').trim();
  return `---\nname: ${d.name}\ndescription: ${JSON.stringify(desc)}\n---\n\n${d.instructions.trim()}\n`;
}

/** Lecture tolérante du frontmatter d'un SKILL.md (`name`, `description`) et du corps. */
export function parseSkillMd(text: string): { name?: string; description?: string; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { body: text };
  const out: { name?: string; description?: string; body: string } = { body: (m[2] ?? '').trim() };
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const kv = /^(name|description):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let v = (kv[2] ?? '').trim();
    if (v.startsWith('"')) {
      try {
        v = JSON.parse(v) as string;
      } catch {
        v = v.slice(1, -1);
      }
    } else if (v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1);
    if (kv[1] === 'name') out.name = v;
    else out.description = v;
  }
  return out;
}
