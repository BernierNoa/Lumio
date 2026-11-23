export const tokens = {
  bg: '#09090E',
  panel: '#0F0F17',
  panel2: '#0B0B11',
  panel3: '#171724',
  line: '#23243A',
  fg: '#ECECF6',
  fg2: '#A2A3BC',
  chat: '#A78BFA',
  chatBtn: '#8B5CF6',
  code: '#8EA2FB',
  codeBtn: '#7C8CF8',
  ink: '#09090E',
  danger: '#F87171',
  warn: '#FBBF24',
  ok: '#4ADE80',
} as const;

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

/** Rapport de contraste WCAG entre deux couleurs hexadécimales. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
