import {
  ARTIFACT_MAX_CHARS,
  ARTIFACT_TITLE_MAX,
  ProtocolError,
  type ArtifactDetail,
  type ArtifactInfo,
  type ArtifactKind,
} from '@lumio/protocol';
import { desc, eq } from 'drizzle-orm';
import { randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { LumioDb } from './storage/db';
import { artifacts } from './storage/schema';

const MAX_ARTIFACTS = 40;

/** CSP des pages d'aperçu : style/script en ligne et ressources https seulement, aucune connexion sortante. */
export const ARTIFACT_CSP =
  "default-src 'none'; img-src data: blob: https:; media-src data: blob: https:; font-src data: https:; style-src 'unsafe-inline' https:; script-src 'unsafe-inline' https:; sandbox allow-scripts";

/**
 * CSP des artéfacts partagés par lien public : même isolement que l'aperçu (origine opaque, `sandbox` sans
 * `allow-same-origin`), avec en plus `connect-src https:` pour que la page puisse interroger des API publiques.
 */
export const SHARED_ARTIFACT_CSP =
  "default-src 'none'; img-src data: blob: https:; media-src data: blob: https:; font-src data: https:; style-src 'unsafe-inline' https:; script-src 'unsafe-inline' https:; connect-src https:; sandbox allow-scripts";

/** CSP des pages Markdown/SVG partagées : aucun script, styles en ligne seulement. */
export const SHARED_STATIC_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";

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

// --- Artéfacts persistants ----------------------------------------------------------------------------------------

type ArtifactRow = typeof artifacts.$inferSelect;

export type ArtifactChange =
  { type: 'updated'; artifact: ArtifactInfo } | { type: 'removed'; artifactId: string };

function cleanTitle(title: string): string {
  const t = title.trim();
  if (!t) throw new ProtocolError('invalid_message', "Titre d'artéfact vide");
  if (t.length > ARTIFACT_TITLE_MAX)
    throw new ProtocolError(
      'invalid_message',
      `Titre d'artéfact trop long (${ARTIFACT_TITLE_MAX} caractères max)`,
    );
  return t;
}

function cleanContent(content: string): string {
  if (!content.trim()) throw new ProtocolError('invalid_message', "Contenu d'artéfact vide");
  if (content.length > ARTIFACT_MAX_CHARS)
    throw new ProtocolError(
      'invalid_message',
      `Contenu d'artéfact trop volumineux (${ARTIFACT_MAX_CHARS} caractères max)`,
    );
  return content;
}

function validKind(kind: string): ArtifactKind {
  if (kind !== 'html' && kind !== 'markdown' && kind !== 'svg')
    throw new ProtocolError('invalid_message', `Type d'artéfact inconnu : ${kind}`);
  return kind;
}

/**
 * Artéfacts persistants : contenu dans SQLite, rattachés à leur conversation d'origine, partageables par lien
 * public révocable. Le contenu reste privé tant que l'utilisateur n'a pas partagé l'artéfact.
 */
export class ArtifactService {
  private readonly listeners = new Set<(change: ArtifactChange) => void>();
  private readonly now: () => number;

  constructor(
    private readonly db: LumioDb,
    options: { now?: () => number } = {},
  ) {
    this.now = options.now ?? Date.now;
  }

  subscribe(listener: (change: ArtifactChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(change: ArtifactChange): void {
    for (const l of this.listeners) l(change);
  }

  private row(id: string): ArtifactRow {
    const r = this.db.select().from(artifacts).where(eq(artifacts.id, id)).get();
    if (!r) throw new ProtocolError('unknown_artifact', `Artéfact inconnu : ${id}`);
    return r;
  }

  private info(r: ArtifactRow): ArtifactInfo {
    return {
      id: r.id,
      sessionId: r.sessionId,
      title: r.title,
      kind: r.kind,
      version: r.version,
      shared: r.shareToken !== null,
      sharePath: r.shareToken ? `/a/${r.shareToken}` : null,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  private detail(r: ArtifactRow): ArtifactDetail {
    return { ...this.info(r), content: r.content };
  }

  list(): ArtifactInfo[] {
    return this.db
      .select()
      .from(artifacts)
      .orderBy(desc(artifacts.updatedAt))
      .all()
      .map((r) => this.info(r));
  }

  listForSession(sessionId: string): ArtifactInfo[] {
    return this.db
      .select()
      .from(artifacts)
      .where(eq(artifacts.sessionId, sessionId))
      .orderBy(desc(artifacts.updatedAt))
      .all()
      .map((r) => this.info(r));
  }

  get(id: string): ArtifactDetail {
    return this.detail(this.row(id));
  }

  getInfo(id: string): ArtifactInfo {
    return this.info(this.row(id));
  }

  create(input: {
    sessionId?: string | null;
    title: string;
    kind: ArtifactKind;
    content: string;
  }): ArtifactDetail {
    const now = this.now();
    const row: ArtifactRow = {
      id: randomUUID(),
      sessionId: input.sessionId ?? null,
      title: cleanTitle(input.title),
      kind: validKind(input.kind),
      content: cleanContent(input.content),
      version: 1,
      shareToken: null,
      sharedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.db.insert(artifacts).values(row).run();
    const artifact = this.info(row);
    this.notify({ type: 'updated', artifact });
    return this.detail(row);
  }

  update(id: string, patch: { title?: string; content?: string }): ArtifactDetail {
    const current = this.row(id);
    const set: Partial<ArtifactRow> = {};
    if (patch.title !== undefined) set.title = cleanTitle(patch.title);
    if (patch.content !== undefined) set.content = cleanContent(patch.content);
    if (Object.keys(set).length === 0) return this.detail(current);
    set.version = current.version + 1;
    set.updatedAt = this.now();
    this.db.update(artifacts).set(set).where(eq(artifacts.id, id)).run();
    const row = this.row(id);
    this.notify({ type: 'updated', artifact: this.info(row) });
    return this.detail(row);
  }

  /** Supprime l'artéfact et renvoie sa fiche (pour l'événement de conversation). */
  remove(id: string): ArtifactInfo {
    const current = this.row(id);
    this.db.delete(artifacts).where(eq(artifacts.id, id)).run();
    const artifact = this.info(current);
    this.notify({ type: 'removed', artifactId: id });
    return artifact;
  }

  share(id: string): ArtifactDetail {
    const current = this.row(id);
    if (current.shareToken) return this.detail(current);
    const shareToken = randomBytes(24).toString('hex');
    this.db
      .update(artifacts)
      .set({ shareToken, sharedAt: this.now() })
      .where(eq(artifacts.id, id))
      .run();
    const row = this.row(id);
    this.notify({ type: 'updated', artifact: this.info(row) });
    return this.detail(row);
  }

  unshare(id: string): ArtifactDetail {
    const current = this.row(id);
    if (!current.shareToken) return this.detail(current);
    this.db
      .update(artifacts)
      .set({ shareToken: null, sharedAt: null })
      .where(eq(artifacts.id, id))
      .run();
    const row = this.row(id);
    this.notify({ type: 'updated', artifact: this.info(row) });
    return this.detail(row);
  }

  shared(token: string): ArtifactDetail | undefined {
    const row = this.db.select().from(artifacts).where(eq(artifacts.shareToken, token)).get();
    return row ? this.detail(row) : undefined;
  }
}

// --- Pages publiques partagées -------------------------------------------------------------------------------------

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const MD_PAGE_CSS = `
:root{color-scheme:light dark}
body{margin:0;background:#f6f6f4;color:#1b1b1a;font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.7}
main{max-width:760px;margin:0 auto;padding:48px 24px 64px}
article{background:#fff;border:1px solid #e4e4e0;border-radius:16px;padding:36px 40px;box-shadow:0 8px 30px rgba(0,0,0,.05)}
h1,h2,h3,h4,h5,h6{line-height:1.25;letter-spacing:-.015em;margin:1.4em 0 .5em}
h1{font-size:1.8rem;margin-top:0}h2{font-size:1.4rem}h3{font-size:1.15rem}
p,ul,ol,blockquote,pre{margin:.85em 0}
ul,ol{padding-left:1.5em}li+li{margin-top:.25em}
a{color:#5b4bd6}
blockquote{border-left:3px solid #5b4bd6;margin-left:0;padding:.4em 1em;background:#f3f2fb;border-radius:0 8px 8px 0}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em;background:#f1f1ef;border-radius:6px;padding:.1em .35em}
pre{background:#1d1d1f;color:#f5f5f7;border-radius:12px;padding:16px 18px;overflow:auto}
pre code{background:transparent;padding:0;color:inherit}
hr{border:0;border-top:1px solid #e4e4e0;margin:1.6em 0}
@media (prefers-color-scheme:dark){
body{background:#111113;color:#e8e8ea}
article{background:#1a1a1d;border-color:#2b2b30;box-shadow:none}
blockquote{background:#20202a}
code{background:#2a2a2f}
hr{border-color:#2b2b30}
}
@media (max-width:640px){main{padding:16px 12px 40px}article{padding:22px 18px;border-radius:12px}}
`.trim();

function mdInline(raw: string): string {
  const codes: string[] = [];
  let h = escapeHtml(raw).replace(/`([^`]+)`/g, (_m, c: string) => {
    codes.push(c);
    return `\uE000${codes.length - 1}\uE000`;
  });
  h = h
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s<>()]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
    )
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
  return h.replace(
    /\uE000(\d+)\uE000/g,
    (_m, i: string) => `<code>${codes[Number(i)] ?? ''}</code>`,
  );
}

const mdBlockStart = (line: string): boolean =>
  /^\s*(```|#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?|([-*_]\s*){3,}$)/.test(line);

/** Rendu Markdown minimal et sûr (HTML échappé, liens http(s) seulement) pour les pages partagées. */
export function renderMarkdownHtml(src: string): string {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^\s*```/.exec(line);
    if (fence) {
      i++;
      const code: string[] = [];
      while (i < lines.length && !/^\s*```/.test(lines[i]!)) code.push(lines[i++]!);
      if (i < lines.length) i++;
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const n = heading[1]!.length;
      out.push(`<h${n}>${mdInline(heading[2]!)}</h${n}>`);
      i++;
      continue;
    }
    if (/^\s*([-*_]\s*){3,}$/.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!))
        quote.push(lines[i++]!.replace(/^\s*>\s?/, ''));
      out.push(`<blockquote><p>${quote.map(mdInline).join('<br>')}</p></blockquote>`);
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]!))
        items.push(`<li>${mdInline(lines[i++]!.replace(/^\s*[-*+]\s+/, ''))}</li>`);
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]!))
        items.push(`<li>${mdInline(lines[i++]!.replace(/^\s*\d+[.)]\s+/, ''))}</li>`);
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i]!.trim() && !mdBlockStart(lines[i]!))
      para.push(lines[i++]!.trim());
    out.push(`<p>${para.map(mdInline).join('<br>')}</p>`);
  }
  return out.join('\n');
}

function markdownPage(title: string, content: string): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${MD_PAGE_CSS}</style></head><body><main><article>${renderMarkdownHtml(content)}</article></main></body></html>`;
}

function htmlPage(content: string): string {
  const base =
    '<style>html{color-scheme:light dark}body{font-family:system-ui,Segoe UI,sans-serif;margin:24px;line-height:1.6}</style>';
  if (/<html[\s>]/i.test(content) || /<!doctype/i.test(content)) return content;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${base}</head><body>${content}</body></html>`;
}

function svgPage(title: string, content: string): string {
  const data = Buffer.from(content, 'utf8').toString('base64');
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>html{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f6f4;padding:24px;box-sizing:border-box}img{max-width:100%;height:auto}</style></head><body><img src="data:image/svg+xml;base64,${data}" alt="${escapeHtml(title)}"></body></html>`;
}

/** Document HTML complet et CSP associée pour un artéfact partagé. */
export function renderSharedArtifact(
  artifact: Pick<ArtifactDetail, 'kind' | 'title' | 'content'>,
): {
  html: string;
  csp: string;
} {
  switch (artifact.kind) {
    case 'markdown':
      return {
        html: markdownPage(artifact.title, artifact.content),
        csp: SHARED_STATIC_CSP,
      };
    case 'svg':
      return { html: svgPage(artifact.title, artifact.content), csp: SHARED_STATIC_CSP };
    case 'html':
      return { html: htmlPage(artifact.content), csp: SHARED_ARTIFACT_CSP };
  }
}

/** `GET /a/<jeton>` : page publique d'un artéfact partagé, sans authentification ; 404 si jeton inconnu/révoqué. */
export function createSharedArtifactHandler(
  service: ArtifactService,
): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const m = /^\/a\/([0-9a-f]{48})$/.exec(new URL(req.url ?? '/', 'http://localhost').pathname);
    if (!m) return false;
    const artifact = req.method === 'GET' ? service.shared(m[1]!) : undefined;
    if (!artifact) {
      res
        .writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        .end('Artéfact introuvable');
      return true;
    }
    const { html, csp } = renderSharedArtifact(artifact);
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': csp,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'x-robots-tag': 'noindex, nofollow',
      'cache-control': 'no-store',
    });
    res.end(html);
    return true;
  };
}
