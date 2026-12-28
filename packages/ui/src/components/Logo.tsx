import { useId } from 'react';
import { cn } from '../cn';

/**
 * Marque Lumio : un « L » architectural abritant une source lumineuse nette.
 * Dessinée uniquement avec les tokens du thème, sans flou décoratif.
 */
export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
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
      </defs>
      <rect
        x="0.75"
        y="0.75"
        width="22.5"
        height="22.5"
        rx="6.5"
        style={{ fill: 'var(--color-panel-3)', stroke: 'var(--color-line-strong)' }}
        strokeWidth="1.2"
      />
      <path
        d="M7.5 6.2V16.8H16.8"
        fill="none"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ stroke: 'var(--color-fg)' }}
      />
      <circle cx="15" cy="9.2" r="4.8" fill={`url(#${id}-light)`} opacity="0.2" />
      <circle cx="15" cy="9.2" r="2.75" fill={`url(#${id}-light)`} />
    </svg>
  );
}

/** Logo Lumio : marque + nom. La taille du nom suit celle de la marque. */
export function Logo({ className, size = 24 }: { className?: string; size?: number }) {
  return (
    <span
      className={cn(
        'inline-flex items-center font-display font-bold tracking-[-0.03em] text-fg',
        className,
      )}
      style={{ gap: Math.round(size * 0.42), fontSize: Math.round(size * 0.8) }}
    >
      <LogoMark size={size} />
      <span>Lumio</span>
    </span>
  );
}
