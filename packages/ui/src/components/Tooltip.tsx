import { cloneElement, useId, useState, type ReactElement } from 'react';

export interface TooltipProps {
  content: string;
  children: ReactElement<Record<string, unknown>>;
  /** Côté d'affichage (dessous par défaut ; à droite pour un rail de navigation). */
  side?: 'bottom' | 'right';
  className?: string;
}

/** Info-bulle au survol et au focus clavier ; `Échap` la ferme. */
export function Tooltip({ content, children, side = 'bottom', className }: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span
      className={`relative inline-flex ${className ?? ''}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
    >
      {cloneElement(children, { 'aria-describedby': open ? id : undefined })}
      {open && (
        <span
          role="tooltip"
          id={id}
          className={`pointer-events-none absolute z-50 whitespace-nowrap rounded-lg border border-line-strong/90 bg-panel-3 px-2.5 py-1 text-[11px] font-medium text-fg shadow-[var(--shadow-pop)] ${
            side === 'right'
              ? 'top-1/2 left-full ml-2.5 -translate-y-1/2'
              : 'top-full left-1/2 mt-2 -translate-x-1/2'
          }`}
        >
          {content}
        </span>
      )}
    </span>
  );
}
