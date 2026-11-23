/** Fenêtre visible d'une liste à hauteurs connues : décalages cumulés + recherche binaire (testé sans DOM). */
export interface VirtualWindow {
  start: number;
  end: number;
  total: number;
}

export function buildOffsets(heights: readonly number[]): number[] {
  const offsets = new Array<number>(heights.length + 1);
  offsets[0] = 0;
  for (let i = 0; i < heights.length; i++)
    offsets[i + 1] = (offsets[i] as number) + (heights[i] as number);
  return offsets;
}

/** Index du premier élément dont le bas dépasse `y`. */
function firstBelow(offsets: readonly number[], y: number): number {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((offsets[mid + 1] as number) <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function computeWindow(
  offsets: readonly number[],
  scrollTop: number,
  viewport: number,
  overscan = 6,
): VirtualWindow {
  const count = offsets.length - 1;
  const total = offsets[count] as number;
  if (count === 0) return { start: 0, end: 0, total };
  const first = firstBelow(offsets, Math.max(0, scrollTop));
  const last = Math.min(
    count - 1,
    firstBelow(offsets, Math.max(0, scrollTop) + Math.max(viewport, 1)),
  );
  return { start: Math.max(0, first - overscan), end: Math.min(count, last + 1 + overscan), total };
}
