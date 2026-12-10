/**
 * Interface web (`lumio-core --web`) : le cœur sert les fichiers de l'interface et authentifie le navigateur.
 *
 * - Le cœur reste sur 127.0.0.1 ; un reverse proxy HTTPS (Caddy…) l'expose sous `publicOrigin`.
 * - Mot de passe haché (scrypt) dans `<dataDir>/web-auth.json` (0600), défini par `lumio-core web-password`.
 * - Session = cookie aléatoire `HttpOnly; SameSite=Strict` (+ `Secure` en HTTPS), en mémoire, expiration glissante.
 * - Le navigateur ne reçoit JAMAIS le jeton maître du cœur : `/api/web/bootstrap` renvoie un jeton WebSocket dérivé
 *   de la session (HMAC). L'upgrade exige cookie + jeton dérivé + `Origin` = `publicOrigin` (anti-CSWSH).
 * - Option `proxySecret` : le proxy a déjà authentifié l'utilisateur (Authelia…) et le prouve par l'en-tête
 *   `X-Lumio-Proxy-Auth`. La session est alors ouverte sans mot de passe et ne vaut que tant que l'en-tête suit.
 */
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { WEB_API_PREFIX, WebLoginRequest, type Engine, type WebBootstrap } from '@lumio/protocol';
import type { Logger } from './logger';

export const WEB_AUTH_FILE = 'web-auth.json';
export const WEB_SESSION_COOKIE = 'lumio_session';
export const WEB_PROXY_AUTH_HEADER = 'x-lumio-proxy-auth';
const PROXY_STAMP = 'proxy';

export interface WebOptions {
  /** Dossier des fichiers construits de l'interface (`apps/desktop/out/web`). */
  root: string;
  /** Origine publique exacte vue par le navigateur, ex. `https://lumio.exemple.fr`. */
  publicOrigin: string;
  /** Moteur annoncé à l'interface (`fake` en développement). */
  engine: Engine;
  version: string;
  /** Secret partagé avec le reverse proxy (≥ 32 caractères) : sa présence dans `X-Lumio-Proxy-Auth` vaut connexion. */
  proxySecret?: string;
  /** Durée de vie d'une session inactive (ms). Défaut : 7 jours. */
  sessionTtlMs?: number;
  /** Échecs de connexion tolérés par client et par fenêtre. Défaut : 10 / 15 min. */
  maxFailures?: number;
  failureWindowMs?: number;
  /** Délai ajouté à chaque échec (ms). Défaut : 400. */
  failureDelayMs?: number;
  now?: () => number;
}

export interface WebHandler {
  /** Routes `/api/web/*` et fichiers statiques ; `false` si la requête n'est pas pour l'interface web. */
  handle(req: IncomingMessage, res: ServerResponse): boolean;
  /** Upgrade WebSocket d'un navigateur authentifié. */
  authorizeUpgrade(req: IncomingMessage): boolean;
  /** La requête vient-elle d'un navigateur authentifié (cookie de session, ou en-tête du proxy) ? */
  authenticated(req: IncomingMessage): boolean;
}

// --- Mot de passe -------------------------------------------------------------------------------------------------

const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 32 } as const;
const scryptOpts = (n: number, r: number, p: number) => ({ N: n, r, p, maxmem: 128 * n * r * 2 });

/** `scrypt$N$r$p$sel$hash` (hex). */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT.keylen, scryptOpts(SCRYPT.N, SCRYPT.r, SCRYPT.p));
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [n, r, p] = parts.slice(1, 4).map(Number) as [number, number, number];
  if (![n, r, p].every((x) => Number.isInteger(x) && x > 0) || n > 1 << 20) return false;
  const salt = Buffer.from(parts[4]!, 'hex');
  const expected = Buffer.from(parts[5]!, 'hex');
  if (expected.length === 0) return false;
  const got = scryptSync(password, salt, expected.length, scryptOpts(n, r, p));
  return timingSafeEqual(got, expected);
}

/** Écrit le hachage du mot de passe (fichier 0600). Les sessions ouvertes sont invalidées au prochain contrôle. */
export function writeWebPassword(dataDir: string, password: string): void {
  if (password.length < 12) throw new Error('Mot de passe trop court (12 caractères minimum)');
  const file = join(dataDir, WEB_AUTH_FILE);
  writeFileSync(
    file,
    JSON.stringify({ hash: hashPassword(password), updatedAt: new Date().toISOString() }),
    { mode: 0o600 },
  );
  try {
    chmodSync(file, 0o600);
  } catch {
    /* Windows : ACL du profil */
  }
}

function readWebPassword(dataDir: string): { hash: string; stamp: string } | null {
  const file = join(dataDir, WEB_AUTH_FILE);
  if (!existsSync(file)) return null;
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as { hash?: unknown };
    if (typeof data.hash !== 'string') return null;
    return { hash: data.hash, stamp: String(statSync(file).mtimeMs) };
  } catch {
    return null;
  }
}

// --- Fichiers statiques -------------------------------------------------------------------------------------------

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

/** CSP de l'interface web : tout en même origine (WebSocket compris). */
export function webCsp(publicOrigin: string): string {
  const ws = publicOrigin.replace(/^http/, 'ws');
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob: data:",
    `connect-src 'self' ${ws}`,
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

// --- Gestionnaire -------------------------------------------------------------------------------------------------

function parseCookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return out;
}

/** Client réel derrière le proxy : dernier `X-Forwarded-For` (celui ajouté par le proxy), sinon l'adresse TCP. */
function clientKey(req: IncomingMessage): string {
  const xff = req.headers['x-forwarded-for'];
  const list = (Array.isArray(xff) ? xff.join(',') : (xff ?? ''))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list.at(-1) ?? req.socket.remoteAddress ?? '?';
}

function sameDigest(a: string, b: string): boolean {
  const d = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(d(a), d(b));
}

async function readBody(req: IncomingMessage, limit = 8 * 1024): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new Error('trop gros');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const json = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) => {
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(body));
};

export function createWebHandler(
  options: WebOptions & { dataDir: string; logger: Logger },
): WebHandler {
  const origin = new URL(options.publicOrigin).origin;
  if (origin !== options.publicOrigin.replace(/\/$/, '')) {
    throw new Error(`Origine publique invalide : ${options.publicOrigin}`);
  }
  const secure = origin.startsWith('https://');
  const root = resolve(options.root);
  if (!existsSync(join(root, 'index.html'))) {
    throw new Error(`Interface web introuvable : ${join(root, 'index.html')}`);
  }
  const now = options.now ?? Date.now;
  const ttl = options.sessionTtlMs ?? 7 * 24 * 3600_000;
  const maxFailures = options.maxFailures ?? 10;
  const failureWindow = options.failureWindowMs ?? 15 * 60_000;
  const failureDelay = options.failureDelayMs ?? 400;
  const secret = randomBytes(32);
  const csp = webCsp(origin);
  const { logger } = options;
  const proxySecret = options.proxySecret?.trim();
  if (proxySecret !== undefined && proxySecret.length < 32) {
    throw new Error('Secret du proxy trop court (32 caractères minimum)');
  }
  const proxyOk = (req: IncomingMessage): boolean => {
    const given = req.headers[WEB_PROXY_AUTH_HEADER];
    return Boolean(proxySecret) && typeof given === 'string' && sameDigest(given, proxySecret!);
  };

  /** Sessions : id → expiration et empreinte du mot de passe au moment de la connexion. */
  const sessions = new Map<string, { expires: number; stamp: string }>();
  const failures = new Map<string, number[]>();

  const wsToken = (sid: string) => createHmac('sha256', secret).update(sid).digest('hex');

  function sessionOf(req: IncomingMessage): string | null {
    const sid = parseCookies(req.headers.cookie).get(WEB_SESSION_COOKIE);
    if (!sid) return null;
    const s = sessions.get(sid);
    if (!s) return null;
    const valid =
      s.stamp === PROXY_STAMP ? proxyOk(req) : readWebPassword(options.dataDir)?.stamp === s.stamp;
    if (s.expires < now() || !valid) {
      sessions.delete(sid);
      return null;
    }
    s.expires = now() + ttl;
    return sid;
  }

  const cookie = (value: string, maxAgeS: number) =>
    `${WEB_SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeS}${secure ? '; Secure' : ''}`;

  const originOk = (req: IncomingMessage) => req.headers.origin === origin;

  function recentFailures(key: string): number[] {
    const list = (failures.get(key) ?? []).filter((t) => t > now() - failureWindow);
    if (list.length) failures.set(key, list);
    else failures.delete(key);
    return list;
  }

  async function login(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!originOk(req)) return json(res, 403, { error: 'Origine refusée' });
    const key = clientKey(req);
    if (recentFailures(key).length >= maxFailures) {
      return json(res, 429, { error: 'Trop de tentatives, réessaie plus tard.' });
    }
    const pw = readWebPassword(options.dataDir);
    if (!pw) {
      return json(res, 503, {
        error: 'Aucun mot de passe défini : lance `lumio-core web-password` sur le serveur.',
      });
    }
    let body: WebLoginRequest;
    try {
      body = WebLoginRequest.parse(JSON.parse(await readBody(req)));
    } catch {
      return json(res, 400, { error: 'Requête invalide' });
    }
    if (!verifyPassword(body.password, pw.hash)) {
      failures.set(key, [...recentFailures(key), now()]);
      logger.warn('interface web : mot de passe refusé');
      await new Promise((r) => setTimeout(r, failureDelay));
      return json(res, 401, { error: 'Mot de passe incorrect' });
    }
    failures.delete(key);
    const sid = randomBytes(32).toString('hex');
    sessions.set(sid, { expires: now() + ttl, stamp: pw.stamp });
    logger.info('interface web : connexion');
    json(res, 200, { ok: true }, { 'set-cookie': cookie(sid, Math.floor(ttl / 1000)) });
  }

  function api(req: IncomingMessage, res: ServerResponse, path: string): void {
    const route = path.slice(WEB_API_PREFIX.length);
    if (route === 'login' && req.method === 'POST') {
      login(req, res).catch(() => json(res, 500, { error: 'Erreur interne' }));
      return;
    }
    if (route === 'logout' && req.method === 'POST') {
      if (!originOk(req)) return json(res, 403, { error: 'Origine refusée' });
      const sid = parseCookies(req.headers.cookie).get(WEB_SESSION_COOKIE);
      if (sid) sessions.delete(sid);
      return json(res, 200, { ok: true }, { 'set-cookie': cookie('', 0) });
    }
    if (route === 'bootstrap' && req.method === 'GET') {
      let sid = sessionOf(req);
      const headers: Record<string, string> = {};
      if (!sid && proxyOk(req)) {
        sid = randomBytes(32).toString('hex');
        sessions.set(sid, { expires: now() + ttl, stamp: PROXY_STAMP });
        headers['set-cookie'] = cookie(sid, Math.floor(ttl / 1000));
        logger.info('interface web : connexion par le proxy');
      }
      if (!sid) return json(res, 401, { error: 'Non connecté' });
      const body: WebBootstrap = {
        token: wsToken(sid),
        engine: options.engine,
        version: options.version,
      };
      return json(res, 200, body, headers);
    }
    json(res, 404, { error: 'Introuvable' });
  }

  function file(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    let rel: string;
    try {
      rel = decodeURIComponent(path);
    } catch {
      res.writeHead(400).end();
      return true;
    }
    if (rel.includes('\0')) {
      res.writeHead(400).end();
      return true;
    }
    let target = resolve(root, `.${rel}`);
    if (target !== root && !target.startsWith(root + sep)) {
      res.writeHead(404).end();
      return true;
    }
    const isFile = (p: string) => {
      try {
        return statSync(p).isFile();
      } catch {
        return false;
      }
    };
    if (!isFile(target)) {
      // Repli SPA : route de l'interface (sans extension) → index.html ; fichier manquant → 404.
      if (extname(rel)) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('Introuvable');
        return true;
      }
      target = join(root, 'index.html');
    }
    const ext = extname(target).toLowerCase();
    const headers: Record<string, string> = {
      'content-type': TYPES[ext] ?? 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': rel.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
    };
    if (ext === '.html') {
      headers['content-security-policy'] = csp;
      headers['x-frame-options'] = 'DENY';
    }
    const data = readFileSync(target);
    headers['content-length'] = String(data.length);
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : data);
    return true;
  }

  return {
    handle(req, res) {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (path.startsWith(WEB_API_PREFIX)) {
        api(req, res, path);
        return true;
      }
      return file(req, res, path);
    },
    authorizeUpgrade(req) {
      if (!originOk(req)) return false;
      const sid = sessionOf(req);
      if (!sid) return false;
      const given = new URL(req.url ?? '/', 'http://localhost').searchParams.get('token');
      return Boolean(given) && sameDigest(wsToken(sid), given!);
    },
    authenticated(req) {
      return sessionOf(req) !== null || proxyOk(req);
    },
  };
}
