import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const MAX_ARTIFACTS = 40;

/** CSP des pages d'aperçu : style/script en ligne et ressources https seulement, aucune connexion sortante. */
export const ARTIFACT_CSP =
  "default-src 'none'; img-src data: blob: https:; media-src data: blob: https:; font-src data: https:; style-src 'unsafe-inline' https:; script-src 'unsafe-inline' https:; sandbox allow-scripts";

/**
 * Pages HTML déposées par le renderer pour l'aperçu (messages du Chat). Gardées en mémoire (les plus récentes),
 * servies sous une adresse aléatoire et isolées : origine opaque (`sandbox`), CSP sans réseau.
 */
export class ArtifactStore {
  private readonly pages = new Map<string, string>();

  put(html: string): string {
    const id = randomBytes(24).toString('hex');
    this.pages.set(id, html);
    while (this.pages.size > MAX_ARTIFACTS)
      this.pages.delete(this.pages.keys().next().value as string);
    return `/artifact/${id}`;
  }

  get(id: string): string | undefined {
    return this.pages.get(id);
  }
}

/** `GET /artifact/<id>` ; renvoie false pour toute autre adresse. */
export function createArtifactHandler(
  store: ArtifactStore,
): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const m = /^\/artifact\/([0-9a-f]{48})$/.exec(
      new URL(req.url ?? '/', 'http://localhost').pathname,
    );
    if (!m) return false;
    const html = req.method === 'GET' ? store.get(m[1]!) : undefined;
    if (html === undefined) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Introuvable');
      return true;
    }
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': ARTIFACT_CSP,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
    });
    res.end(html);
    return true;
  };
}
