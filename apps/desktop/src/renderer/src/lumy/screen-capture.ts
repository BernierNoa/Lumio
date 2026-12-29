import type { LumyCaptureImage } from '@lumio/protocol';
import { fitImageDimensions } from '../chat/media';
import { uint8ToBase64 } from '../voice/wav-encoder';

export const SCREEN_CAPTURE_UNAVAILABLE = 'Cet appareil ne permet pas de montrer l’écran.';
const CAPTURE_TIMEOUT_MS = 8000;
const CAPTURE_TIMEOUT_MESSAGE = 'L’écran n’a pas répondu à temps. Réessaie.';
const IMAGE_MAX_EDGE = 1568;
const JPEG_QUALITY = 0.85;

/** L’utilisateur a fermé ou annulé le sélecteur de fenêtre. */
export class CaptureCancelled extends Error {
  constructor() {
    super('Capture annulée.');
    this.name = 'CaptureCancelled';
  }
}

/** Vrai si le navigateur/Electron expose la capture d’écran (absent sur mobile). */
export const canCaptureScreen = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

function isCancellation(err: unknown): boolean {
  const name =
    err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
  return name === 'NotAllowedError' || name === 'AbortError';
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function waitMetadata(video: HTMLVideoElement): Promise<void> {
  if (video.readyState >= 1 && video.videoWidth > 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      resolve();
    };
    video.onerror = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      reject(new Error('La lecture de l’écran a échoué.'));
    };
  });
}

function waitFirstFrame(video: HTMLVideoElement, deadline: number): Promise<void> {
  const remaining = Math.max(0, deadline - Date.now());
  const rvfc = (
    video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: (now: number) => void) => number;
    }
  ).requestVideoFrameCallback;
  if (typeof rvfc === 'function') {
    return withTimeout(
      new Promise<void>((resolve) => {
        rvfc.call(video, () => resolve());
      }),
      remaining,
      CAPTURE_TIMEOUT_MESSAGE,
    );
  }
  return withTimeout(
    new Promise<void>((resolve) => setTimeout(resolve, 80)),
    remaining,
    CAPTURE_TIMEOUT_MESSAGE,
  );
}

/** Capture une seule image de l’écran choisi par l’utilisateur (jamais un flux continu). */
export async function captureScreen(): Promise<{ blob: Blob; mediaType: 'image/jpeg' }> {
  if (!canCaptureScreen()) throw new Error(SCREEN_CAPTURE_UNAVAILABLE);
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 5 },
      audio: false,
    });
  } catch (e) {
    if (isCancellation(e)) throw new CaptureCancelled();
    throw new Error('Impossible de montrer l’écran.', { cause: e });
  }

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const deadline = Date.now() + CAPTURE_TIMEOUT_MS;
  try {
    video.srcObject = stream;
    await withTimeout(
      waitMetadata(video),
      Math.max(0, deadline - Date.now()),
      CAPTURE_TIMEOUT_MESSAGE,
    );
    try {
      await withTimeout(video.play(), Math.max(0, deadline - Date.now()), CAPTURE_TIMEOUT_MESSAGE);
    } catch (e) {
      if (e instanceof Error && e.message === CAPTURE_TIMEOUT_MESSAGE) throw e;
      throw new Error('La lecture de l’écran a échoué.', { cause: e });
    }
    await waitFirstFrame(video, deadline);

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw new Error('Aucune image n’a pu être lue depuis l’écran.');

    const fit = fitImageDimensions(width, height, IMAGE_MAX_EDGE);
    const canvas = document.createElement('canvas');
    canvas.width = fit.width;
    canvas.height = fit.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('La capture de l’écran a échoué.');
    ctx.drawImage(video, 0, 0, fit.width, fit.height);

    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((b) => resolve(b), 'image/jpeg', JPEG_QUALITY);
      } catch {
        resolve(null);
      }
    });
    if (!blob) throw new Error('L’encodage de l’image a échoué.');
    return { blob, mediaType: 'image/jpeg' };
  } finally {
    try {
      video.pause();
    } catch {
      /* ignore */
    }
    video.srcObject = null;
    for (const track of stream.getTracks()) track.stop();
  }
}

/** Capture l’écran et renvoie l’image JPEG encodée en base64 pur. */
export async function captureAsBase64(): Promise<LumyCaptureImage> {
  const { blob, mediaType } = await captureScreen();
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const dataBase64 = uint8ToBase64(bytes);
  if (dataBase64.length > 7_000_000) {
    throw new Error('L’image est trop volumineuse pour être envoyée.');
  }
  return { mediaType, dataBase64 };
}
