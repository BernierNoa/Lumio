import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../cn';

export type SelectHintTone = 'default' | 'accent' | 'ok' | 'warn';

export interface SelectOption {
  value: string;
  label: string;
  /** Précision affichée en retrait (par défaut : le texte entre parenthèses final du libellé). */
  hint?: string;
  /** Couleur sémantique de la pastille `hint` (utilise les tokens Tailwind du thème). */
  hintTone?: SelectHintTone;
  /** Groupe visuel (en-tête de section dans la liste déroulante). */
  group?: string;
  /** Logo ou icône devant le libellé (aussi repris sur le bouton, sauf si `leading` est fourni). */
  icon?: ReactNode;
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
  /** Active un champ de recherche dans le menu (activé automatiquement au-delà de 10 options). */
  searchable?: boolean;
  /** Texte indicatif du champ de recherche. */
  searchPlaceholder?: string;
  /** Style visuel : `default` (bordure discrète) ou `ghost` (sans bordure, idéal dans les barres compactes). */
  variant?: 'default' | 'ghost';
  className?: string;
}

const HINT_TONE_CLASS: Record<SelectHintTone, string> = {
  default: 'border-line bg-panel-2 text-fg-2',
  accent: 'border-accent/35 bg-accent/15 text-accent',
  ok: 'border-ok/35 bg-ok/15 text-ok',
  warn: 'border-warn/35 bg-warn/15 text-warn',
};

/** « Gemini 4 Neon (Medium) » → nom + précision ; sans parenthèses, libellé seul. */
function split(o: SelectOption): { name: string; hint?: string } {
  if (o.hint !== undefined) return { name: o.label, hint: o.hint };
  const m = /^(.*\S)\s+\(([^()]+)\)$/.exec(o.label);
  return m ? { name: m[1] ?? o.label, hint: m[2] } : { name: o.label };
}

function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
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
 * Entrée/Espace choisit, Échap ferme, recherche intégrée pour les longues listes ou saut par lettre.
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
  searchable,
  searchPlaceholder = 'Rechercher…',
  variant = 'default',
  className,
}: SelectProps) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<Pos | null>(null);
  const selected = options.find((o) => o.value === value);
  const showSearch = searchable ?? options.length > 10;
  const hasGroups = useMemo(() => options.some((o) => Boolean(o.group)), [options]);

  const filtered = useMemo(() => {
    const q = normalizeText(query.trim());
    if (!q) return options;
    return options.filter((o) => {
      const hay = normalizeText(`${o.label} ${o.hint ?? ''} ${o.group ?? ''} ${o.value}`);
      return hay.includes(q);
    });
  }, [options, query]);

  const groupCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of filtered) {
      if (!o.group) continue;
      counts.set(o.group, (counts.get(o.group) ?? 0) + 1);
    }
    return counts;
  }, [filtered]);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    setPos(null);
    setQuery('');
    if (refocus) btn.current?.focus();
  }, []);

  const openList = () => {
    if (disabled) return;
    setQuery('');
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  };

  const choose = (i: number) => {
    const o = filtered[i];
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
      minWidth: Math.max(r.width, showSearch || hasGroups ? 236 : 0),
      ...(align === 'right' ? { right: window.innerWidth - r.right } : { left: r.left }),
      ...(placement === 'top'
        ? { bottom: window.innerHeight - r.top + gap }
        : { top: r.bottom + gap }),
    });
  }, [open, placement, align, showSearch, hasGroups]);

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
    if (!open || !pos) return;
    if (showSearch) searchRef.current?.focus();
    else list.current?.focus();
  }, [open, pos, showSearch]);

  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>(`[data-option-index="${active}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open, pos, filtered.length]);

  /** Prochaine option activable depuis `from` dans le sens `step` (boucle). */
  const step = (from: number, dir: 1 | -1): number => {
    const n = filtered.length;
    if (n === 0) return 0;
    for (let k = 1; k <= n; k++) {
      const i = (((from + dir * k) % n) + n) % n;
      if (!filtered[i]?.disabled) return i;
    }
    return from;
  };

  const onListKey = (e: KeyboardEvent, fromSearch = false) => {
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
        if (!fromSearch) {
          e.preventDefault();
          setActive(step(-1, 1));
        }
        break;
      case 'End':
        if (!fromSearch) {
          e.preventDefault();
          setActive(step(filtered.length, -1));
        }
        break;
      case 'Enter':
        e.preventDefault();
        choose(active);
        break;
      case ' ':
        if (!fromSearch) {
          e.preventDefault();
          choose(active);
        }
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
        if (!fromSearch && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const k = e.key.toLowerCase();
          const starts = (o: SelectOption) => !o.disabled && o.label.toLowerCase().startsWith(k);
          const after = filtered.findIndex((o, idx) => idx > active && starts(o));
          const j = after >= 0 ? after : filtered.findIndex(starts);
          if (j >= 0) setActive(j);
        }
    }
  };

  const activeIndex = filtered.length === 0 ? 0 : Math.min(active, filtered.length - 1);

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
          'inline-flex h-8 max-w-full items-center gap-1.5 rounded-lg border px-2.5 text-sm text-fg transition',
          variant === 'ghost'
            ? 'h-7 border-transparent bg-transparent px-2 text-xs text-fg-2 hover:bg-panel-3/80 hover:text-fg focus-visible:border-accent disabled:cursor-not-allowed disabled:opacity-55 max-md:min-h-9'
            : 'border-line/80 bg-panel-2/90 hover:border-line-strong hover:bg-panel-3 focus-visible:border-accent disabled:cursor-not-allowed disabled:opacity-60 max-md:min-h-10',
          open &&
            (variant === 'ghost'
              ? 'bg-panel-3 text-fg'
              : 'border-accent bg-panel-3 shadow-accent'),
          className,
        )}
      >
        {leading ?? selected?.icon}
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
          <div
            ref={list}
            id={id}
            role="listbox"
            aria-label={ariaLabel}
            tabIndex={showSearch ? undefined : -1}
            aria-activedescendant={filtered.length > 0 ? `${id}-${activeIndex}` : undefined}
            onKeyDown={showSearch ? undefined : (e) => onListKey(e, false)}
            style={{ position: 'fixed', zIndex: 80, ...pos }}
            className="flex w-max max-w-[min(90vw,26rem)] flex-col overflow-hidden rounded-xl border border-line-strong/90 bg-panel shadow-[var(--shadow-pop)] outline-none"
          >
            {showSearch && (
              <div className="flex items-center gap-2 border-b border-line/80 bg-panel-2/60 px-2.5 py-2 max-md:py-2.5">
                <svg
                  aria-hidden
                  viewBox="0 0 16 16"
                  className="size-3.5 shrink-0 text-fg-2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="7" cy="7" r="4.5" />
                  <path d="m10.5 10.5 3 3" />
                </svg>
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                  }}
                  onKeyDown={(e) => onListKey(e, true)}
                  placeholder={searchPlaceholder}
                  aria-label={`Filtrer ${ariaLabel}`}
                  data-testid={testId ? `${testId}-search` : undefined}
                  className="min-w-0 flex-1 bg-transparent text-xs text-fg placeholder:text-fg-2/70 focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="Effacer la recherche"
                    onClick={() => {
                      setQuery('');
                      setActive(0);
                      searchRef.current?.focus();
                    }}
                    className="rounded px-1 text-xs text-fg-2 hover:bg-panel-3 hover:text-fg max-md:flex max-md:size-9 max-md:items-center max-md:justify-center"
                  >
                    ×
                  </button>
                )}
              </div>
            )}
            <div className="max-h-72 overflow-y-auto p-1.5 max-md:max-h-[55dvh]">
              {filtered.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-fg-2">
                  Aucun résultat pour « {query} »
                </div>
              ) : (
                filtered.map((o, i) => {
                  const { name, hint } = split(o);
                  const isSel = o.value === value;
                  const prevGroup = i > 0 ? filtered[i - 1]?.group : undefined;
                  const showGroupHeader = Boolean(o.group && o.group !== prevGroup);
                  const toneCls = HINT_TONE_CLASS[o.hintTone ?? 'default'];
                  return (
                    <div key={o.value}>
                      {showGroupHeader && (
                        <div
                          role="presentation"
                          className={cn(
                            'flex items-center justify-between gap-3 px-2.5 pb-1 text-[10px] font-semibold tracking-wider text-fg-2/80 uppercase select-none',
                            i > 0 ? 'mt-1.5 border-t border-line/70 pt-2' : 'pt-1',
                          )}
                        >
                          <span>{o.group}</span>
                          {o.group && groupCounts.has(o.group) && (
                            <span className="font-mono text-[10px] font-normal text-fg-2/60">
                              {groupCounts.get(o.group)}
                            </span>
                          )}
                        </div>
                      )}
                      <div
                        id={`${id}-${i}`}
                        role="option"
                        aria-selected={isSel}
                        aria-disabled={o.disabled || undefined}
                        data-value={o.value}
                        data-option-index={i}
                        onMouseEnter={() => !o.disabled && setActive(i)}
                        onClick={() => choose(i)}
                        className={cn(
                          'flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-fg transition-colors max-md:min-h-11 max-md:py-2.5 max-md:text-[15px]',
                          i === activeIndex && 'bg-accent/15',
                          isSel && 'font-medium',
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
                        {o.icon && (
                          <span className="flex w-4 shrink-0 items-center justify-center">{o.icon}</span>
                        )}
                        <span className="min-w-0 flex-1 truncate whitespace-nowrap">{name}</span>
                        {hint && (
                          <span
                            className={cn(
                              'shrink-0 rounded-md border px-1.5 py-px text-[10px] font-medium',
                              toneCls,
                            )}
                          >
                            {hint}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
