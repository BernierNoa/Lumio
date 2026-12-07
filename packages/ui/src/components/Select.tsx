import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../cn';

export interface SelectOption {
  value: string;
  label: string;
  /** Précision affichée en retrait (par défaut : le texte entre parenthèses final du libellé). */
  hint?: string;
  disabled?: boolean;
}

export interface SelectProps {
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  title?: string;
  testId?: string;
  /** Pastille ou icône avant le libellé du bouton. */
  leading?: ReactNode;
  /** Ouverture de la liste (vers le haut pour un champ en bas de fenêtre). */
  placement?: 'bottom' | 'top';
  /** Alignement de la liste sur le bord du bouton. */
  align?: 'left' | 'right';
  className?: string;
}

/** « Gemini 4 Neon (Medium) » → nom + précision ; sans parenthèses, libellé seul. */
function split(o: SelectOption): { name: string; hint?: string } {
  if (o.hint !== undefined) return { name: o.label, hint: o.hint };
  const m = /^(.*\S)\s+\(([^()]+)\)$/.exec(o.label);
  return m ? { name: m[1] ?? o.label, hint: m[2] } : { name: o.label };
}

interface Pos {
  minWidth: number;
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

/**
 * Liste déroulante aux couleurs de l'app (la liste native ignore le thème sous Windows). Clavier : ↑ ↓ Début Fin,
 * Entrée/Espace choisit, Échap ferme, une lettre saute à l'option correspondante.
 */
export function Select({
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
  title,
  testId,
  leading,
  placement = 'bottom',
  align = 'left',
  className,
}: SelectProps) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<Pos | null>(null);
  const selected = options.find((o) => o.value === value);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    setPos(null);
    if (refocus) btn.current?.focus();
  }, []);

  const openList = () => {
    if (disabled) return;
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  };

  const choose = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    if (o.value !== value) onChange(o.value);
    close(true);
  };

  // Position fixe : la liste n'est pas coupée par un parent en `overflow: hidden`.
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const gap = 6;
    setPos({
      minWidth: r.width,
      ...(align === 'right' ? { right: window.innerWidth - r.right } : { left: r.left }),
      ...(placement === 'top'
        ? { bottom: window.innerHeight - r.top + gap }
        : { top: r.bottom + gap }),
    });
  }, [open, placement, align]);

  // Recadre horizontalement si le menu déborde de l'écran (ex. align="right" à gauche d'un téléphone).
  useLayoutEffect(() => {
    if (!open || !pos || !list.current) return;
    const margin = 8;
    const lr = list.current.getBoundingClientRect();
    if (lr.width === 0) return;
    const clampLeft =
      lr.left < margin
        ? margin
        : lr.right > window.innerWidth - margin
          ? Math.max(margin, window.innerWidth - margin - lr.width)
          : null;
    if (clampLeft !== null && (pos.left !== clampLeft || pos.right !== undefined)) {
      setPos((p) => {
        if (!p) return p;
        const next: Pos = { minWidth: p.minWidth, left: clampLeft };
        if (p.top !== undefined) next.top = p.top;
        if (p.bottom !== undefined) next.bottom = p.bottom;
        return next;
      });
    }
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!btn.current?.contains(t) && !list.current?.contains(t)) close(false);
    };
    const dismiss = () => close(false);
    document.addEventListener('mousedown', away);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [open, close]);

  useEffect(() => {
    if (open && pos) list.current?.focus();
  }, [open, pos]);

  useEffect(() => {
    (list.current?.children[active] as HTMLElement | undefined)?.scrollIntoView?.({
      block: 'nearest',
    });
  }, [active, open, pos]);

  /** Prochaine option activable depuis `from` dans le sens `step` (boucle). */
  const step = (from: number, dir: 1 | -1): number => {
    const n = options.length;
    for (let k = 1; k <= n; k++) {
      const i = (((from + dir * k) % n) + n) % n;
      if (!options[i]?.disabled) return i;
    }
    return from;
  };

  const onListKey = (e: KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActive((a) => step(a, 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActive((a) => step(a, -1));
        break;
      case 'Home':
        e.preventDefault();
        setActive(step(-1, 1));
        break;
      case 'End':
        e.preventDefault();
        setActive(step(options.length, -1));
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        choose(active);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        close(true);
        break;
      case 'Tab':
        close(false);
        break;
      default:
        if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const k = e.key.toLowerCase();
          const starts = (o: SelectOption) => !o.disabled && o.label.toLowerCase().startsWith(k);
          const after = options.findIndex((o, idx) => idx > active && starts(o));
          const j = after >= 0 ? after : options.findIndex(starts);
          if (j >= 0) setActive(j);
        }
    }
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        data-testid={testId}
        data-value={value}
        disabled={disabled}
        title={title}
        onClick={() => (open ? close(false) : openList())}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            openList();
          }
        }}
        className={cn(
          'inline-flex h-8 max-w-full items-center gap-2 rounded-lg border border-line bg-panel-2 px-2.5 text-sm text-fg transition',
          'hover:border-line-strong hover:bg-panel-3 focus-visible:border-accent disabled:cursor-not-allowed disabled:opacity-60',
          open && 'border-accent bg-panel-3 shadow-accent',
          className,
        )}
      >
        {leading}
        <span className="truncate">{selected?.label ?? '—'}</span>
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className={cn('size-3.5 shrink-0 text-fg-2 transition-transform', open && 'rotate-180')}
        >
          <path
            d="m4 6 4 4 4-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open &&
        pos &&
        createPortal(
          <ul
            ref={list}
            id={id}
            role="listbox"
            aria-label={ariaLabel}
            tabIndex={-1}
            aria-activedescendant={`${id}-${active}`}
            onKeyDown={onListKey}
            style={{ position: 'fixed', zIndex: 80, ...pos }}
            className="max-h-72 w-max max-w-[min(90vw,28rem)] overflow-y-auto rounded-xl border border-line-strong bg-panel-3 p-1 shadow-[var(--shadow-pop)] outline-none"
          >
            {options.map((o, i) => {
              const { name, hint } = split(o);
              const isSel = o.value === value;
              return (
                <li
                  key={o.value}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={isSel}
                  aria-disabled={o.disabled || undefined}
                  data-value={o.value}
                  onMouseEnter={() => !o.disabled && setActive(i)}
                  onClick={() => choose(i)}
                  className={cn(
                    'flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-fg',
                    i === active && 'bg-accent/15',
                    o.disabled && 'cursor-not-allowed opacity-45',
                  )}
                >
                  <svg
                    aria-hidden
                    viewBox="0 0 16 16"
                    className={cn('size-3.5 shrink-0 text-accent', !isSel && 'invisible')}
                  >
                    <path
                      d="m3.5 8.5 3 3 6-7"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <span className="flex-1 whitespace-nowrap">{name}</span>
                  {hint && (
                    <span className="rounded-md border border-line bg-panel-2 px-1.5 py-px text-[11px] text-fg-2">
                      {hint}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </>
  );
}
