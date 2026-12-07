import {
  WebBootstrap,
  WebCoreConnection,
  type CoreConnection,
  type CoreStatus,
} from '@lumio/protocol';

/**
 * Interface web (cœur lancé avec `--web`) : remplace le preload d'Electron. Le navigateur joint le cœur sur l'origine
 * de la page ; le cookie de session (HttpOnly) authentifie `/api/web/*`, et l'upgrade WebSocket utilise un jeton
 * dérivé de la session (jamais le jeton maître du cœur).
 */

/** `true` dans l'interface web (pas d'Electron : ni sélecteur natif, ni navigateur intégré, ni mise à jour). */
export function isWeb(): boolean {
  return typeof window !== 'undefined' && window.lumio?.web === true;
}

/** Session absente ou expirée : l'interface doit afficher la page de connexion. */
export class WebUnauthorized extends Error {
  constructor() {
    super('Non connecté');
  }
}

/**
 * Dossier de la page (`/` ou `/lumio/` derrière un proxy qui retire ce préfixe) : base des routes `api/web/*`, du
 * WebSocket et des médias.
 */
export function webBasePath(loc?: Pick<Location, 'pathname'>): string {
  const path =
    (loc ?? (typeof window === 'undefined' ? undefined : window.location))?.pathname ?? '/';
  return path.replace(/[^/]*$/, '') || '/';
}

const api = (route: string) => `${webBasePath()}api/web/${route}`;

export async function fetchBootstrap(fetchImpl: typeof fetch = fetch): Promise<WebBootstrap> {
  const r = await fetchImpl(api('bootstrap'), { credentials: 'same-origin', cache: 'no-store' });
  if (r.status === 401) throw new WebUnauthorized();
  if (!r.ok) throw new Error(`Le cœur répond ${r.status}`);
  return WebBootstrap.parse(await r.json());
}

/** Adresse WebSocket du cœur : même origine que la page, sous son dossier (sans « / » final). */
export function webSocketOrigin(loc: Pick<Location, 'protocol' | 'host' | 'pathname'>): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}${webBasePath(loc).replace(/\/$/, '')}`;
}

export async function webLogin(
  password: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await fetchImpl(api('login'), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (r.ok) return { ok: true };
  const body = (await r.json().catch(() => ({}))) as { error?: unknown };
  return { ok: false, error: typeof body.error === 'string' ? body.error : `Erreur ${r.status}` };
}

export async function webLogout(fetchImpl: typeof fetch = fetch): Promise<void> {
  await fetchImpl(api('logout'), { method: 'POST', credentials: 'same-origin' });
}

function clientPlatform(ua: string): NodeJS.Platform {
  if (/Windows/i.test(ua)) return 'win32';
  if (/Mac OS|iPhone|iPad/i.test(ua)) return 'darwin';
  return 'linux';
}

/** Installe `window.lumio` pour le navigateur (même forme que le preload d'Electron). */
export function installWebHost(version: string): void {
  const clickHandlers = new Set<(sessionId: string) => void>();
  const ready: CoreStatus = { state: 'ready', restarts: 0 };
  window.lumio = {
    web: true,
    platform: clientPlatform(navigator.userAgent),
    electron: '',
    // Le sélecteur de dossiers du serveur (`fs.listDirs`) est utilisé à la place (voir chat/runtime.tsx).
    pickFolder: () => Promise.resolve(null),
    browser: { setBounds: () => undefined, openExternal: () => undefined },
    appInfo: () => Promise.resolve({ version, electron: '', dataDir: '', packaged: true }),
    openDataDir: () => Promise.resolve('Indisponible dans l’interface web.'),
    update: {
      state: () => Promise.resolve({ state: 'unsupported' }),
      check: () => Promise.resolve(),
      install: () => Promise.resolve(),
      onState: () => () => undefined,
    },
    notify(title, body, sessionId) {
      if (typeof Notification === 'undefined' || document.hasFocus()) return;
      const show = () => {
        const n = new Notification(title, { body, tag: sessionId });
        n.onclick = () => {
          window.focus();
          for (const cb of clickHandlers) cb(sessionId);
          n.close();
        };
      };
      if (Notification.permission === 'granted') show();
      else if (Notification.permission === 'default') {
        void Notification.requestPermission().then((p) => p === 'granted' && show());
      }
    },
    onNotificationClick(cb) {
      clickHandlers.add(cb);
      return () => clickHandlers.delete(cb);
    },
    core: {
      async connection(): Promise<{ connection: CoreConnection; status: CoreStatus }> {
        let boot: WebBootstrap;
        try {
          boot = await fetchBootstrap();
        } catch (e) {
          // Session expirée (ou mot de passe changé) : retour à la page de connexion.
          if (e instanceof WebUnauthorized) window.location.reload();
          throw e;
        }
        const connection = WebCoreConnection.parse({
          url: webSocketOrigin(window.location),
          token: boot.token,
          engine: boot.engine,
        });
        return { connection, status: ready };
      },
      onStatus: () => () => undefined,
    },
  };
}
