import { ProtocolError } from '@lumio/protocol';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Logger } from './logger';
import { finalOutput, type WorkflowService } from './workflows';

/** Route d'entrée des workflows à déclencheur `webhook` : `POST /api/webhooks/workflows/:id`. */
export const WEBHOOK_ROUTE = /^\/api\/webhooks\/workflows\/([A-Za-z0-9-]{1,100})\/?$/;

export const WEBHOOK_MAX_BODY = 256 * 1024;
const SYNC_TIMEOUT_MS = 30_000;
const WINDOW_MS = 60_000;
const MAX_CALLS = 120; // appels authentifiés par minute et par workflow
const MAX_FAILURES = 10; // secrets invalides par minute et par client

export interface WebhookHandlerOptions {
  workflows: WorkflowService;
  logger: Logger;
  /** Délai maximal d'attente en mode `sync` (défaut 30 s). */
  syncTimeoutMs?: number;
  now?: () => number;
}

/** Fenêtre glissante minimale : `hit` renvoie `false` quand la limite est dépassée. */
class Limiter {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly max: number,
    private readonly now: () => number,
  ) {}
  count(key: string): number {
    const from = this.now() - WINDOW_MS;
    const list = (this.hits.get(key) ?? []).filter((t) => t > from);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list.length;
  }
  full(key: string): boolean {
    return this.count(key) >= this.max;
  }
  add(key: string): void {
    const list = this.hits.get(key) ?? [];
    list.push(this.now());
    this.hits.set(key, list);
    // Évite une croissance sans borne si beaucoup de clients distincts échouent.
    if (this.hits.size > 5_000) this.hits.delete(this.hits.keys().next().value as string);
  }
}

const json = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) => {
  res
    .writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    })
    .end(JSON.stringify(body));
};

/** Adresse du client : derrière le reverse proxy local, on lit le dernier saut de `X-Forwarded-For`. */
function clientKey(req: IncomingMessage): string {
  const ip = req.socket.remoteAddress ?? 'unknown';
  const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const xff = req.headers['x-forwarded-for'];
  if (loopback && typeof xff === 'string') return xff.split(',').at(-1)!.trim() || ip;
  return ip;
}

function presentedSecret(req: IncomingMessage): string {
  const h = req.headers['x-lumio-secret'];
  if (typeof h === 'string' && h) return h.trim();
  const auth = req.headers['authorization'];
  if (typeof auth === 'string') {
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (m) return m[1]!.trim();
  }
  return '';
}

function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > max)
      return reject(new ProtocolError('invalid_message', 'Corps trop volumineux'));
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) {
        reject(new ProtocolError('invalid_message', 'Corps trop volumineux'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Handler HTTP des webhooks. Ordre des contrôles : méthode → limite d'échecs → workflow connu (404) → secret en
 * temps constant (401) → workflow activé (403) → taille du corps (413) → limite d'appels (429). Le secret n'est
 * jamais journalisé ni renvoyé. `false` si la requête ne concerne pas cette route.
 */
export function createWorkflowWebhookHandler(
  opts: WebhookHandlerOptions,
): (req: IncomingMessage, res: ServerResponse) => boolean {
  const now = opts.now ?? Date.now;
  const failures = new Limiter(MAX_FAILURES, now);
  const calls = new Limiter(MAX_CALLS, now);
  const syncTimeout = opts.syncTimeoutMs ?? SYNC_TIMEOUT_MS;

  return (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const m = WEBHOOK_ROUTE.exec(url.pathname);
    if (!m) return false;
    const id = m[1]!;
    void (async () => {
      if (req.method !== 'POST') {
        json(res, 405, { error: 'POST uniquement' }, { allow: 'POST' });
        return;
      }
      const client = clientKey(req);
      if (failures.full(client)) {
        json(res, 429, { error: 'Trop de tentatives' }, { 'retry-after': '60' });
        return;
      }
      const check = opts.workflows.verifyWebhookSecret(id, presentedSecret(req));
      if (check === 'unknown') {
        json(res, 404, { error: 'Webhook inconnu' });
        return;
      }
      if (check === 'invalid') {
        failures.add(client);
        opts.logger.warn('webhook refusé : secret invalide', { workflow: id });
        json(res, 401, { error: 'Secret invalide' });
        return;
      }
      let wf;
      try {
        wf = opts.workflows.get(id);
      } catch {
        json(res, 404, { error: 'Webhook inconnu' });
        return;
      }
      if (!wf.enabled) {
        json(res, 403, { error: 'Workflow désactivé' });
        return;
      }
      if (calls.full(id)) {
        json(res, 429, { error: 'Trop d’appels' }, { 'retry-after': '60' });
        return;
      }
      let body: string;
      try {
        body = await readBody(req, WEBHOOK_MAX_BODY);
      } catch {
        json(
          res,
          413,
          { error: `Corps limité à ${WEBHOOK_MAX_BODY / 1024} Ko` },
          { connection: 'close' },
        );
        return;
      }
      calls.add(id);
      const query: Record<string, string> = {};
      for (const [k, v] of url.searchParams) if (!(k in query)) query[k] = v;
      try {
        const { run, done, responseMode } = opts.workflows.startWebhook(id, { body, query });
        done.catch((e) =>
          opts.logger.warn('webhook : échec du workflow', {
            workflow: id,
            error: e instanceof Error ? e.message : String(e),
          }),
        );
        if (responseMode === 'async') {
          json(res, 202, { runId: run.id });
          return;
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        const final = await Promise.race([
          done,
          new Promise<null>((r) => (timer = setTimeout(() => r(null), syncTimeout))),
        ]).finally(() => clearTimeout(timer));
        if (!final || final.status === 'running') {
          json(res, 202, { runId: run.id, status: 'running' });
        } else if (final.status === 'waiting_approval') {
          json(res, 202, { runId: run.id, status: final.status, waiting: final.waiting ?? null });
        } else if (final.status === 'error') {
          json(res, 500, { runId: run.id, status: final.status, error: final.error });
        } else {
          json(res, 200, { runId: run.id, status: final.status, ...finalOutput(final) });
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        json(res, /déjà en cours/.test(message) ? 409 : 400, { error: message });
      }
    })().catch((e) => {
      opts.logger.warn('webhook : erreur interne', {
        error: e instanceof Error ? e.message : String(e),
      });
      if (!res.headersSent) json(res, 500, { error: 'Erreur interne' });
    });
    return true;
  };
}
