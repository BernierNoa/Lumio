import { z } from 'zod';

/**
 * Navigateur intégré (Phase 9). Une seule vue native, possédée par le processus principal d'Electron ; le core la
 * pilote par un pont privé parent ↔ enfant (comme les secrets) et diffuse son état au renderer en WebSocket.
 */

/** Seules les pages web sont ouvertes (`http`, `https`, `about:blank`) : jamais `file:`, `javascript:`, `chrome:`… */
export function isAllowedBrowserUrl(value: string): boolean {
  if (value === 'about:blank') return true;
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Normalise une saisie d'URL : `localhost:5173` → `http://localhost:5173`, `exemple.fr` → `https://exemple.fr`.
 * Renvoie `null` si le résultat n'est pas une adresse autorisée.
 */
export function normalizeBrowserUrl(input: string): string | null {
  const v = input.trim();
  if (!v) return null;
  if (isAllowedBrowserUrl(v)) return v;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return null; // autre schéma explicite : refusé
  const local = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(v);
  const candidate = `${local ? 'http' : 'https'}://${v}`;
  return isAllowedBrowserUrl(candidate) ? candidate : null;
}

/** URL locales de serveurs de développement repérées dans un texte (sortie de terminal ou d'outil). */
export function detectLocalUrls(text: string): string[] {
  const found = new Set<string>();
  // eslint-disable-next-line no-control-regex
  const plain = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  const re =
    /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d{2,5})?(?:\/[^\s'"<>`)\]]*)?/gi;
  for (const m of plain.matchAll(re)) {
    const url = m[0].replace(/[.,;:]+$/, '').replace('0.0.0.0', 'localhost');
    if (isAllowedBrowserUrl(url)) found.add(url);
  }
  return [...found];
}

export const BrowserUrl = z.string().min(1).max(4096).refine(isAllowedBrowserUrl, {
  message: 'Seules les adresses http(s) sont autorisées',
});

export const BrowserState = z.object({
  /** Faux quand le core tourne sans Electron (`lumio-core` seul) : pas de navigateur. */
  available: z.boolean(),
  url: z.string(),
  title: z.string(),
  loading: z.boolean(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  /** Dernière action de l'agent (horodatage ms) : indicateur d'activité dans l'interface. */
  agentActiveAt: z.number().nullable(),
});
export type BrowserState = z.infer<typeof BrowserState>;

export const BROWSER_UNAVAILABLE: BrowserState = {
  available: false,
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  agentActiveAt: null,
};

/** Touches que l'agent peut presser (pas de raccourcis système ni de combinaisons). */
export const BrowserKey = z.enum([
  'Enter',
  'Tab',
  'Escape',
  'Backspace',
  'Delete',
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
]);
export type BrowserKey = z.infer<typeof BrowserKey>;

/** Référence d'élément produite par `snapshot` (`e12`). */
export const BrowserRef = z.string().regex(/^e\d{1,6}$/);

export const BROWSER_REQUEST = 'lumio:browser';
export const BROWSER_REPLY = 'lumio:browser-reply';
/** Poussé par le processus principal à chaque changement (URL, titre, chargement…). */
export const BROWSER_STATE = 'lumio:browser-state';

const req = <O extends string, S extends z.ZodRawShape>(op: O, shape: S) =>
  z
    .object({
      type: z.literal(BROWSER_REQUEST),
      id: z.number().int(),
      op: z.literal(op),
      /** Qui agit : l'utilisateur (interface) ou l'agent (outil MCP). */
      source: z.enum(['user', 'agent']).default('user'),
      ...shape,
    })
    .strict();

export const BrowserRequestSchema = z.discriminatedUnion('op', [
  req('navigate', { url: BrowserUrl }),
  req('back', {}),
  req('forward', {}),
  req('reload', {}),
  req('stop', {}),
  req('state', {}),
  req('snapshot', {}),
  req('click', { ref: BrowserRef }),
  req('type', {
    ref: BrowserRef,
    text: z.string().max(10_000),
    submit: z.boolean().default(false),
  }),
  req('press', { key: BrowserKey }),
  req('screenshot', {}),
  req('console', {}),
  req('clearData', {}),
]);
export type BrowserRequest = z.infer<typeof BrowserRequestSchema>;
export type BrowserRequestInput = z.input<typeof BrowserRequestSchema>;

export interface BrowserReply {
  type: typeof BROWSER_REPLY;
  id: number;
  ok: boolean;
  error?: string;
  state?: BrowserState;
  /** `snapshot` : texte de la page avec les éléments interactifs numérotés. */
  snapshot?: string;
  /** `screenshot` : PNG en base64. */
  image?: string;
  /** `console` : derniers messages de la console de la page. */
  console?: string[];
}

export const BrowserStateMessageSchema = z.object({
  type: z.literal(BROWSER_STATE),
  state: BrowserState,
});
