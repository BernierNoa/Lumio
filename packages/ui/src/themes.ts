/** Identifiant d'un thème concret (appliqué sur `:root[data-theme="..."]`). */
export type ConcreteThemeId = 'neon' | 'obsidian' | 'mocha' | 'nord' | 'daylight' | 'paper';

/** Choix de thème stocké dans les réglages (`system` suit `prefers-color-scheme`). */
export type ThemeId = 'system' | ConcreteThemeId;

export type ThemeScheme = 'dark' | 'light';

export type ShikiThemeId =
  'github-dark' | 'vitesse-dark' | 'catppuccin-mocha' | 'github-light' | 'vitesse-light';

export interface ThemeTokens {
  bg: string;
  panel: string;
  panel2: string;
  panel3: string;
  line: string;
  lineStrong: string;
  fg: string;
  fg2: string;
  chat: string;
  chatBtn: string;
  code: string;
  codeBtn: string;
  ink: string;
  danger: string;
  warn: string;
  ok: string;
}

export interface ThemeDefinition {
  id: ConcreteThemeId;
  name: string;
  /** Description courte affichée dans la galerie Apparence. */
  tagline: string;
  /** Style visuel (rayons, halos) : aide l'utilisateur à distinguer le caractère du thème. */
  style: string;
  scheme: ThemeScheme;
  shiki: ShikiThemeId;
  radiusCard: string;
  tokens: ThemeTokens;
}

export const THEMES: Record<ConcreteThemeId, ThemeDefinition> = {
  neon: {
    id: 'neon',
    name: 'Néon',
    tagline: 'Signature Lumio — fond nuit profond et accents violet / bleu lumineux.',
    style: 'Halo léger · cartes 14 px',
    scheme: 'dark',
    shiki: 'github-dark',
    radiusCard: '14px',
    tokens: {
      bg: '#09090E',
      panel: '#0F0F17',
      panel2: '#0B0B11',
      panel3: '#171724',
      line: '#23243A',
      lineStrong: '#34365A',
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
    },
  },
  obsidian: {
    id: 'obsidian',
    name: 'Obsidian',
    tagline: 'Carbone monochrome ultra-sobre inspiré de Cursor, sans halo superflu.',
    style: 'Précis · cartes 10 px',
    scheme: 'dark',
    shiki: 'vitesse-dark',
    radiusCard: '10px',
    tokens: {
      bg: '#0C0D0F',
      panel: '#121417',
      panel2: '#0F1013',
      panel3: '#191C21',
      line: '#252930',
      lineStrong: '#363C46',
      fg: '#EDEDEF',
      fg2: '#9BA1AD',
      chat: '#34D399',
      chatBtn: '#10B981',
      code: '#38BDF8',
      codeBtn: '#22A7E6',
      ink: '#0C0D0F',
      danger: '#F87171',
      warn: '#FBBF24',
      ok: '#4ADE80',
    },
  },
  mocha: {
    id: 'mocha',
    name: 'Catppuccin',
    tagline: 'Indigo feutré et pastels doux inspirés de Catppuccin Mocha.',
    style: 'Doux · cartes 14 px',
    scheme: 'dark',
    shiki: 'catppuccin-mocha',
    radiusCard: '14px',
    tokens: {
      bg: '#181825',
      panel: '#1E1E2E',
      panel2: '#141420',
      panel3: '#2A2B3D',
      line: '#36384E',
      lineStrong: '#4B4E6B',
      fg: '#CDD6F4',
      fg2: '#A6ADC8',
      chat: '#CBA6F7',
      chatBtn: '#B48EF0',
      code: '#89B4FA',
      codeBtn: '#74A3F5',
      ink: '#11111B',
      danger: '#F38BA8',
      warn: '#F9E2AF',
      ok: '#A6E3A1',
    },
  },
  nord: {
    id: 'nord',
    name: 'Nordic',
    tagline: 'Ardoise polaire apaisante et accents givre pensés pour les longues sessions.',
    style: 'Équilibré · cartes 12 px',
    scheme: 'dark',
    shiki: 'github-dark',
    radiusCard: '12px',
    tokens: {
      bg: '#1D222B',
      panel: '#242A36',
      panel2: '#181C24',
      panel3: '#2E3646',
      line: '#3B4559',
      lineStrong: '#4F5C75',
      fg: '#ECEFF4',
      fg2: '#B5C0D4',
      chat: '#C8A2C2',
      chatBtn: '#B48EAD',
      code: '#88C0D0',
      codeBtn: '#76B3C7',
      ink: '#181C24',
      danger: '#EF8B94',
      warn: '#EBCB8B',
      ok: '#A3BE8C',
    },
  },
  daylight: {
    id: 'daylight',
    name: 'Clair',
    tagline: 'Blanc net et surfaces perle inspirés de ChatGPT, contraste élevé de jour.',
    style: 'Lumineux · cartes 14 px',
    scheme: 'light',
    shiki: 'github-light',
    radiusCard: '14px',
    tokens: {
      bg: '#FFFFFF',
      panel: '#F7F8FA',
      panel2: '#F1F3F6',
      panel3: '#E7EAF0',
      line: '#DCE0E8',
      lineStrong: '#C2C9D6',
      fg: '#14171F',
      fg2: '#505868',
      chat: '#0F766E',
      chatBtn: '#0F766E',
      code: '#2563EB',
      codeBtn: '#1D4ED8',
      ink: '#FFFFFF',
      danger: '#C81E1E',
      warn: '#A15C07',
      ok: '#157347',
    },
  },
  paper: {
    id: 'paper',
    name: 'Papier',
    tagline: 'Albâtre chaud, terre cuite et bleu ardoise dans un esprit éditorial.',
    style: 'Chaleureux · cartes 12 px',
    scheme: 'light',
    shiki: 'vitesse-light',
    radiusCard: '12px',
    tokens: {
      bg: '#FAF8F5',
      panel: '#F3EFE8',
      panel2: '#ECE7DE',
      panel3: '#E3DDD2',
      line: '#D6CEC0',
      lineStrong: '#BDB2A0',
      fg: '#1F1C18',
      fg2: '#564E44',
      chat: '#A8421B',
      chatBtn: '#A8421B',
      code: '#28558F',
      codeBtn: '#28558F',
      ink: '#FAF8F5',
      danger: '#B42318',
      warn: '#924C08',
      ok: '#1E6B43',
    },
  },
};

export const THEME_LIST: readonly ThemeDefinition[] = [
  THEMES.neon,
  THEMES.obsidian,
  THEMES.mocha,
  THEMES.nord,
  THEMES.daylight,
  THEMES.paper,
];

export const THEME_IDS: readonly ThemeId[] = [
  'system',
  'neon',
  'obsidian',
  'mocha',
  'nord',
  'daylight',
  'paper',
];

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

/** Résout `system` selon la préférence OS (sombre → `neon`, clair → `daylight`). */
export function resolveThemeId(theme: ThemeId, prefersDark: boolean): ConcreteThemeId {
  if (theme === 'system') return prefersDark ? 'neon' : 'daylight';
  return theme;
}

export function getTheme(theme: ThemeId, prefersDark = true): ThemeDefinition {
  return THEMES[resolveThemeId(theme, prefersDark)];
}
