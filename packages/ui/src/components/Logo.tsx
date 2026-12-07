import { useId } from 'react';
import { cn } from '../cn';

/**
 * Marque Lumio : un « L » qui tient une source de lumière. Dessinée avec les tokens du thème (surface, trait, texte)
 * et le dégradé de marque pour la lumière (un des deux seuls endroits où il est autorisé), elle suit chaque thème.
 * Même géométrie que l'icône de l'application (`apps/desktop/build/icon.svg`).
 */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  // Les identifiants de `useId` contiennent des caractères mal acceptés dans `url(#…)`.
  const id = `lumio-logo-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={cn('block shrink-0', className)}
    >
      <defs>
        <linearGradient id={`${id}-light`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--color-chat-btn)' }} />
          <stop offset="1" style={{ stopColor: 'var(--color-code-btn)' }} />
        </linearGradient>
        <filter id={`${id}-glow`} x="-1" y="-1" width="3" height="3">
          <feGaussianBlur stdDeviation="1.3" />
        </filter>
      </defs>
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="23"
        rx="6.5"
        style={{ fill: 'var(--color-panel-3)', stroke: 'var(--color-line-strong)' }}
      />
      <path
        d="M7.5 6V17H17"
        fill="none"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ stroke: 'var(--color-fg)' }}
      />
      <circle
        cx="14.8"
        cy="9.4"
        r="5"
        fill={`url(#${id}-light)`}
        opacity="0.45"
        filter={`url(#${id}-glow)`}
      />
      <circle cx="14.8" cy="9.4" r="3" fill={`url(#${id}-light)`} />
    </svg>
  );
}

/** Logo Lumio : marque + nom. La taille du nom suit celle de la marque. */
export function Logo({ className, size = 24 }: { className?: string; size?: number }) {
  return (
    <span
      className={cn('inline-flex items-center font-semibold tracking-tight text-fg', className)}
      style={{ gap: Math.round(size * 0.42), fontSize: Math.round(size * 0.75) }}
    >
      <LogoMark size={size} />
      <span>Lumio</span>
    </span>
  );
}
