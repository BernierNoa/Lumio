import { ProtocolError } from '@lumio/protocol';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { KanbanService } from './kanban';
import type { Logger } from './logger';

/** Route d'entrée du webhook GitHub Issue → Kanban : `POST /api/webhooks/kanban/:projectId`. */
export const KANBAN_WEBHOOK_ROUTE = /^\/api\/webhooks\/kanban\/([A-Za-z0-9-]{1,100})\/?$/;

export const KANBAN_WEBHOOK_MAX_BODY = 256 * 1024;
const WINDOW_MS = 60_000;
const MAX_CALLS = 120;
const MAX_FAILURES = 10;

export interface KanbanWebhookOptions {
  kanban: KanbanService;
  logger: Logger;
  now?: () => number;
}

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
    if (declared > max) {
      return reject(new ProtocolError('invalid_message', 'Corps trop volumineux'));
    }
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

interface GitHubIssuePayload {
  action?: string;
  label?: { name?: string };
  issue?: {
    number?: number;
    title?: string;
    body?: string | null;
    html_url?: string;
    labels?: Array<{ name?: string } | string>;
  };
}

/**
 * Handler HTTP sécurisé du webhook GitHub Issue → Kanban.
 * Crée automatiquement une carte `todo` quand une issue reçoit le label `lumio` (ou est ouverte avec ce label).
 */
export function createKanbanWebhookHandler(
  opts: KanbanWebhookOptions,
): (req: IncomingMessage, res: ServerResponse) => boolean {
  const now = opts.now ?? Date.now;
  const failures = new Limiter(MAX_FAILURES, now);
  const calls = new Limiter(MAX_CALLS, now);

  return (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const m = KANBAN_WEBHOOK_ROUTE.exec(url.pathname);
    if (!m) return false;
    const projectId = m[1]!;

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
      const check = opts.kanban.verifyWebhookSecret(projectId, presentedSecret(req));
      if (check === 'unknown') {
        json(res, 404, { error: 'Webhook Kanban inconnu' });
        return;
      }
      if (check === 'invalid') {
        failures.add(client);
        opts.logger.warn('webhook kanban refusé : secret invalide', { projectId });
        json(res, 401, { error: 'Secret invalide' });
        return;
      }
      if (calls.full(projectId)) {
        json(res, 429, { error: 'Trop d’appels' }, { 'retry-after': '60' });
        return;
      }
      let rawBody: string;
      try {
        rawBody = await readBody(req, KANBAN_WEBHOOK_MAX_BODY);
      } catch {
        json(
          res,
          413,
          { error: `Corps limité à ${KANBAN_WEBHOOK_MAX_BODY / 1024} Ko` },
          { connection: 'close' },
        );
        return;
      }
      calls.add(projectId);

      const ghEvent = String(req.headers['x-github-event'] ?? '').toLowerCase();
      if (ghEvent === 'ping') {
        json(res, 200, { ok: true, pong: true });
        return;
      }

      let payload: GitHubIssuePayload;
      try {
        payload = JSON.parse(rawBody || '{}') as GitHubIssuePayload;
      } catch {
        json(res, 400, { error: 'JSON invalide' });
        return;
      }

      const issue = payload.issue;
      if (!issue || typeof issue.number !== 'number' || typeof issue.title !== 'string') {
        json(res, 200, { ignored: true, reason: 'Pas une charge utile d’issue GitHub' });
        return;
      }

      const labels = (issue.labels ?? [])
        .map((l) => (typeof l === 'string' ? l : (l.name ?? '')))
        .filter(Boolean);
      const addedLabel = payload.label?.name?.toLowerCase() ?? '';
      const hasLumioLabel =
        (payload.action === 'labeled' && addedLabel === 'lumio') ||
        (payload.action === 'opened' && labels.some((l) => l.toLowerCase() === 'lumio'));

      if (!hasLumioLabel) {
        json(res, 200, { ignored: true, reason: 'Label lumio absent' });
        return;
      }

      const { created, task } = opts.kanban.ingestGitHubIssue(projectId, {
        number: issue.number,
        title: issue.title,
        body: issue.body ?? null,
        url: issue.html_url ?? null,
        labels,
      });
      json(res, created ? 201 : 200, { created, duplicate: !created, task });
    })().catch((e) => {
      opts.logger.warn('webhook kanban : erreur interne', {
        error: e instanceof Error ? e.message : String(e),
      });
      if (!res.headersSent) json(res, 500, { error: 'Erreur interne' });
    });
    return true;
  };
}
