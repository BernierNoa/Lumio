import { ProtocolError } from '@lumio/protocol';

export interface ExtractedPdf {
  pages: number;
  text: string;
}

/** Vérifie la signature `%PDF-` dans les 1024 premiers octets (conforme à la norme PDF). */
export function isPdfBuffer(buf: Buffer): boolean {
  if (buf.length < 5) return false;
  const head = buf.subarray(0, Math.min(buf.length, 1024)).toString('latin1');
  return head.includes('%PDF-');
}

/**
 * Extrait le texte d'un PDF page par page via `unpdf` (build PDF.js pur JS, sans dépendance native).
 * Lève une `ProtocolError('invalid_attachment')` si le fichier n'est pas un PDF valide ou est chiffré.
 */
export async function extractPdf(buf: Buffer): Promise<ExtractedPdf> {
  if (!isPdfBuffer(buf)) {
    throw new ProtocolError('invalid_attachment', "Ce fichier n'est pas un PDF valide.");
  }
  const { extractText } = await import('unpdf');
  let result: { totalPages: number; text: string[] };
  try {
    result = await extractText(new Uint8Array(buf), { mergePages: false });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/password/i.test(msg)) {
      throw new ProtocolError(
        'invalid_attachment',
        'Ce PDF est protégé par un mot de passe et ne peut pas être lu.',
      );
    }
    throw new ProtocolError('invalid_attachment', `Impossible de lire ce PDF : ${msg}`);
  }
  const pages = Math.max(1, result.totalPages);
  const cleaned = result.text.map((p) =>
    p
      .replace(/\0/g, '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .trim(),
  );
  const nonEmpty = cleaned.some((p) => p.length > 0);
  if (!nonEmpty) return { pages, text: '' };
  if (pages === 1) return { pages, text: cleaned[0] ?? '' };
  const text = cleaned
    .map((body, idx) => (body ? `--- Page ${idx + 1} ---\n${body}` : ''))
    .filter(Boolean)
    .join('\n\n');
  return { pages, text };
}
