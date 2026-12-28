import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn';

export interface TabItem {
  id: string;
  label: string;
  /** Libellé court affiché sur mobile (< 640 px) si renseigné. */
  shortLabel?: string;
  icon?: ReactNode;
  /** Compteur compact affiché en pastille à droite du libellé. */
  badge?: number;
  /** Couleur de la pastille ('neutral' | 'accent' | 'warn'). */
  badgeTone?: 'neutral' | 'accent' | 'warn';
  testId?: string;
}

export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
  className?: string;
}

const badgeToneClass: Record<NonNullable<TabItem['badgeTone']>, string> = {
  neutral: 'bg-panel-2 text-fg-2',
  accent: 'bg-accent/20 text-accent',
  warn: 'bg-warn/20 text-warn',
};

/** Contrôle segmenté accessible : flèches ←/→, Début/Fin, `roving tabindex`. */
export function Tabs({ items, value, onChange, label = 'Onglets', className }: TabsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  function onKey(e: KeyboardEvent, index: number) {
    const last = items.length - 1;
    const next =
      e.key === 'ArrowRight'
        ? (index + 1) % items.length
        : e.key === 'ArrowLeft'
          ? (index - 1 + items.length) % items.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    const item = items[next];
    if (item) onChange(item.id);
    refs.current[next]?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn(
        'inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[11px] border border-line/85 bg-panel-2/95 p-[3px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className,
      )}
    >
      {items.map((item, i) => {
        const selected = item.id === value;
        const showBadge = item.badge !== undefined && item.badge > 0;
        return (
          <button
            key={item.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            type="button"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            data-testid={item.testId}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={cn(
              'inline-flex h-7.5 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 text-xs font-medium transition-all max-md:h-9 max-md:px-3 [&_svg]:size-3.5',
              selected
                ? 'bg-panel-3 text-fg shadow-xs ring-1 ring-inset ring-line-strong/70'
                : 'text-fg-2 hover:bg-panel-3/45 hover:text-fg',
            )}
          >
            {item.icon}
            {item.shortLabel !== undefined ? (
              <>
                <span className="max-sm:hidden">{item.label}</span>
                <span className="sm:hidden">{item.shortLabel}</span>
              </>
            ) : (
              item.label
            )}
            {showBadge ? (
              <span
                className={cn(
                  'rounded-full px-1.5 py-px text-[10px] leading-4 font-semibold tabular-nums',
                  badgeToneClass[item.badgeTone ?? 'neutral'],
                )}
              >
                {item.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
