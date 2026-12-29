// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { LumyCaptureImage } from '@lumio/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { LumyState } from '../src/renderer/src/lumy/lumy-controller';
import { LumyCaptureCard } from '../src/renderer/src/lumy/LumyCaptureCard';
import {
  CaptureCancelled,
  canCaptureScreen,
  captureAsBase64,
  captureScreen,
} from '../src/renderer/src/lumy/screen-capture';

vi.mock('../src/renderer/src/lumy/screen-capture', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    canCaptureScreen: vi.fn(() => true),
    captureAsBase64: vi.fn(),
  };
});

let lumyStore: StoreApi<LumyState>;
let submitCapture: ReturnType<typeof vi.fn>;

vi.mock('../src/renderer/src/chat/runtime', () => ({
  useRuntime: () => ({ lumy: { store: lumyStore, submitCapture } }),
}));

const mockedCanCapture = vi.mocked(canCaptureScreen);
const mockedCaptureAsBase64 = vi.mocked(captureAsBase64);

const IMAGE: LumyCaptureImage = { mediaType: 'image/jpeg', dataBase64: 'abc123' };

interface FakeTrack {
  stop: ReturnType<typeof vi.fn>;
}

interface FakeVideo {
  muted: boolean;
  playsInline: boolean;
  srcObject: unknown;
  videoWidth: number;
  videoHeight: number;
  readyState: number;
  onloadedmetadata: (() => void) | null;
  onerror: (() => void) | null;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  requestVideoFrameCallback?: (cb: (now: number) => void) => number;
}

interface FakeCanvas {
  width: number;
  height: number;
  getContext: ReturnType<typeof vi.fn>;
  toBlob: ReturnType<typeof vi.fn>;
  drawImage: ReturnType<typeof vi.fn>;
}

function setupDom(
  options: {
    width?: number;
    height?: number;
    frames?: boolean;
    ready?: boolean;
    playReject?: unknown;
    blob?: Blob | null;
  } = {},
) {
  const tracks: FakeTrack[] = [{ stop: vi.fn() }, { stop: vi.fn() }];
  const stream = { getTracks: () => tracks };
  const getDisplayMedia = vi.fn(async () => stream);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getDisplayMedia },
  });

  const video: FakeVideo = {
    muted: false,
    playsInline: false,
    srcObject: null,
    videoWidth: options.width ?? 3136,
    videoHeight: options.height ?? 1000,
    readyState: options.ready === false ? 0 : 4,
    onloadedmetadata: null,
    onerror: null,
    play: options.playReject
      ? vi.fn(async () => {
          throw options.playReject;
        })
      : vi.fn(async () => undefined),
    pause: vi.fn(),
    ...(options.frames === false
      ? {}
      : {
          requestVideoFrameCallback: (cb: (now: number) => void) => {
            cb(0);
            return 1;
          },
        }),
  };

  const ctx = { drawImage: vi.fn() };
  const canvas: FakeCanvas = {
    width: 0,
    height: 0,
    getContext: vi.fn((kind: string) => (kind === '2d' ? ctx : null)),
    drawImage: ctx.drawImage,
    toBlob: vi.fn((cb: (b: Blob | null) => void, mime: string) => {
      cb(options.blob === undefined ? new Blob(['jpeg'], { type: mime }) : options.blob);
    }),
  };

  const originalCreate = document.createElement.bind(document);
  const createSpy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag === 'video') return video as unknown as HTMLElement;
    if (tag === 'canvas') return canvas as unknown as HTMLElement;
    return originalCreate(tag);
  }) as typeof document.createElement);

  return { tracks, stream, getDisplayMedia, video, canvas, createSpy };
}

beforeEach(() => {
  mimickRuntime();
  mockedCanCapture.mockReturnValue(true);
  mockedCaptureAsBase64.mockReset();
  delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
});

function mimickRuntime() {
  lumyStore = createStore<LumyState>(() => ({
    snapshot: null,
    loaded: true,
    busy: false,
    error: null,
    capture: { requestId: 'req-1', reason: 'Lire le message affiché.' },
  }));
  submitCapture = vi.fn(async () => undefined);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('screen-capture', () => {
  it('réduit le plus grand côté à 1568 px et arrête toutes les pistes', async () => {
    const dom = setupDom({ width: 3136, height: 1000 });
    const result = await captureScreen();
    expect(dom.getDisplayMedia).toHaveBeenCalledWith({ video: { frameRate: 5 }, audio: false });
    expect(dom.canvas.width).toBe(1568);
    expect(dom.canvas.height).toBe(500);
    expect(dom.canvas.drawImage).toHaveBeenCalledWith(dom.video, 0, 0, 1568, 500);
    expect(dom.video.srcObject).toBeNull();
    expect(dom.tracks.every((t) => t.stop.mock.calls.length === 1)).toBe(true);
    expect(result.mediaType).toBe('image/jpeg');
    expect(result.blob).toBeInstanceOf(Blob);
  });

  it('n’agrandit jamais une petite image', async () => {
    const dom = setupDom({ width: 800, height: 600 });
    await captureScreen();
    expect(dom.canvas.width).toBe(800);
    expect(dom.canvas.height).toBe(600);
  });

  it('arrête les pistes et renvoie une erreur si la lecture échoue', async () => {
    const dom = setupDom({ playReject: new Error('boom') });
    await expect(captureScreen()).rejects.toThrow('La lecture de l’écran a échoué.');
    expect(dom.tracks.every((t) => t.stop.mock.calls.length === 1)).toBe(true);
    expect(dom.video.srcObject).toBeNull();
  });

  it('arrête les pistes et renvoie une erreur si l’encodage échoue', async () => {
    const dom = setupDom({ blob: null });
    await expect(captureScreen()).rejects.toThrow('L’encodage de l’image a échoué.');
    expect(dom.tracks.every((t) => t.stop.mock.calls.length === 1)).toBe(true);
  });

  it('arrête les pistes et échoue au bout de 8 s sans image', async () => {
    vi.useFakeTimers();
    const dom = setupDom({ ready: false, frames: false });
    const promise = captureScreen();
    const assertion = expect(promise).rejects.toThrow('L’écran n’a pas répondu à temps');
    await vi.advanceTimersByTimeAsync(8000);
    await assertion;
    expect(dom.tracks.every((t) => t.stop.mock.calls.length === 1)).toBe(true);
    expect(dom.video.srcObject).toBeNull();
  });

  it('convertit NotAllowedError et AbortError en CaptureCancelled', async () => {
    const dom = setupDom();
    dom.getDisplayMedia.mockRejectedValueOnce(
      Object.assign(new Error('refus'), { name: 'NotAllowedError' }),
    );
    await expect(captureScreen()).rejects.toBeInstanceOf(CaptureCancelled);
    dom.getDisplayMedia.mockRejectedValueOnce(
      Object.assign(new Error('abort'), { name: 'AbortError' }),
    );
    await expect(captureScreen()).rejects.toBeInstanceOf(CaptureCancelled);
  });

  it('refuse si la capture n’est pas disponible', async () => {
    mockedCanCapture.mockReturnValue(false);
    await expect(captureScreen()).rejects.toThrow('Cet appareil ne permet pas de montrer l’écran.');
  });

  it('captureAsBase64 encode en JPEG base64', async () => {
    const dom = setupDom();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    dom.canvas.toBlob.mockImplementation((cb: (b: Blob | null) => void) => {
      cb(new Blob([bytes], { type: 'image/jpeg' }));
    });
    const actual = await vi.importActual<Record<string, unknown>>(
      '../src/renderer/src/lumy/screen-capture',
    );
    const capture = actual.captureAsBase64 as () => Promise<LumyCaptureImage>;
    const out = await capture();
    expect(out).toEqual({ mediaType: 'image/jpeg', dataBase64: 'AQIDBA==' });
  });
});

describe('LumyCaptureCard', () => {
  it('ne rend rien sans demande', () => {
    act(() => lumyStore.setState({ capture: null }));
    render(<LumyCaptureCard />);
    expect(screen.queryByTestId('lumy-capture-card')).toBeNull();
  });

  it('affiche la raison et les textes, puis transmet le refus', () => {
    render(<LumyCaptureCard />);
    const card = screen.getByTestId('lumy-capture-card');
    expect(card).toHaveAttribute('role', 'alertdialog');
    expect(card).toHaveAccessibleName('Lumy demande à voir ton écran');
    expect(screen.getByText('Lire le message affiché.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Une seule image est prise. Tu choisis la fenêtre. Ce qu’elle montre est envoyé au modèle.',
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refuser' }));
    expect(submitCapture).toHaveBeenCalledWith(null);
    expect(mockedCaptureAsBase64).not.toHaveBeenCalled();
  });

  it('envoie l’image prise avec le bouton Choisir', async () => {
    mockedCaptureAsBase64.mockResolvedValue(IMAGE);
    render(<LumyCaptureCard />);
    fireEvent.click(screen.getByRole('button', { name: 'Choisir quoi montrer' }));
    await waitFor(() => expect(submitCapture).toHaveBeenCalledWith(IMAGE));
  });

  it('reste sur la carte et n’affiche pas d’erreur si l’utilisateur annule', async () => {
    mockedCaptureAsBase64.mockRejectedValue(new CaptureCancelled());
    render(<LumyCaptureCard />);
    fireEvent.click(screen.getByRole('button', { name: 'Choisir quoi montrer' }));
    await waitFor(() => expect(mockedCaptureAsBase64).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Choisir quoi montrer' })).toBeEnabled(),
    );
    expect(screen.getByTestId('lumy-capture-card')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(submitCapture).not.toHaveBeenCalled();
  });

  it('affiche les autres erreurs et permet de réessayer', async () => {
    mockedCaptureAsBase64.mockRejectedValueOnce(new Error('Capture impossible.'));
    mockedCaptureAsBase64.mockResolvedValueOnce(IMAGE);
    render(<LumyCaptureCard />);
    fireEvent.click(screen.getByRole('button', { name: 'Choisir quoi montrer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Capture impossible.');
    fireEvent.click(screen.getByRole('button', { name: 'Choisir quoi montrer' }));
    await waitFor(() => expect(submitCapture).toHaveBeenCalledWith(IMAGE));
  });

  it('désactive le bouton pendant la capture', async () => {
    let resolve: (value: LumyCaptureImage) => void = () => undefined;
    mockedCaptureAsBase64.mockImplementation(
      () =>
        new Promise<LumyCaptureImage>((r) => {
          resolve = r;
        }),
    );
    render(<LumyCaptureCard />);
    const btn = screen.getByRole('button', { name: 'Choisir quoi montrer' });
    fireEvent.click(btn);
    expect(btn).toBeDisabled();
    await act(async () => resolve(IMAGE));
    await waitFor(() => expect(submitCapture).toHaveBeenCalledWith(IMAGE));
  });

  it('jette l’image si la demande disparaît pendant la capture', async () => {
    let resolve: (value: LumyCaptureImage) => void = () => undefined;
    mockedCaptureAsBase64.mockImplementation(
      () =>
        new Promise<LumyCaptureImage>((r) => {
          resolve = r;
        }),
    );
    render(<LumyCaptureCard />);
    fireEvent.click(screen.getByRole('button', { name: 'Choisir quoi montrer' }));
    act(() => lumyStore.setState({ capture: null }));
    expect(screen.queryByTestId('lumy-capture-card')).toBeNull();
    await act(async () => resolve(IMAGE));
    await Promise.resolve();
    expect(submitCapture).not.toHaveBeenCalled();
  });

  it('ignore proprement un rejet de submitCapture', async () => {
    mockedCaptureAsBase64.mockResolvedValue(IMAGE);
    submitCapture.mockRejectedValueOnce(new Error('cœur injoignable'));
    render(<LumyCaptureCard />);
    fireEvent.click(screen.getByRole('button', { name: 'Choisir quoi montrer' }));
    await waitFor(() => expect(submitCapture).toHaveBeenCalledWith(IMAGE));
    await act(async () => {
      await Promise.resolve();
    });
  });

  it('sans capture disponible : pas de bouton choisir, Fermer signale l’empêchement', () => {
    mockedCanCapture.mockReturnValue(false);
    render(<LumyCaptureCard />);
    expect(screen.queryByRole('button', { name: 'Choisir quoi montrer' })).toBeNull();
    expect(screen.getByTestId('lumy-capture-card')).toHaveTextContent(
      'Cet appareil ne permet pas de montrer l’écran.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(submitCapture).toHaveBeenCalledWith(
      null,
      'Cet appareil ne permet pas de montrer l’écran.',
    );
  });
});
