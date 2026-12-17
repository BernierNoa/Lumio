import { Button } from '@lumio/ui';
import { useEffect, useRef } from 'react';

/** Confirmation modale accessible (focus sur « Annuler », Échap ferme). */
export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="cd-title"
        aria-describedby="cd-desc"
        className="w-full max-w-sm rounded-2xl border border-line-strong bg-panel lumio-pop p-5 shadow-[var(--shadow-pop)]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="cd-title" className="text-base font-semibold">
          {title}
        </h2>
        <p id="cd-desc" className="mt-2 text-sm text-fg-2">
          {text}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button ref={cancelRef} variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
          <Button onClick={onConfirm} className="bg-danger! text-ink" data-testid="confirm-action">
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
