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

/** Dimension maximale (px) d'une image envoyée au modèle : évite de payer des tuiles vision 4K inutiles. */
export const IMAGE_MAX_EDGE = 1568;
/** Au-delà, un PNG est recompressé en WebP/JPEG si le fichier obtenu est plus léger. */
export const IMAGE_REENCODE_MIN_BYTES = 350 * 1024;
export const IMAGE_QUALITY = 0.85;

/** Calcule les dimensions cibles en conservant le ratio (jamais d'agrandissement). */
export function fitImageDimensions(
  width: number,
  height: number,
  maxEdge: number = IMAGE_MAX_EDGE,
): { width: number; height: number; resized: boolean } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const longest = Math.max(w, h);
  if (longest <= maxEdge) return { width: w, height: h, resized: false };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    resized: true,
  };
}

/** Estimation des tokens vision d'une image (formule Anthropic : ~(w × h) / 750 après redimensionnement). */
export function estimateImageTokens(width: number, height: number): number {
  const fit = fitImageDimensions(width, height, IMAGE_MAX_EDGE);
  return Math.max(1, Math.ceil((fit.width * fit.height) / 750));
}

/** Estimation indicative des tokens consommés par une pièce jointe (image ou PDF). */
export function estimateMediaTokens(item: {
  kind: 'image' | 'pdf';
  size: number;
  pages?: number;
  estimatedTokens?: number;
  width?: number;
  height?: number;
}): number {
  if (item.estimatedTokens !== undefined && item.estimatedTokens >= 0) return item.estimatedTokens;
  if (item.kind === 'image') {
    if (item.width && item.height) return estimateImageTokens(item.width, item.height);
    // Repli sans dimensions connues : ~1 100 tokens pour une capture standard.
    return Math.min(2000, Math.max(250, Math.round(item.size / 180)));
  }
  if (item.pages) return item.pages * 650;
  return Math.max(200, Math.round(item.size / 160));
}

function swapImageExt(name: string, target: ImageMediaType): string {
  const ext = EXT_BY_IMAGE_MIME[target];
  return /\.(png|jpe?g|webp|gif)$/i.test(name)
    ? name.replace(/\.(png|jpe?g|webp|gif)$/i, `.${ext}`)
    : `${name}.${ext}`;
}

async function encodeCanvas(
  canvas: HTMLCanvasElement,
  mime: ImageMediaType,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Optimise une image avant upload (PNG/JPEG/WebP, hors GIF) :
 * - redimensionne si un côté dépasse 1568 px ;
 * - recompresse un PNG lourd (≥ 350 Ko) en WebP (ou JPEG en repli) qualité 0.85 ;
 * - renvoie toujours le fichier original si le décodage échoue ou si la compression n'apporte rien.
 */
export async function optimizeImageFile(
  file: File,
  mediaType: MediaType,
): Promise<{
  file: File;
  mediaType: MediaType;
  width?: number;
  height?: number;
  originalSize: number;
}> {
  const originalSize = file.size;
  if (!isImageMediaType(mediaType) || mediaType === 'image/gif') {
    return { file, mediaType, originalSize };
  }
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return { file, mediaType, originalSize };
  }
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const fit = fitImageDimensions(bitmap.width, bitmap.height, IMAGE_MAX_EDGE);
    const shouldReencode =
      fit.resized || (mediaType === 'image/png' && file.size >= IMAGE_REENCODE_MIN_BYTES);
    if (!shouldReencode) {
      return { file, mediaType, width: bitmap.width, height: bitmap.height, originalSize };
    }
    const canvas = document.createElement('canvas');
    canvas.width = fit.width;
    canvas.height = fit.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { file, mediaType, width: bitmap.width, height: bitmap.height, originalSize };
    }
    ctx.drawImage(bitmap, 0, 0, fit.width, fit.height);
    const targetMime: ImageMediaType = mediaType === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
    let blob = await encodeCanvas(canvas, targetMime, IMAGE_QUALITY);
    let finalMime: ImageMediaType = targetMime;
    if (!blob || (targetMime === 'image/webp' && blob.type !== 'image/webp')) {
      blob = await encodeCanvas(canvas, 'image/jpeg', IMAGE_QUALITY);
      finalMime = 'image/jpeg';
    }
    if (!blob || (!fit.resized && blob.size >= file.size)) {
      return { file, mediaType, width: bitmap.width, height: bitmap.height, originalSize };
    }
    const nextFile = new File([blob], swapImageExt(file.name, finalMime), {
      type: finalMime,
      lastModified: file.lastModified,
    });
    return {
      file: nextFile,
      mediaType: finalMime,
      width: fit.width,
      height: fit.height,
      originalSize,
    };
  } catch {
    return { file, mediaType, originalSize };
  } finally {
    bitmap?.close();
  }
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
