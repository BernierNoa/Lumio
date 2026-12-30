import {
  PushSubscriptionInput,
  type PushSubscriptionInfo,
  type PushVapidInfo,
} from '@lumio/protocol';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Logger } from './logger';
import type { PushService } from './push';

export const PUSH_API_PREFIX = '/api/push/';
const MAX_BODY = 8 * 1024;

export interface PushHttpOptions {
  push: PushService;
  logger: Logger;
  authorized: (req: IncomingMessage) => boolean;
}

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(body));
};

async function readBody(req: IncomingMessage, limit = MAX_BODY): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new Error('Corps trop volumineux');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createPushHttpHandler(
  opts: PushHttpOptions,
): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (!path.startsWith(PUSH_API_PREFIX)) return false;
    const route = path.slice(PUSH_API_PREFIX.length).replace(/\/$/, '');
    void (async () => {
      if (!opts.authorized(req)) return json(res, 401, { error: 'Non connecté' });
      if (route === 'vapid' && req.method === 'GET') {
        const keys = opts.push.vapid;
        const body: PushVapidInfo = {
          configured: Boolean(keys),
          publicKey: keys?.publicKey ?? null,
        };
        return json(res, 200, body);
      }
      if (route === 'subscriptions' && req.method === 'GET') {
        const list: PushSubscriptionInfo[] = opts.push.list();
        return json(res, 200, { subscriptions: list });
      }
      if (route === 'subscribe' && req.method === 'POST') {
        if (!opts.push.vapid)
          return json(res, 503, {
            error:
              'Notifications push non configurées sur le serveur : lance `lumio-core vapid-generate`.',
          });
        let input: unknown;
        try {
          input = JSON.parse(await readBody(req));
        } catch {
          return json(res, 400, { error: 'Requête invalide' });
        }
        const parsed = PushSubscriptionInput.safeParse(input);
        if (!parsed.success) return json(res, 400, { error: 'Abonnement invalide' });
        const info = opts.push.add(parsed.data);
        opts.logger.info('abonnement push enregistré', { device: info.deviceLabel });
        return json(res, 201, { subscription: info });
      }
      if (route === 'unsubscribe' && req.method === 'POST') {
        let endpoint: string;
        try {
          const body = JSON.parse(await readBody(req)) as { endpoint?: unknown };
          if (typeof body.endpoint !== 'string' || !body.endpoint)
            return json(res, 400, { error: 'Endpoint manquant' });
          endpoint = body.endpoint;
        } catch {
          return json(res, 400, { error: 'Requête invalide' });
        }
        opts.push.remove(endpoint);
        return json(res, 200, { ok: true });
      }
      if (route === 'action' && req.method === 'POST') {
        let body: { token?: unknown; decision?: unknown };
        try {
          body = JSON.parse(await readBody(req)) as typeof body;
        } catch {
          return json(res, 400, { error: 'Requête invalide' });
        }
        const { token, decision } = body ?? {};
        if (typeof token !== 'string' || (decision !== 'approve' && decision !== 'reject'))
          return json(res, 400, { error: 'Requête invalide' });
        const result = opts.push.actions.consume(token, decision);
        opts.logger.info('décision depuis une notification', { decision, result });
        if (result === 'ok') return json(res, 200, { ok: true });
        return result === 'forbidden'
          ? json(res, 403, { error: 'À valider dans Lumio' })
          : json(res, 409, { error: 'Cette demande n’attend plus de réponse' });
      }
      json(res, 404, { error: 'Introuvable' });
    })();
    return true;
  };
}
