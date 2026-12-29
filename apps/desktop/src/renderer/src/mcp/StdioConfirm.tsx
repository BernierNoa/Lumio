import { Button } from '@lumio/ui';
import { useEffect, useRef } from 'react';

/**
 * Confirmation avant d'enregistrer un serveur stdio : il lancera un programme sur cette machine, avec tes droits.
 * La commande exacte (celle qui sera exécutée, `cmd /c …` sous Windows) est affichée telle quelle.
 */
export function StdioConfirm({
  command,
  onCancel,
  onConfirm,
}: {
  command: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="sc-title"
        aria-describedby="sc-desc"
        data-testid="stdio-confirm"
        className="w-full max-w-lg rounded-2xl border border-line-strong bg-panel lumio-pop p-5 shadow-[var(--shadow-pop)] max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:lumy-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="sc-title" className="text-base font-semibold">
          Exécuter cette commande sur ta machine ?
        </h2>
        <p id="sc-desc" className="mt-2 text-sm text-fg-2">
          Un serveur MCP « stdio » est un programme lancé avec tes droits, à chaque test et à chaque
          session qui l’utilise. N’ajoute que des commandes que tu comprends et dont tu as
          confiance.
        </p>
        <pre
          data-testid="stdio-command"
          className="mt-3 max-h-40 overflow-auto rounded-lg border border-line bg-panel-2 p-3 font-mono text-xs break-all whitespace-pre-wrap text-fg"
        >
          {command}
        </pre>
        <div className="mt-5 flex justify-end gap-2">
          <Button ref={cancel} variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
          <Button onClick={onConfirm} data-testid="stdio-confirm-ok">
            Ajouter et autoriser cette commande
          </Button>
        </div>
      </div>
    </div>
  );
}
