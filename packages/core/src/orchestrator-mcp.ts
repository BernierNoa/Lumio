import { OrchestratorTaskStatus } from '@lumio/protocol';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { authorized, readJson, text } from './agents-mcp';
import type { Logger } from './logger';
import type { OrchestratorService } from './orchestrator';

/** Serveur MCP interne du mode Orchestrateur (outils `mcp__lumio_orchestrator__*`). */
export const ORCHESTRATOR_MCP_NAME = 'lumio_orchestrator';
export const ORCHESTRATOR_MCP_PATH = '/mcp/orchestrator';

const importMcpServer = () => import('@modelcontextprotocol/sdk/server/mcp.js');
const importStreamableHttp = () => import('@modelcontextprotocol/sdk/server/streamableHttp.js');
let mcpModPromise: ReturnType<typeof importMcpServer> | undefined;
let httpModPromise: ReturnType<typeof importStreamableHttp> | undefined;

const loadMcpServer = () => (mcpModPromise ??= importMcpServer());
const loadStreamableHttp = () => (httpModPromise ??= importStreamableHttp());

export async function createOrchestratorMcpServer(
  orchestrator: OrchestratorService,
  sessionId: string,
): Promise<McpServer> {
  const { McpServer } = await loadMcpServer();
  const server = new McpServer({ name: ORCHESTRATOR_MCP_NAME, version: '1.0.0' });
  const fail = (e: unknown) => text(e instanceof Error ? e.message : String(e), true);

  server.registerTool(
    'list_workers',
    {
      description:
        'Liste les modèles ouvriers actuellement actifs et disponibles pour déléguer des sous-tâches, avec leur identifiant (`id`), fournisseur, modèle, spécialité, niveau de coût et parallélisme max.',
      inputSchema: {},
    },
    () => {
      const config = orchestrator.getConfig();
      const workers = orchestrator.activeWorkers();
      if (!workers.length) {
        return text(
          'Aucun modèle ouvrier actif. L’utilisateur doit activer ou ajouter au moins un modèle dans le menu Orchestrateur.',
        );
      }
      const lines = workers.map(
        (w) =>
          `- ${w.id} | ${w.label} | ${w.provider}/${w.model}${w.effort ? ` (effort: ${w.effort})` : ''} | coût: ${w.costTier}${w.role ? ` | ${w.role}` : ''}`,
      );
      return text(
        `Parallélisme max : ${config.maxParallel} · Permissions ouvriers : ${config.workerPermissionMode}\n\n${lines.join('\n')}`,
      );
    },
  );

  server.registerTool(
    'plan_tasks',
    {
      description:
        'Définit ou met à jour la liste structurée des petites sous-tâches de la session (affichée en direct dans le panneau Orchestrateur). Appelle-le avant de déléguer avec `run_subagents`.',
      inputSchema: {
        tasks: z
          .array(
            z.object({
              id: z.string().min(1).max(64).describe('Identifiant court unique (ex. t1, t2)'),
              title: z.string().min(1).max(240).describe('Titre court et clair de la sous-tâche'),
              description: z.string().max(4000).optional(),
              workerId: z
                .string()
                .max(64)
                .nullable()
                .optional()
                .describe('ID du modèle ouvrier recommandé'),
              status: OrchestratorTaskStatus.optional(),
              dependsOn: z.array(z.string().min(1).max(64)).max(20).optional(),
            }),
          )
          .min(1)
          .max(40),
        replace: z
          .boolean()
          .default(true)
          .describe('true = remplace la liste entière ; false = fusionne/ajoute'),
      },
    },
    ({ tasks, replace }) => {
      try {
        const state = orchestrator.planTasks(sessionId, tasks, replace);
        return text(
          `Plan enregistré (${state.tasks.length} tâche(s)) :\n` +
            state.tasks
              .map(
                (t) =>
                  `- [${t.id}] ${t.title} (${t.status}${t.workerId ? `, ouvrier: ${t.workerId}` : ''})`,
              )
              .join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'run_subagents',
    {
      description:
        'Lance un ou plusieurs sous-agents en parallèle (jusqu’au parallélisme max configuré), chacun avec le modèle ouvrier choisi (`workerId`). Attend tous les comptes rendus structurés (résumé, fichiers touchés, outils, durée, tokens, coût) pour que tu puisses les analyser et itérer.',
      inputSchema: {
        tasks: z
          .array(
            z.object({
              taskId: z
                .string()
                .min(1)
                .max(64)
                .optional()
                .describe('ID de la tâche du plan (créée automatiquement si absente)'),
              title: z.string().min(1).max(240).describe('Titre court de la sous-tâche'),
              prompt: z
                .string()
                .min(1)
                .max(20_000)
                .describe('Consigne claire, autonome et vérifiable pour le sous-agent'),
              workerId: z
                .string()
                .min(1)
                .max(160)
                .describe('Identifiant du modèle ouvrier issu de list_workers'),
              readOnly: z
                .boolean()
                .optional()
                .describe('true = mode lecture seule (idéal pour exploration, audit ou revue)'),
              files: z
                .array(z.string().min(1).max(400))
                .max(30)
                .optional()
                .describe('Fichiers ciblés par ce sous-agent (évite les conflits en parallèle)'),
            }),
          )
          .min(1)
          .max(12),
      },
    },
    async ({ tasks }) => {
      try {
        const { reportText } = await orchestrator.runSubagents(sessionId, tasks);
        return text(reportText);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'update_task',
    {
      description:
        'Met à jour le statut d’une tâche du plan après analyse du compte rendu (ex. `completed` une fois validée, `failed` ou `pending` si une correction est requise) et y attache une note de revue.',
      inputSchema: {
        taskId: z.string().min(1).max(64).describe('ID de la tâche'),
        status: OrchestratorTaskStatus.optional(),
        note: z.string().max(2000).optional().describe('Verdict de revue ou commentaire court'),
        workerId: z.string().max(64).nullable().optional(),
        title: z.string().min(1).max(240).optional(),
      },
    },
    ({ taskId, status, note, workerId, title }) => {
      try {
        const updated = orchestrator.updateTask(sessionId, taskId, {
          status,
          note,
          workerId,
          title,
        });
        return text(
          `Tâche [${updated.id}] « ${updated.title} » → ${updated.status}${updated.note ? ` (${updated.note})` : ''}`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'get_run_detail',
    {
      description:
        'Lit le compte rendu intégral, les fichiers touchés et la trace des outils d’une exécution de sous-agent (`runId`).',
      inputSchema: {
        runId: z.string().min(1).max(80).describe('Identifiant du run (ex. run_ab12cd34)'),
      },
    },
    ({ runId }) => {
      try {
        const r = orchestrator.getRunDetail(sessionId, runId);
        const tools = r.tools.length
          ? r.tools
              .map((t, i) => `${i + 1}. ${t.name}${t.isError ? ' [ERREUR]' : ''} — ${t.summary}`)
              .join('\n')
          : '(aucun outil)';
        return text(
          [
            `Run ${r.id} · ${r.title} (${r.status})`,
            `Modèle : ${r.workerLabel} (${r.provider}/${r.model}) · Durée : ${r.durationMs} ms · Tokens : ${r.inputTokens} in / ${r.outputTokens} out · Coût : $${r.costUsd.toFixed(4)}`,
            r.filesTouched.length ? `Fichiers touchés : ${r.filesTouched.join(', ')}` : '',
            r.error ? `Erreur : ${r.error}` : '',
            '',
            '## Outils appelés',
            tools,
            '',
            '## Compte rendu complet',
            r.report || '(vide)',
          ]
            .filter((line) => line !== undefined)
            .join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}

/** Point d'accès HTTP local du MCP Orchestrateur (Streamable HTTP, sans état). `false` si la requête ne le concerne pas. */
export function createOrchestratorMcpHandler(opts: {
  orchestrator: OrchestratorService;
  secret: string;
  logger: Logger;
  isEligibleSession: (sessionId: string) => boolean;
}): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== ORCHESTRATOR_MCP_PATH) return false;
    const sessionId = authorized(opts.secret, req);
    if (!sessionId || !opts.isEligibleSession(sessionId)) {
      res.writeHead(401, { 'content-type': 'text/plain' }).end('Jeton invalide');
      return true;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain' }).end('POST uniquement');
      return true;
    }
    void (async () => {
      const { StreamableHTTPServerTransport } = await loadStreamableHttp();
      const server = await createOrchestratorMcpServer(opts.orchestrator, sessionId);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      try {
        const body = await readJson(req);
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
      } catch (e) {
        opts.logger.warn('MCP orchestrateur : requête refusée', {
          error: e instanceof Error ? e.message : String(e),
        });
        if (!res.headersSent)
          res.writeHead(400, { 'content-type': 'text/plain' }).end('Requête invalide');
      }
    })();
    return true;
  };
}
