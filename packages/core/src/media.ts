import {
  IMAGE_MAX_BYTES,
  PDF_MAX_BYTES,
  PDF_MEDIA_TYPE,
  ProtocolError,
  estimateTokens,
  isImageMediaType,
  type MediaRef,
  type MediaType,
} from '@lumio/protocol';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { extractPdf, isPdfBuffer } from './pdf';

export interface StoredMedia {
  ref: MediaRef;
  data: Buffer;
  /** Chemin sur disque si le cœur stocke dans un `dataDir` réel (absent en mode `:memory:`). */
  filePath?: string;
  /** Texte extrait d'un PDF (mis en cache pour les fournisseurs sans lecture PDF native). */
  extractedText?: string;
}

interface MediaMetaFile {
  ref: MediaRef;
  ext: string;
  extractedText?: string;
}

const EXT_BY_TYPE: Record<MediaType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
};

const ID_RE = /^[0-9a-f]{48}$/;

/** Décode du base64 strictement (ignore les retours à la ligne éventuels, refuse le contenu invalide). */
export function decodeBase64Strict(raw: string): Buffer {
  const clean = raw.replace(/\s+/g, '');
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
    throw new ProtocolError('invalid_attachment', 'Données encodées en base64 invalides.');
  }
  return Buffer.from(clean, 'base64');
}

/** Vérifie la signature binaire (magic bytes) par rapport au type MIME annoncé. */
export function verifyMediaSignature(buf: Buffer, mediaType: MediaType): boolean {
  switch (mediaType) {
    case 'image/png':
      return (
        buf.length >= 8 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47 &&
        buf[4] === 0x0d &&
        buf[5] === 0x0a &&
        buf[6] === 0x1a &&
        buf[7] === 0x0a
      );
    case 'image/jpeg':
      return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'image/gif': {
      if (buf.length < 6) return false;
      const head = buf.subarray(0, 6).toString('ascii');
      return head === 'GIF87a' || head === 'GIF89a';
    }
    case 'image/webp':
      return (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'application/pdf':
      return isPdfBuffer(buf);
  }
}

/**
 * Stockage des images et PDF joints aux conversations :
 * - Sur disque dans `<dataDir>/media/<id>.<ext>` (+ `<id>.json` pour les métadonnées), hors SQLite.
 * - En mémoire quand `dataDir === ':memory:'` (tests).
 * - Identifiants aléatoires de 24 octets (non devinables), servis sur `GET /media/<id>`.
 */
export class MediaStore {
  readonly dir: string | undefined;
  private readonly memory = new Map<string, StoredMedia>();

  constructor(dataDir: string) {
    if (dataDir !== ':memory:') {
      this.dir = join(dataDir, 'media');
      mkdirSync(this.dir, { recursive: true });
    }
  }

  async put(input: { name: string; mediaType: MediaType; dataBase64: string }): Promise<MediaRef> {
    const data = decodeBase64Strict(input.dataBase64);
    const isPdf = input.mediaType === PDF_MEDIA_TYPE;
    const max = isPdf ? PDF_MAX_BYTES : IMAGE_MAX_BYTES;
    if (data.length === 0) {
      throw new ProtocolError('invalid_attachment', 'Fichier vide.');
    }
    if (data.length > max) {
      const limitMo = Math.round(max / (1024 * 1024));
      throw new ProtocolError(
        'invalid_attachment',
        `${isPdf ? 'PDF' : 'Image'} trop volumineux (${limitMo} Mo maximum).`,
      );
    }
    if (!verifyMediaSignature(data, input.mediaType)) {
      throw new ProtocolError(
        'invalid_attachment',
        `Le contenu du fichier ne correspond pas au format ${input.mediaType}.`,
      );
    }

    let pages: number | undefined;
    let extractedText: string | undefined;
    let estimatedTokens: number | undefined;
    if (isPdf) {
      const extracted = await extractPdf(data);
      pages = extracted.pages;
      extractedText = extracted.text;
      estimatedTokens = extractedText.trim()
        ? estimateTokens(extractedText)
        : pages
          ? pages * 650
          : undefined;
    }

    const id = randomBytes(24).toString('hex');
    const ext = EXT_BY_TYPE[input.mediaType];
    const ref: MediaRef = {
      id,
      kind: isImageMediaType(input.mediaType) ? 'image' : 'pdf',
      name: input.name.trim(),
      mediaType: input.mediaType,
      size: data.length,
      url: `/media/${id}`,
      ...(pages === undefined ? {} : { pages }),
      ...(estimatedTokens === undefined ? {} : { estimatedTokens }),
    };

    let filePath: string | undefined;
    if (this.dir) {
      filePath = join(this.dir, `${id}.${ext}`);
      writeFileSync(filePath, data, { mode: 0o600 });
      const meta: MediaMetaFile = {
        ref,
        ext,
        ...(extractedText === undefined ? {} : { extractedText }),
      };
      writeFileSync(join(this.dir, `${id}.json`), JSON.stringify(meta), {
        encoding: 'utf8',
        mode: 0o600,
      });
    } else {
      this.memory.set(id, {
        ref,
        data,
        ...(extractedText === undefined ? {} : { extractedText }),
      });
    }
    return ref;
  }

  get(id: string): StoredMedia | undefined {
    if (!ID_RE.test(id)) return undefined;
    if (!this.dir) return this.memory.get(id);
    const metaPath = join(this.dir, `${id}.json`);
    if (!existsSync(metaPath)) return undefined;
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as MediaMetaFile;
      const filePath = join(this.dir, `${id}.${meta.ext}`);
      if (!existsSync(filePath)) return undefined;
      return {
        ref: meta.ref,
        data: readFileSync(filePath),
        filePath,
        ...(meta.extractedText === undefined ? {} : { extractedText: meta.extractedText }),
      };
    } catch {
      return undefined;
    }
  }

  resolveIds(ids: readonly string[]): StoredMedia[] {
    const out: StoredMedia[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const item = this.get(id);
      if (!item) {
        throw new ProtocolError('invalid_attachment', `Pièce jointe introuvable : ${id}`);
      }
      out.push(item);
    }
    return out;
  }
}

/** `GET /media/<id>` ; renvoie false pour toute autre adresse. */
export function createMediaHandler(
  store: MediaStore,
): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const m = /^\/media\/([0-9a-f]{48})$/.exec(
      new URL(req.url ?? '/', 'http://localhost').pathname,
    );
    if (!m) return false;
    const item = req.method === 'GET' ? store.get(m[1]!) : undefined;
    if (!item) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Introuvable');
      return true;
    }
    const headers: Record<string, string> = {
      'content-type': item.ref.mediaType,
      'content-length': String(item.data.length),
      'content-security-policy': "default-src 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'private, max-age=3600',
    };
    if (item.ref.kind === 'pdf') {
      headers['content-disposition'] = 'attachment';
    }
    res.writeHead(200, headers);
    res.end(item.data);
    return true;
  };
}
