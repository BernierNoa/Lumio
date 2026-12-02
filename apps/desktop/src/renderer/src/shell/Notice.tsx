import { useState, type ReactNode } from 'react';
import { IconClose } from './icons';

const key = (id: string) => `lumio.notice.${id}`;

function isDismissed(id: string): boolean {
  try {
    return window.localStorage.getItem(key(id)) === '1';
  } catch {
    return false;
  }
}

/** Bandeau d'information fermable ; une fois fermé, il ne revient plus (mémorisé par `id`). */
export function DismissibleNotice({
  id,
  testId,
  children,
}: {
  id: string;
  testId: string;
  children: ReactNode;
}) {
  const [hidden, setHidden] = useState(() => isDismissed(id));
  if (hidden) return null;
  return (
    <div
      role="note"
      data-testid={testId}
      className="flex items-center gap-2 border-b border-warn/30 bg-warn/10 px-4 py-1.5 text-xs text-warn"
    >
      <span className="min-w-0 flex-1">{children}</span>
      <button
        type="button"
        aria-label="Masquer l’avertissement"
        title="Masquer l’avertissement"
        data-testid={`${testId}-close`}
        onClick={() => {
          try {
            window.localStorage.setItem(key(id), '1');
          } catch {
            /* stockage indisponible : masqué pour cette fois */
          }
          setHidden(true);
        }}
        className="shrink-0 rounded p-0.5 hover:bg-warn/20 [&_svg]:size-3.5"
      >
        <IconClose />
      </button>
    </div>
  );
}
