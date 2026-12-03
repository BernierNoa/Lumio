import {
  IMAGE_MAX_BYTES,
  IMAGE_MEDIA_TYPES,
  PDF_MAX_BYTES,
  PDF_MEDIA_TYPE,
  isImageMediaType,
  type ImageMediaType,
  type MediaType,
} from '@lumio/protocol';

/** Filtre `accept` des sélecteurs de fichiers des zones de saisie (images + PDF). */
export const MEDIA_ACCEPT = [...IMAGE_MEDIA_TYPES, PDF_MEDIA_TYPE, '.pdf'].join(',');

const EXT_TO_MIME: Record<string, MediaType> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
};

const EXT_BY_IMAGE_MIME: Record<ImageMediaType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** Déduit le type média depuis le MIME annoncé ou, à défaut, l'extension du fichier (fréquent en drag & drop). */
export function detectMediaType(file: { type: string; name: string }): MediaType | null {
  const mime = file.type.toLowerCase().trim();
  if (mime === 'image/jpg') return 'image/jpeg';
  if (isImageMediaType(mime) || mime === PDF_MEDIA_TYPE) return mime;
  const lower = file.name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot >= 0) return EXT_TO_MIME[lower.slice(dot)] ?? null;
  return null;
}

export function isPdfFile(file: { type: string; name: string }): boolean {
  return detectMediaType(file) === PDF_MEDIA_TYPE;
}

/** Nom lisible pour une image collée depuis le presse-papiers (souvent « image.png » ou vide). */
export function normalizeMediaName(
  name: string,
  mediaType: MediaType,
  now: Date = new Date(),
): string {
  const trimmed = name.trim();
  if (trimmed && !/^image\.(png|jpe?g|webp|gif)$/i.test(trimmed)) {
    return trimmed.slice(0, 200);
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${pad(now.getHours())}h${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  if (isImageMediaType(mediaType)) {
    return `capture-${stamp}.${EXT_BY_IMAGE_MIME[mediaType]}`;
  }
  return `document-${stamp}.pdf`;
}

export function validateMediaFile(file: {
  name: string;
  type: string;
  size: number;
}): { ok: true; mediaType: MediaType } | { ok: false; reason: string } {
  const mediaType = detectMediaType(file);
  if (!mediaType) {
    return {
      ok: false,
      reason: `Format non pris en charge pour « ${file.name || 'fichier'} » (PNG, JPEG, WebP, GIF ou PDF).`,
    };
  }
  if (file.size <= 0) {
    return { ok: false, reason: `Le fichier « ${file.name || 'fichier'} » est vide.` };
  }
  const isPdf = mediaType === PDF_MEDIA_TYPE;
  const max = isPdf ? PDF_MAX_BYTES : IMAGE_MAX_BYTES;
  if (file.size > max) {
    const mo = Math.round(max / (1024 * 1024));
    return {
      ok: false,
      reason: `« ${file.name || 'fichier'} » dépasse la limite de ${mo} Mo.`,
    };
  }
  return { ok: true, mediaType };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}

/** Encode un Blob/File en base64 pur (sans préfixe `data:...;base64,`, compatible navigateur et Node). */
export async function fileToBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Extrait les images et PDF présents dans un DataTransfer (collage presse-papiers ou glisser-déposer). */
export function extractMediaFiles(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const files: File[] = [];
  if (dt.items && dt.items.length > 0) {
    for (const item of Array.from(dt.items)) {
      if (item.kind !== 'file') continue;
      const f = item.getAsFile();
      if (f && detectMediaType(f)) files.push(f);
    }
  }
  if (files.length === 0 && dt.files && dt.files.length > 0) {
    for (const f of Array.from(dt.files)) {
      if (detectMediaType(f)) files.push(f);
    }
  }
  return files;
}
