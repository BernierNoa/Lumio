import type { LumyOrbStyle, LumyStatusSummary } from '@lumio/protocol';

type OrbSize = 'sm' | 'md' | 'lg';

const SIZE: Record<OrbSize, { box: string; dot: string }> = {
  sm: { box: 'size-8', dot: 'size-2' },
  md: { box: 'size-11', dot: 'size-2.5' },
  lg: { box: 'size-20', dot: 'size-3.5' },
};

const TONE: Record<LumyStatusSummary, { text: string; dot: string; label: string }> = {
  idle: { text: 'text-accent', dot: 'bg-ok', label: 'En veille' },
  working: { text: 'text-accent', dot: 'bg-accent', label: 'En action' },
  waiting_approval: { text: 'text-warn', dot: 'bg-warn', label: 'Validation requise' },
};

function Shape({ style, working }: { style: LumyOrbStyle; working: boolean }) {
  switch (style) {
    case 'spark':
      return (
        <g>
          <path
            d="M12 1.5c.7 6.3 3.2 9.8 10.5 10.5-7.3.7-9.8 4.2-10.5 10.5-.7-6.3-3.2-9.8-10.5-10.5C8.8 11.3 11.3 7.8 12 1.5Z"
            fill="currentColor"
            fillOpacity="0.85"
          />
          <path
            d="M12 7c.3 3 1.5 4.7 5 5-3.5.3-4.7 2-5 5-.3-3-1.5-4.7-5-5 3.5-.3 4.7-2 5-5Z"
            className="fill-fg"
            fillOpacity="0.7"
          />
        </g>
      );
    case 'prism':
      return (
        <g strokeLinejoin="round">
          <path d="M12 2 21 10 12 22 3 10Z" fill="currentColor" fillOpacity="0.28" />
          <path d="M12 2 16 10 12 22 8 10Z" fill="currentColor" fillOpacity="0.55" />
          <path
            d="M3 10h18M12 2 8 10l4 12 4-12-4-8Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="0.9"
          />
          <path d="M12 2 21 10 12 22 3 10Z" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M8 10 12 2l4 8Z" className="fill-fg" fillOpacity="0.4" />
        </g>
      );
    case 'halo':
      return (
        <g fill="none" stroke="currentColor">
          <g className={working ? 'origin-center animate-spin [animation-duration:6s]' : undefined}>
            <ellipse
              cx="12"
              cy="12"
              rx="10"
              ry="4"
              strokeWidth="1.3"
              strokeOpacity="0.85"
              transform="rotate(-30 12 12)"
            />
            <circle cx="20.6" cy="7" r="1.3" fill="currentColor" stroke="none" />
          </g>
          <ellipse
            cx="12"
            cy="12"
            rx="10"
            ry="4"
            strokeWidth="1"
            strokeOpacity="0.4"
            transform="rotate(30 12 12)"
          />
          <circle cx="12" cy="12" r="3.6" fill="currentColor" stroke="none" fillOpacity="0.9" />
          <circle cx="11" cy="11" r="1.2" className="fill-fg" stroke="none" fillOpacity="0.7" />
        </g>
      );
    case 'orb':
    default:
      return (
        <g>
          <circle cx="12" cy="12" r="10.5" fill="currentColor" fillOpacity="0.18" />
          <circle cx="12" cy="12" r="8" fill="currentColor" fillOpacity="0.4" />
          <circle cx="12" cy="12" r="5.4" fill="currentColor" fillOpacity="0.85" />
          <ellipse
            cx="9.8"
            cy="9.6"
            rx="2.4"
            ry="1.7"
            className="fill-fg"
            fillOpacity="0.55"
            transform="rotate(-30 9.8 9.6)"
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
}: {
  style: LumyOrbStyle;
  status: LumyStatusSummary;
  size?: OrbSize;
}) {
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
        className={`absolute inset-[-12%] rounded-full bg-current blur-md ${
          working ? 'animate-pulse opacity-35' : waiting ? 'animate-pulse opacity-30' : 'opacity-15'
        }`}
      />
      {(working || waiting) && (
        <span
          aria-hidden
          className="absolute inset-0 animate-ping rounded-full border border-current opacity-30 [animation-duration:2.2s]"
        />
      )}
      <svg
        viewBox="0 0 24 24"
        aria-hidden
        className={`relative size-full ${working && style !== 'halo' ? 'animate-pulse [animation-duration:1.8s]' : ''} ${
          style === 'spark' && working ? 'origin-center animate-spin [animation-duration:8s]' : ''
        }`}
      >
        <Shape style={style} working={working} />
      </svg>
      <span
        aria-hidden
        className={`absolute right-0 bottom-0 rounded-full border-2 border-panel ${dims.dot} ${tone.dot} ${
          working || waiting ? 'animate-pulse' : ''
        }`}
      />
    </span>
  );
}

export const LUMY_STATUS_LABEL: Record<LumyStatusSummary, string> = {
  idle: TONE.idle.label,
  working: TONE.working.label,
  waiting_approval: TONE.waiting_approval.label,
};
