import { useId, type KeyboardEvent } from 'react';
import { cn } from '../cn';

export interface EffortStop {
  value: string;
  /** Libellé complet (info-bulle et valeur annoncée). */
  label: string;
}

export interface EffortBarProps {
  stops: readonly EffortStop[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
  testId?: string;
  title?: string;
  className?: string;
}

/**
 * Barre d'effort de réflexion, de faible (gauche) à élevé (droite) : un clic sur un cran ou ← → pour choisir.
 * La partie remplie suit le niveau ; le libellé du niveau courant est affiché à droite.
 */
export function EffortBar({
  stops,
  value,
  onChange,
  disabled,
  ariaLabel = 'Effort de réflexion',
  testId,
  title,
  className,
}: EffortBarProps) {
  const id = useId();
  const index = Math.max(
    0,
    stops.findIndex((s) => s.value === value),
  );
  const current = stops[index];
  const last = Math.max(1, stops.length - 1);

  const move = (to: number) => {
    const next = stops[Math.min(stops.length - 1, Math.max(0, to))];
    if (next && next.value !== value) onChange(next.value);
  };

  const onKey = (e: KeyboardEvent) => {
    if (disabled) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') move(index + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') move(index - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(stops.length - 1);
    else return;
    e.preventDefault();
  };

  return (
    <div
      className={cn(
        'inline-flex h-7 items-center gap-1.5 rounded-lg border border-transparent px-1.5 transition hover:bg-panel-3/70',
        disabled && 'opacity-50',
        className,
      )}
      title={title ?? `${ariaLabel} : ${current?.label ?? ''}`}
    >
      <span id={id} className="sr-only">
        {ariaLabel}
      </span>
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-labelledby={id}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={stops.length - 1}
        aria-valuenow={index}
        aria-valuetext={current?.label}
        aria-disabled={disabled || undefined}
        data-testid={testId}
        data-value={value}
        onKeyDown={onKey}
        className="group flex h-5 items-end gap-[3px] rounded px-0.5 py-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {stops.map((s, i) => {
          const filled = i <= index;
          const pct = stops.length <= 1 ? 100 : 38 + Math.round((i / last) * 62);
          return (
            <button
              key={s.value}
              type="button"
              tabIndex={-1}
              disabled={disabled}
              aria-label={s.label}
              title={s.label}
              data-stop={s.value}
              onClick={() => onChange(s.value)}
              className="flex h-full items-end px-[1px] focus:outline-none"
            >
              <span
                className={cn(
                  'w-[3.5px] rounded-full transition-all duration-150',
                  filled
                    ? 'bg-accent'
                    : 'bg-line-strong/80 group-hover:bg-fg-2/60',
                )}
                style={{ height: `${pct}%` }}
              />
            </button>
          );
        })}
      </div>
      <span className="text-[11px] font-medium text-fg-2" aria-hidden>
        {current?.label}
      </span>
    </div>
  );
}
