import { type WidgetDaily } from '@lumio/protocol';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AgentService } from './agents';
import type { PushService } from './push';
import type { WorkflowService } from './workflows';

export const WIDGET_ROUTE = '/api/widget/daily';
const BRIEF_NAME = /brief|matin|résumé|recap/i;
const MAX_OUTPUT = 4_000;
const ERRORS_WINDOW_MS = 24 * 3600_000;

export interface WidgetOptions {
  workflows: WorkflowService;
  agents: AgentService;
  push?: PushService;
  now?: () => number;
}

function localDate(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const clip = (text: string): string =>
  text.length <= MAX_OUTPUT ? text : `${text.slice(0, MAX_OUTPUT)}…`;

export function dailySummary(opts: WidgetOptions): WidgetDaily {
  const now = opts.now?.() ?? Date.now();
  const since = now - ERRORS_WINDOW_MS;
  const all = opts.workflows.list();

  const briefWorkflow = all.find((w) => BRIEF_NAME.test(w.name)) ?? null;
  const briefRun = briefWorkflow
    ? (opts.workflows.runs(briefWorkflow.id).find((r) => r.status !== 'running') ?? null)
    : null;
  const briefOutput = briefRun
    ? (briefRun.results.filter((r) => !r.parentId).at(-1)?.output ?? '')
    : '';

  const approvals = opts.workflows.pendingRuns().map((run) => {
    let workflowName = run.workflowId;
    try {
      workflowName = opts.workflows.get(run.workflowId).name;
    } catch {
      /* workflow supprimé entre-temps : l'identifiant fait foi */
    }
    return {
      runId: run.id,
      workflowId: run.workflowId,
      workflowName,
      prompt: run.waiting?.prompt ?? 'Validation en attente',
      expiresAt: run.waiting?.expiresAt ?? null,
      startedAt: run.startedAt,
    };
  });

  const activeAgents = opts.agents
    .list()
    .filter((a) => a.scheduleEnabled && a.schedule)
    .map((a) => ({
      id: a.id,
      name: a.name,
      schedule: a.schedule!,
      nextRunAt: a.nextRunAt,
      lastRunAt: a.lastRunAt,
      lastRunTrigger: a.lastRunTrigger,
    }));

  const errors = [
    ...opts.workflows.recentErrorRuns(since).map((run) => {
      let name = run.workflowId;
      try {
        name = opts.workflows.get(run.workflowId).name;
      } catch {
        /* workflow supprimé entre-temps */
      }
      return {
        kind: 'workflow' as const,
        name,
        message: run.error ?? 'Exécution en échec',
        at: run.endedAt ?? run.startedAt,
      };
    }),
    ...(opts.push?.recentErrors(since) ?? []).map((e) => ({
      kind: 'cron' as const,
      name: e.name,
      message: e.message,
      at: e.at,
    })),
  ].sort((a, b) => b.at - a.at);

  return {
    date: localDate(now),
    generatedAt: now,
    brief: briefRun
      ? {
          workflowId: briefWorkflow!.id,
          workflowName: briefWorkflow!.name,
          status: briefRun.status,
          startedAt: briefRun.startedAt,
          endedAt: briefRun.endedAt,
          output: clip(briefOutput),
        }
      : null,
    approvals,
    agents: activeAgents,
    errors,
  };
}

export function createWidgetHandler(
  opts: WidgetOptions & { authorized: (req: IncomingMessage) => boolean },
): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname.replace(/\/$/, '');
    if (path !== WIDGET_ROUTE) return false;
    if (req.method !== 'GET') {
      res.writeHead(405, { allow: 'GET', 'content-type': 'text/plain; charset=utf-8' });
      res.end('GET uniquement');
      return true;
    }
    if (!opts.authorized(req)) {
      res.writeHead(401, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify({ error: 'Non connecté' }));
      return true;
    }
    const body = dailySummary(opts);
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(JSON.stringify(body));
    return true;
  };
}
