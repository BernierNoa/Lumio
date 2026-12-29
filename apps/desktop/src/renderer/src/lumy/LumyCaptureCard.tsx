import { Button } from '@lumio/ui';
import { useState } from 'react';
import { useRuntime } from '../chat/runtime';
import { useLumy } from './hooks';
import {
  CaptureCancelled,
  SCREEN_CAPTURE_UNAVAILABLE,
  canCaptureScreen,
  captureAsBase64,
} from './screen-capture';

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Carte flottante de demande de capture d’écran par Lumy (montée une fois pour toute l’app). */
export function LumyCaptureCard() {
  const capture = useLumy((s) => s.capture);
  const { lumy } = useRuntime();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<{ requestId: string; message: string } | null>(null);

  if (!capture) return null;

  const requestId = capture.requestId;
  const busy = busyId === requestId;
  const currentError = error?.requestId === requestId ? error.message : null;
  const capable = canCaptureScreen();

  const choose = async () => {
    if (busy) return;
    setBusyId(requestId);
    setError(null);
    try {
      const image = await captureAsBase64();
      if (lumy.store.getState().capture?.requestId !== requestId) return;
      await lumy.submitCapture(image).catch(() => undefined);
    } catch (e) {
      if (e instanceof CaptureCancelled) return;
      if (lumy.store.getState().capture?.requestId === requestId) {
        setError({ requestId, message: errText(e) });
      }
    } finally {
      setBusyId((id) => (id === requestId ? null : id));
    }
  };

  const refuse = () => {
    void lumy.submitCapture(null).catch(() => undefined);
  };

  const closeUnavailable = () => {
    void lumy.submitCapture(null, SCREEN_CAPTURE_UNAVAILABLE).catch(() => undefined);
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex justify-center px-4 max-md:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] max-md:px-3">
      <div
        role="alertdialog"
        aria-labelledby="lumy-capture-title"
        aria-describedby="lumy-capture-desc"
        data-testid="lumy-capture-card"
        className="lumio-pop pointer-events-auto w-full max-w-md rounded-2xl border border-warn/45 bg-panel/95 p-3.5 text-left shadow-[var(--shadow-pop)] backdrop-blur-md"
      >
        <h2 id="lumy-capture-title" className="text-sm font-semibold text-fg">
          Lumy demande à voir ton écran
        </h2>
        {capture.reason && <p className="mt-1 line-clamp-3 text-xs text-fg-2">{capture.reason}</p>}
        {capable ? (
          <p id="lumy-capture-desc" className="mt-1 text-xs text-fg-2">
            Une seule image est prise. Tu choisis la fenêtre. Ce qu’elle montre est envoyé au
            modèle.
          </p>
        ) : (
          <p id="lumy-capture-desc" className="mt-1 text-xs text-fg-2">
            {SCREEN_CAPTURE_UNAVAILABLE} Tu peux fermer cette demande pour que Lumy continue sans
            image.
          </p>
        )}
        {currentError && (
          <p role="alert" className="mt-2 text-xs text-danger">
            {currentError}
          </p>
        )}
        <div className="mt-3 flex items-center justify-end gap-2">
          {capable ? (
            <>
              <Button variant="ghost" size="sm" onClick={refuse}>
                Refuser
              </Button>
              <Button size="sm" disabled={busy} onClick={() => void choose()}>
                Choisir quoi montrer
              </Button>
            </>
          ) : (
            <Button size="sm" onClick={closeUnavailable}>
              Fermer
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
