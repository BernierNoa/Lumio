import { z } from 'zod';
import { Engine } from './common';

/** Amorçage Electron : ce que le main process transmet au renderer (via le preload) pour joindre le core. */
export const CoreConnection = z.object({
  url: z
    .string()
    .regex(/^ws:\/\/(127\.0\.0\.1|\[::1\]|localhost):\d+$/, 'ws:// vers 127.0.0.1 uniquement'),
  token: z.string().min(16),
  engine: Engine,
});
export type CoreConnection = z.infer<typeof CoreConnection>;

/**
 * Interface web (cœur lancé avec `--web`, derrière un reverse proxy HTTPS) : le navigateur joint le cœur sur l'origine
 * de la page, éventuellement sous un sous-chemin du proxy (`wss://hôte/lumio`). Schéma distinct : `CoreConnection`
 * reste limité à 127.0.0.1 pour Electron et les tunnels.
 */
export const WebCoreConnection = CoreConnection.extend({
  url: z
    .string()
    .regex(
      /^wss?:\/\/[^\s/?#@]+(\/[A-Za-z0-9._~-]+)*$/,
      'ws(s):// vers une origine, avec un sous-chemin éventuel sans « / » final',
    ),
});

/** `POST /api/web/login` */
export const WebLoginRequest = z.object({ password: z.string().min(1).max(1024) });
export type WebLoginRequest = z.infer<typeof WebLoginRequest>;

/** `GET /api/web/bootstrap` : jeton WebSocket dérivé de la session du navigateur (jamais le jeton maître). */
export const WebBootstrap = z.object({
  token: z.string().min(16),
  engine: Engine,
  version: z.string(),
});
export type WebBootstrap = z.infer<typeof WebBootstrap>;

/** Préfixe des routes HTTP de l'interface web. */
export const WEB_API_PREFIX = '/api/web/';

/** État du processus core, supervisé par le main. */
export const CoreStatus = z.object({
  state: z.enum(['starting', 'ready', 'restarting', 'failed']),
  message: z.string().optional(),
  restarts: z.number().int().nonnegative(),
});
export type CoreStatus = z.infer<typeof CoreStatus>;

/** Message du processus principal au cœur pour demander un arrêt propre (sessions, terminaux, serveurs MCP). */
export const CORE_SHUTDOWN = 'lumio:shutdown';
