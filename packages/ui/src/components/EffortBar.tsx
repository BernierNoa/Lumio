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
      className={cn('inline-flex items-center gap-2.5', disabled && 'opacity-60', className)}
      title={title}
    >
      <span id={id} className="text-xs text-fg-2">
        Effort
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
        className="group relative flex h-8 w-28 items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {/* Rail et partie remplie */}
        <span aria-hidden className="absolute inset-x-2 h-1 rounded-full bg-line-strong" />
        <span
          aria-hidden
          className="absolute left-2 h-1 rounded-full bg-gradient-to-r from-accent/50 to-accent transition-[width] duration-200"
          style={{ width: `calc((100% - 1rem) * ${index / last})` }}
        />
        {/* Crans cliquables */}
        {stops.map((s, i) => (
          <button
            key={s.value}
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label={s.label}
            title={s.label}
            data-stop={s.value}
            onClick={() => onChange(s.value)}
            className="absolute top-1/2 flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
            style={{ left: `calc(0.5rem + (100% - 1rem) * ${i / last})` }}
          >
            <span
              className={cn(
                'rounded-full border transition-all duration-200',
                i === index
                  ? 'size-3.5 border-accent bg-accent shadow-accent'
                  : i < index
                    ? 'size-2 border-accent bg-accent'
                    : 'size-2 border-line-strong bg-panel-3 group-hover:border-fg-2',
              )}
            />
          </button>
        ))}
      </div>
      <span className="min-w-[3.25rem] text-xs font-medium text-fg" aria-hidden>
        {current?.label}
      </span>
    </div>
  );
}
