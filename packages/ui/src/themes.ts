/** Identifiant d'un thème concret (appliqué sur `:root[data-theme="..."]`). */
export type ConcreteThemeId =
  | 'neon'
  | 'mocha'
  | 'cyber'
  | 'aurora'
  | 'forest'
  | 'ocean'
  | 'sunset'
  | 'monochrome'
  | 'retro'
  | 'contrast-dark'
  | 'editorial'
  | 'paper'
  | 'pastel'
  | 'matcha'
  | 'contrast-light';

/** Choix de thème stocké dans les réglages (`system` suit `prefers-color-scheme`). */
export type ThemeId = 'system' | ConcreteThemeId;

export type ThemeScheme = 'dark' | 'light';

export type ShikiThemeId =
  | 'github-dark'
  | 'vitesse-dark'
  | 'catppuccin-mocha'
  | 'github-light'
  | 'vitesse-light';

export interface ThemeTokens {
  bg: string;
  panel: string;
  panel2: string;
  panel3: string;
  line: string;
  lineStrong: string;
  fg: string;
  fg2: string;
  fgMuted: string;
  chat: string;
  chatBtn: string;
  code: string;
  codeBtn: string;
  ink: string;
  danger: string;
  warn: string;
  ok: string;
  selection: string;
  scrollbar: string;
  shadowCard: string;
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
    name: 'Lumio Studio',
    tagline: 'Signature Lumio — panneaux ardoise flottants, lumière solaire ambre et azur.',
    style: 'Bento flottant · 16 px',
    scheme: 'dark',
    shiki: 'github-dark',
    radiusCard: '16px',
    tokens: {
      bg: '#12161F',
      panel: '#191F2C',
      panel2: '#080A0F',
      panel3: '#232B3D',
      line: '#293347',
      lineStrong: '#3B4863',
      fg: '#F4F6FA',
      fg2: '#A8B4C8',
      fgMuted: '#7886A0',
      chat: '#FFA94D',
      chatBtn: '#F59532',
      code: '#52B6FF',
      codeBtn: '#339AF0',
      ink: '#080A0F',
      danger: '#FB7185',
      warn: '#FBBF24',
      ok: '#34D399',
      selection: '#3F2D1D',
      scrollbar: '#333F56',
      shadowCard: '0 1px 0 rgb(255 255 255 / 0.05) inset, 0 10px 26px -14px rgb(0 0 0 / 0.6)',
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
      fgMuted: '#737994',
      chat: '#CBA6F7',
      chatBtn: '#B48EF0',
      code: '#89B4FA',
      codeBtn: '#74A3F5',
      ink: '#11111B',
      danger: '#F38BA8',
      warn: '#F9E2AF',
      ok: '#A6E3A1',
      selection: '#453C63',
      scrollbar: '#434661',
      shadowCard: '0 8px 24px -12px rgb(17 17 27 / 0.72)',
    },
  },
  cyber: {
    id: 'cyber',
    name: 'CyberNéon',
    tagline: 'Nuit électrique abyssale, magenta néon et cyan laser haute tension.',
    style: 'Néon vif · cartes 10 px',
    scheme: 'dark',
    shiki: 'github-dark',
    radiusCard: '10px',
    tokens: {
      bg: '#07080F',
      panel: '#0D101E',
      panel2: '#090B14',
      panel3: '#151A30',
      line: '#232B4D',
      lineStrong: '#344175',
      fg: '#EEF2FF',
      fg2: '#A5B4D4',
      fgMuted: '#68779B',
      chat: '#F472B6',
      chatBtn: '#EC4899',
      code: '#22D3EE',
      codeBtn: '#06B6D4',
      ink: '#07080F',
      danger: '#FB7185',
      warn: '#FACC15',
      ok: '#34D399',
      selection: '#4C1D4F',
      scrollbar: '#2B3661',
      shadowCard: '0 8px 26px -12px rgb(6 182 212 / 0.25)',
    },
  },
  aurora: {
    id: 'aurora',
    name: 'Aurore Boréale',
    tagline: 'Ciel arctique profond, voile émeraude et reflets glacier nordiques.',
    style: 'Boréal · cartes 14 px',
    scheme: 'dark',
    shiki: 'vitesse-dark',
    radiusCard: '14px',
    tokens: {
      bg: '#071116',
      panel: '#0C1A22',
      panel2: '#09141A',
      panel3: '#132733',
      line: '#1E3A4A',
      lineStrong: '#2D556B',
      fg: '#E6F4F8',
      fg2: '#9AC0CF',
      fgMuted: '#5E8596',
      chat: '#34D399',
      chatBtn: '#10B981',
      code: '#38BDF8',
      codeBtn: '#0EA5E9',
      ink: '#051014',
      danger: '#F87171',
      warn: '#FBBF24',
      ok: '#4ADE80',
      selection: '#134340',
      scrollbar: '#244759',
      shadowCard: '0 8px 24px -12px rgb(4 12 18 / 0.78)',
    },
  },
  forest: {
    id: 'forest',
    name: 'Forêt Profonde',
    tagline: 'Sous-bois nocturne apaisant, feuillage sauge et lumière ambre dorée.',
    style: 'Organique · cartes 14 px',
    scheme: 'dark',
    shiki: 'vitesse-dark',
    radiusCard: '14px',
    tokens: {
      bg: '#09110D',
      panel: '#0F1B15',
      panel2: '#0B1410',
      panel3: '#172920',
      line: '#233D30',
      lineStrong: '#345947',
      fg: '#E7F3EC',
      fg2: '#9EC2AD',
      fgMuted: '#638773',
      chat: '#4ADE80',
      chatBtn: '#22C55E',
      code: '#EAB308',
      codeBtn: '#CA8A04',
      ink: '#07100B',
      danger: '#F87171',
      warn: '#FACC15',
      ok: '#6EE7B7',
      selection: '#1B432C',
      scrollbar: '#2A4A3A',
      shadowCard: '0 8px 24px -12px rgb(4 12 8 / 0.78)',
    },
  },
  ocean: {
    id: 'ocean',
    name: 'Abysse Océan',
    tagline: 'Bleu marine abyssal, lagon turquoise et reflets saphir cristallins.',
    style: 'Profond · cartes 14 px',
    scheme: 'dark',
    shiki: 'github-dark',
    radiusCard: '14px',
    tokens: {
      bg: '#06101B',
      panel: '#0B1929',
      panel2: '#081320',
      panel3: '#12263E',
      line: '#1D395B',
      lineStrong: '#2D5585',
      fg: '#E8F1FC',
      fg2: '#9DB8D9',
      fgMuted: '#617FA6',
      chat: '#2DD4BF',
      chatBtn: '#14B8A6',
      code: '#60A5FA',
      codeBtn: '#3B82F6',
      ink: '#050D17',
      danger: '#FB7185',
      warn: '#FBBF24',
      ok: '#34D399',
      selection: '#153F54',
      scrollbar: '#24466E',
      shadowCard: '0 8px 24px -12px rgb(3 10 20 / 0.8)',
    },
  },
  sunset: {
    id: 'sunset',
    name: 'Crépuscule Chaud',
    tagline: 'Nuit prune veloutée, braise corail et éclats rose crépusculaire.',
    style: 'Chaleureux · cartes 14 px',
    scheme: 'dark',
    shiki: 'catppuccin-mocha',
    radiusCard: '14px',
    tokens: {
      bg: '#120B0E',
      panel: '#1B1116',
      panel2: '#150D11',
      panel3: '#281A21',
      line: '#3D2732',
      lineStrong: '#593949',
      fg: '#FAECEF',
      fg2: '#CFAAB8',
      fgMuted: '#8F6A78',
      chat: '#FB923C',
      chatBtn: '#F97316',
      code: '#F472B6',
      codeBtn: '#EC4899',
      ink: '#120A0D',
      danger: '#FCA5A5',
      warn: '#FDE047',
      ok: '#6EE7B7',
      selection: '#522638',
      scrollbar: '#4B303D',
      shadowCard: '0 8px 24px -12px rgb(16 6 10 / 0.78)',
    },
  },
  monochrome: {
    id: 'monochrome',
    name: 'Graphite Studio',
    tagline: 'Monochrome carbone architectural, hiérarchie nette et argent pur.',
    style: 'Studio · cartes 8 px',
    scheme: 'dark',
    shiki: 'vitesse-dark',
    radiusCard: '8px',
    tokens: {
      bg: '#0C0C0E',
      panel: '#141417',
      panel2: '#0F0F12',
      panel3: '#1E1E22',
      line: '#2B2B31',
      lineStrong: '#41414A',
      fg: '#F4F4F5',
      fg2: '#A1A1AA',
      fgMuted: '#71717A',
      chat: '#E4E4E7',
      chatBtn: '#D4D4D8',
      code: '#D4D4D8',
      codeBtn: '#A1A1AA',
      ink: '#09090B',
      danger: '#F87171',
      warn: '#FBBF24',
      ok: '#4ADE80',
      selection: '#32323A',
      scrollbar: '#35353D',
      shadowCard: '0 8px 24px -12px rgb(0 0 0 / 0.75)',
    },
  },
  retro: {
    id: 'retro',
    name: 'Terminal Rétro',
    tagline: 'Écran cathodique phosphore vert et ambre vintage, contraste net.',
    style: 'CRT · cartes 6 px',
    scheme: 'dark',
    shiki: 'vitesse-dark',
    radiusCard: '6px',
    tokens: {
      bg: '#070D08',
      panel: '#0C160E',
      panel2: '#09110A',
      panel3: '#132216',
      line: '#1E3823',
      lineStrong: '#2E5636',
      fg: '#D8F8DF',
      fg2: '#8CC898',
      fgMuted: '#578F62',
      chat: '#4ADE80',
      chatBtn: '#22C55E',
      code: '#FBBF24',
      codeBtn: '#F59E0B',
      ink: '#061007',
      danger: '#FB7185',
      warn: '#FDE047',
      ok: '#4ADE80',
      selection: '#1A4523',
      scrollbar: '#26472D',
      shadowCard: '0 8px 24px -12px rgb(0 12 4 / 0.8)',
    },
  },
  'contrast-dark': {
    id: 'contrast-dark',
    name: 'Haut Contraste Sombre',
    tagline: 'Lisibilité maximale AAA sur noir pur, bordures franches et accents vifs.',
    style: 'Accessible AAA · cartes 8 px',
    scheme: 'dark',
    shiki: 'github-dark',
    radiusCard: '8px',
    tokens: {
      bg: '#000000',
      panel: '#0A0A0C',
      panel2: '#050507',
      panel3: '#141418',
      line: '#3F3F46',
      lineStrong: '#71717A',
      fg: '#FFFFFF',
      fg2: '#D4D4D8',
      fgMuted: '#A1A1AA',
      chat: '#FACC15',
      chatBtn: '#FACC15',
      code: '#38BDF8',
      codeBtn: '#38BDF8',
      ink: '#000000',
      danger: '#FCA5A5',
      warn: '#FDE047',
      ok: '#86EFAC',
      selection: '#3F3F46',
      scrollbar: '#52525B',
      shadowCard: '0 0 0 1px #3F3F46',
    },
  },
  editorial: {
    id: 'editorial',
    name: 'Encre & Lin',
    tagline: 'Blanc lin raffiné, encre typographique et accents prune / bleu roi.',
    style: 'Éditorial · cartes 12 px',
    scheme: 'light',
    shiki: 'github-light',
    radiusCard: '12px',
    tokens: {
      bg: '#FCFBF8',
      panel: '#F4F2EC',
      panel2: '#ECE9E0',
      panel3: '#E4DFD4',
      line: '#D5CFC2',
      lineStrong: '#B8B0A0',
      fg: '#141413',
      fg2: '#524F49',
      fgMuted: '#78736A',
      chat: '#7E22CE',
      chatBtn: '#7E22CE',
      code: '#1D4ED8',
      codeBtn: '#1D4ED8',
      ink: '#FCFBF8',
      danger: '#B91C1C',
      warn: '#854D0E',
      ok: '#166534',
      selection: '#DDD6FE',
      scrollbar: '#C4BEB0',
      shadowCard: '0 6px 20px -10px rgb(20 20 19 / 0.14)',
    },
  },
  paper: {
    id: 'paper',
    name: 'Papier',
    tagline: 'Albâtre chaud, terre cuite et bleu ardoise dans un esprit carnet.',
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
      fgMuted: '#7B7164',
      chat: '#A8421B',
      chatBtn: '#A8421B',
      code: '#28558F',
      codeBtn: '#28558F',
      ink: '#FAF8F5',
      danger: '#B42318',
      warn: '#924C08',
      ok: '#1E6B43',
      selection: '#F0D5C8',
      scrollbar: '#C7BEB0',
      shadowCard: '0 6px 20px -10px rgb(31 28 24 / 0.14)',
    },
  },
  pastel: {
    id: 'pastel',
    name: 'Brume Pastel',
    tagline: 'Lavande poudrée, surfaces perle douces et accents iris / pervenche.',
    style: 'Doux · cartes 16 px',
    scheme: 'light',
    shiki: 'github-light',
    radiusCard: '16px',
    tokens: {
      bg: '#F8F7FC',
      panel: '#F0EEF8',
      panel2: '#E8E5F4',
      panel3: '#DFDAF0',
      line: '#CFC8E6',
      lineStrong: '#B2A8D4',
      fg: '#1D192B',
      fg2: '#524B69',
      fgMuted: '#766E91',
      chat: '#6D28D9',
      chatBtn: '#6D28D9',
      code: '#2563EB',
      codeBtn: '#2563EB',
      ink: '#FFFFFF',
      danger: '#BE123C',
      warn: '#854D0E',
      ok: '#0F766E',
      selection: '#DDD6FE',
      scrollbar: '#BFB7DB',
      shadowCard: '0 8px 22px -12px rgb(46 33 89 / 0.14)',
    },
  },
  matcha: {
    id: 'matcha',
    name: 'Jardin Matcha',
    tagline: 'Crème végétale lumineuse, sauge apaisante et accents forêt / sarcelle.',
    style: 'Botanique · cartes 14 px',
    scheme: 'light',
    shiki: 'vitesse-light',
    radiusCard: '14px',
    tokens: {
      bg: '#F6F9F5',
      panel: '#ECF2EA',
      panel2: '#E3ECE0',
      panel3: '#D8E5D4',
      line: '#C3D6BE',
      lineStrong: '#9FB99A',
      fg: '#152016',
      fg2: '#445946',
      fgMuted: '#687F6A',
      chat: '#166534',
      chatBtn: '#166534',
      code: '#0F766E',
      codeBtn: '#0F766E',
      ink: '#FFFFFF',
      danger: '#B91C1C',
      warn: '#9A5B06',
      ok: '#166534',
      selection: '#C6E7CE',
      scrollbar: '#B0C7AB',
      shadowCard: '0 6px 20px -10px rgb(21 32 22 / 0.12)',
    },
  },
  'contrast-light': {
    id: 'contrast-light',
    name: 'Haut Contraste Clair',
    tagline: 'Blanc pur AAA, bordures nettes et lisibilité maximale en pleine lumière.',
    style: 'Accessible AAA · cartes 8 px',
    scheme: 'light',
    shiki: 'github-light',
    radiusCard: '8px',
    tokens: {
      bg: '#FFFFFF',
      panel: '#F4F4F5',
      panel2: '#E4E4E7',
      panel3: '#D4D4D8',
      line: '#71717A',
      lineStrong: '#27272A',
      fg: '#000000',
      fg2: '#27272A',
      fgMuted: '#52525B',
      chat: '#6B21A8',
      chatBtn: '#6B21A8',
      code: '#1E40AF',
      codeBtn: '#1E40AF',
      ink: '#FFFFFF',
      danger: '#991B1B',
      warn: '#854D0E',
      ok: '#166534',
      selection: '#BFDBFE',
      scrollbar: '#71717A',
      shadowCard: '0 0 0 1px #52525B',
    },
  },
};

export const THEME_LIST: readonly ThemeDefinition[] = [
  THEMES.neon,
  THEMES.mocha,
  THEMES.cyber,
  THEMES.aurora,
  THEMES.forest,
  THEMES.ocean,
  THEMES.sunset,
  THEMES.monochrome,
  THEMES.retro,
  THEMES['contrast-dark'],
  THEMES.editorial,
  THEMES.paper,
  THEMES.pastel,
  THEMES.matcha,
  THEMES['contrast-light'],
];

export const THEME_IDS: readonly ThemeId[] = ['system', ...THEME_LIST.map((t) => t.id)];

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

/** Résout `system` selon la préférence OS (sombre → `neon`, clair → `editorial`). */
export function resolveThemeId(theme: ThemeId, prefersDark: boolean): ConcreteThemeId {
  if (theme === 'system') return prefersDark ? 'neon' : 'editorial';
  return isThemeId(theme) ? theme : 'neon';
}

export function getTheme(theme: ThemeId, prefersDark = true): ThemeDefinition {
  return THEMES[resolveThemeId(theme, prefersDark)];
}
