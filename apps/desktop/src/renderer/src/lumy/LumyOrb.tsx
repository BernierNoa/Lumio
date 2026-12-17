import type { LumyOrbStyle, LumyStatusSummary } from '@lumio/protocol';
import { useId } from 'react';

type OrbSize = 'xs' | 'sm' | 'md' | 'lg';

const SIZE: Record<OrbSize, { box: string; dot: string }> = {
  xs: { box: 'size-6', dot: 'size-1.5' },
  sm: { box: 'size-8', dot: 'size-2' },
  md: { box: 'size-11', dot: 'size-2.5' },
  lg: { box: 'size-20', dot: 'size-3.5' },
};

const TONE: Record<LumyStatusSummary, { text: string; dot: string; label: string }> = {
  idle: { text: 'text-accent', dot: 'bg-ok', label: 'En veille' },
  working: { text: 'text-accent', dot: 'bg-accent', label: 'En action' },
  waiting_approval: { text: 'text-warn', dot: 'bg-warn', label: 'Validation requise' },
};

function Shape({ style, working, uid }: { style: LumyOrbStyle; working: boolean; uid: string }) {
  switch (style) {
    case 'spark':
      return (
        <g>
          <defs>
            <linearGradient id={`${uid}-spark-outer`} x1="20%" y1="10%" x2="80%" y2="90%">
              <stop offset="0%" stopColor="var(--color-fg)" stopOpacity="0.6" />
              <stop offset="45%" stopColor="currentColor" stopOpacity="0.95" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.65" />
            </linearGradient>
            <radialGradient id={`${uid}-spark-core`} cx="50%" cy="45%" r="55%">
              <stop offset="0%" stopColor="var(--color-fg)" stopOpacity="0.95" />
              <stop offset="55%" stopColor="currentColor" stopOpacity="0.55" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.15" />
            </radialGradient>
          </defs>
          <path
            d="M12 1.5c.7 6.3 3.2 9.8 10.5 10.5-7.3.7-9.8 4.2-10.5 10.5-.7-6.3-3.2-9.8-10.5-10.5C8.8 11.3 11.3 7.8 12 1.5Z"
            fill={`url(#${uid}-spark-outer)`}
            stroke="currentColor"
            strokeOpacity="0.35"
            strokeWidth="0.5"
          />
          <path
            d="M12 6.8c.32 3.1 1.55 4.88 5.2 5.2-3.65.32-4.88 2.1-5.2 5.2-.32-3.1-1.55-4.88-5.2-5.2 3.65-.32 4.88-2.1 5.2-5.2Z"
            fill={`url(#${uid}-spark-core)`}
          />
          <circle cx="12" cy="12" r="1.35" fill="var(--color-fg)" fillOpacity="0.85" />
        </g>
      );
    case 'prism':
      return (
        <g strokeLinejoin="round">
          <defs>
            <linearGradient id={`${uid}-prism-left`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--color-fg)" stopOpacity="0.55" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.35" />
            </linearGradient>
            <linearGradient id={`${uid}-prism-right`} x1="100%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.72" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.22" />
            </linearGradient>
            <linearGradient id={`${uid}-prism-core`} x1="50%" y1="0%" x2="50%" y2="100%">
              <stop offset="0%" stopColor="var(--color-fg)" stopOpacity="0.78" />
              <stop offset="50%" stopColor="currentColor" stopOpacity="0.85" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.45" />
            </linearGradient>
          </defs>
          <path d="M12 2 3 10l5 0 4-8Z" fill={`url(#${uid}-prism-left)`} />
          <path d="M12 2 21 10l-5 0-4-8Z" fill={`url(#${uid}-prism-right)`} />
          <path d="M3 10 12 22 8 10Z" fill={`url(#${uid}-prism-right)`} fillOpacity="0.7" />
          <path d="M21 10 12 22 16 10Z" fill={`url(#${uid}-prism-left)`} fillOpacity="0.85" />
          <path d="M12 2 16 10 12 22 8 10Z" fill={`url(#${uid}-prism-core)`} />
          <path
            d="M3 10h18M12 2 8 10l4 12 4-12-4-8Z"
            fill="none"
            stroke="var(--color-fg)"
            strokeOpacity="0.38"
            strokeWidth="0.75"
          />
          <path
            d="M12 2 21 10 12 22 3 10Z"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.85"
            strokeWidth="1.15"
          />
        </g>
      );
    case 'halo':
      return (
        <g fill="none" stroke="currentColor">
          <defs>
            <linearGradient id={`${uid}-halo-ring`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--color-fg)" stopOpacity="0.7" />
              <stop offset="50%" stopColor="currentColor" stopOpacity="0.95" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.35" />
            </linearGradient>
            <radialGradient id={`${uid}-halo-core`} cx="36%" cy="34%" r="68%">
              <stop offset="0%" stopColor="var(--color-fg)" stopOpacity="0.9" />
              <stop offset="55%" stopColor="currentColor" stopOpacity="0.95" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.65" />
            </radialGradient>
          </defs>
          <g className={working ? 'origin-center lumy-orbit' : undefined}>
            <ellipse
              cx="12"
              cy="12"
              rx="10"
              ry="4"
              stroke={`url(#${uid}-halo-ring)`}
              strokeWidth="1.35"
              transform="rotate(-30 12 12)"
            />
            <circle cx="20.6" cy="7" r="1.4" fill="var(--color-fg)" fillOpacity="0.9" stroke="none" />
          </g>
          <ellipse
            cx="12"
            cy="12"
            rx="10"
            ry="4"
            strokeWidth="1"
            strokeOpacity="0.38"
            transform="rotate(30 12 12)"
          />
          <circle cx="12" cy="12" r="3.8" fill={`url(#${uid}-halo-core)`} stroke="none" />
          <circle cx="10.9" cy="10.8" r="1.15" fill="var(--color-fg)" fillOpacity="0.75" stroke="none" />
        </g>
      );
    case 'orb':
    default:
      return (
        <g>
          <defs>
            <radialGradient id={`${uid}-orb-aura`} cx="45%" cy="40%" r="60%">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.35" />
              <stop offset="65%" stopColor="currentColor" stopOpacity="0.14" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
            </radialGradient>
            <radialGradient id={`${uid}-orb-mid`} cx="36%" cy="32%" r="68%">
              <stop offset="0%" stopColor="var(--color-fg)" stopOpacity="0.28" />
              <stop offset="55%" stopColor="currentColor" stopOpacity="0.45" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.18" />
            </radialGradient>
            <radialGradient id={`${uid}-orb-core`} cx="34%" cy="30%" r="70%">
              <stop offset="0%" stopColor="var(--color-fg)" stopOpacity="0.88" />
              <stop offset="52%" stopColor="currentColor" stopOpacity="0.95" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.68" />
            </radialGradient>
          </defs>
          <circle cx="12" cy="12" r="10.6" fill={`url(#${uid}-orb-aura)`} />
          <circle cx="12" cy="12" r="8.2" fill={`url(#${uid}-orb-mid)`} />
          <circle cx="12" cy="12" r="5.6" fill={`url(#${uid}-orb-core)`} />
          <ellipse
            cx="9.6"
            cy="9.2"
            rx="2.3"
            ry="1.5"
            fill="var(--color-fg)"
            fillOpacity="0.65"
            transform="rotate(-30 9.6 9.2)"
          />
        </g>
      );
  }
}

/** Identité visuelle animée de Lumy : 4 styles, état vivant (veille, action, validation requise). */
export function LumyOrb({
  style,
  status,
  size = 'md',
  showDot = true,
}: {
  style: LumyOrbStyle;
  status: LumyStatusSummary;
  size?: OrbSize;
  showDot?: boolean;
}) {
  const uid = useId();
  const tone = TONE[status];
  const dims = SIZE[size];
  const working = status === 'working';
  const waiting = status === 'waiting_approval';
  return (
    <span
      role="img"
      aria-label={`Lumy — ${tone.label}`}
      data-testid="lumy-orb"
      data-status={status}
      className={`relative inline-grid shrink-0 place-items-center ${dims.box} ${tone.text}`}
    >
      <span
        aria-hidden
        className={`lumy-breathe absolute inset-[-12%] rounded-full bg-current blur-md ${
          working
            ? 'opacity-45 [animation-duration:1.8s]'
            : waiting
              ? 'opacity-35 [animation-duration:2.4s]'
              : 'opacity-20 [animation-duration:4s]'
        }`}
      />
      {(working || waiting) && (
        <span
          aria-hidden
          className="lumy-breathe absolute inset-0 rounded-full border border-current/35 [animation-duration:2.2s]"
        />
      )}
      <svg
        viewBox="0 0 24 24"
        aria-hidden
        className={`relative size-full ${
          working && style === 'spark'
            ? 'origin-center lumy-orbit'
            : working && style !== 'halo'
              ? 'lumy-breathe [animation-duration:1.8s]'
              : ''
        }`}
      >
        <Shape style={style} working={working} uid={uid} />
      </svg>
      {showDot && (
        <span
          aria-hidden
          className={`absolute right-0 bottom-0 rounded-full border-2 border-panel ${dims.dot} ${tone.dot} ${
            working || waiting ? 'lumy-breathe [animation-duration:1.8s]' : ''
          }`}
        />
      )}
    </span>
  );
}

export const LUMY_STATUS_LABEL: Record<LumyStatusSummary, string> = {
  idle: TONE.idle.label,
  working: TONE.working.label,
  waiting_approval: TONE.waiting_approval.label,
};
