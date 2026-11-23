import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildOffsets, computeWindow } from './virtual';

/**
 * Liste virtualisée à hauteurs connues : seuls les éléments visibles (± marge) sont dans le DOM, ce qui garde
 * l'interface fluide avec des centaines de conversations. Le conteneur défile lui-même.
 */
export function VirtualList<T>({
  items,
  itemHeight,
  itemKey,
  renderItem,
  className,
  label,
  testId,
}: {
  items: readonly T[];
  itemHeight: (item: T) => number;
  itemKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  className?: string;
  label: string;
  testId?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);
  const raf = useRef<number | undefined>(undefined);

  const offsets = useMemo(() => buildOffsets(items.map(itemHeight)), [items, itemHeight]);
  const win = computeWindow(offsets, scrollTop, viewport);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setViewport(el.clientHeight || 600);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={box}
      role="list"
      aria-label={label}
      data-testid={testId}
      className={className}
      onScroll={(e) => {
        const top = e.currentTarget.scrollTop;
        if (raf.current !== undefined) cancelAnimationFrame(raf.current);
        raf.current = requestAnimationFrame(() => setScrollTop(top));
      }}
    >
      <div style={{ height: win.total, position: 'relative' }}>
        {items.slice(win.start, win.end).map((item, i) => {
          const index = win.start + i;
          return (
            <div
              key={itemKey(item)}
              role="listitem"
              style={{
                position: 'absolute',
                top: offsets[index],
                height: (offsets[index + 1] as number) - (offsets[index] as number),
                left: 0,
                right: 0,
              }}
            >
              {renderItem(item)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
