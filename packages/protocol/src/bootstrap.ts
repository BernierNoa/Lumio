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

/** État du processus core, supervisé par le main. */
export const CoreStatus = z.object({
  state: z.enum(['starting', 'ready', 'restarting', 'failed']),
  message: z.string().optional(),
  restarts: z.number().int().nonnegative(),
});
export type CoreStatus = z.infer<typeof CoreStatus>;

/** Message du processus principal au cœur pour demander un arrêt propre (sessions, terminaux, serveurs MCP). */
export const CORE_SHUTDOWN = 'lumio:shutdown';
