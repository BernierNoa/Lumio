import {
  CronExpr,
  LumyApprovalRisk,
  LumyInboxKind,
  LumySpaceItem,
  LumySpeechImportance,
  LumyTaskPriority,
  LumyTaskStatus,
} from '@lumio/protocol';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { authorized, readJson, text } from './agents-mcp';
import type { LumyService } from './lumy';
import type { Logger } from './logger';
import {
  registerLumyPlatformTools,
  registerLumyStageTools,
  type LumyPlatformDeps,
} from './lumy-platform-tools';
import { registerLumyPcTools } from './lumy-pc-tools';

/** Nom du serveur dans les sessions de Lumy (outils `mcp__lumio_lumy__*`). */
export const LUMY_MCP_NAME = 'lumio_lumy';
export const LUMY_MCP_PATH = '/mcp/lumy';

const errText = (e: unknown) => text(e instanceof Error ? e.message : String(e), true);
const json = (v: unknown) => text(JSON.stringify(v, null, 2));

const clipTitle = (s: string) => (s.length > 100 ? `${s.slice(0, 99)}…` : s);

const compactTask = (t: ReturnType<LumyService['listTasks']>[number]) => ({
  id: t.id,
  title: t.title,
  status: t.status,
  priority: t.priority,
  progress: t.progress,
  statusNote: t.statusNote,
  source: t.source,
});

const importMcpServer = () => import('@modelcontextprotocol/sdk/server/mcp.js');
const importStreamableHttp = () => import('@modelcontextprotocol/sdk/server/streamableHttp.js');
let mcpModPromise: ReturnType<typeof importMcpServer> | undefined;
let httpModPromise: ReturnType<typeof importStreamableHttp> | undefined;

const loadMcpServer = () => (mcpModPromise ??= importMcpServer());
const loadStreamableHttp = () => (httpModPromise ??= importStreamableHttp());

export async function createLumyMcpServer(
  lumy: LumyService,
  sessionId: string,
  platform?: LumyPlatformDeps,
): Promise<McpServer> {
  const { McpServer } = await loadMcpServer();
  const server = new McpServer({ name: LUMY_MCP_NAME, version: '1.0.0' });

  registerLumyStageTools(server, lumy, sessionId);
  if (platform) registerLumyPlatformTools(server, lumy, sessionId, platform);
  const pc = platform?.pc?.();
  if (pc) registerLumyPcTools(server, lumy, sessionId, pc);

  server.registerTool(
    'lumy_get_state',
    {
      description:
        'Lit l’état courant de Lumy : profil, règles, missions actives, routines, approbations en attente et espaces (JSON compact).',
      inputSchema: {},
    },
    () => {
      const s = lumy.snapshot();
      return json({
        profile: {
          name: s.profile.name,
          handle: s.profile.handle,
          autonomy: s.profile.autonomy,
          rules: s.profile.rules,
          heartbeatEnabled: s.profile.heartbeatEnabled,
          heartbeatCron: s.profile.heartbeatCron,
        },
        status: s.status,
        unreadCount: s.unreadCount,
        activeTasks: s.tasks
          .filter((t) => ['queued', 'running', 'waiting_approval'].includes(t.status))
          .map(compactTask),
        recentTasks: s.tasks
          .filter((t) => ['completed', 'failed', 'cancelled'].includes(t.status))
          .slice(0, 10)
          .map(compactTask),
        routines: s.routines.map((r) => ({
          id: r.id,
          name: r.name,
          schedule: r.schedule,
          enabled: r.enabled,
          lastStatus: r.lastStatus,
        })),
        pendingApprovals: s.approvals
          .filter((a) => a.status === 'pending')
          .map((a) => ({ id: a.id, title: a.title, action: a.action, riskLevel: a.riskLevel })),
        spaces: s.spaces.map((sp) => ({ id: sp.id, slug: sp.slug, title: sp.title, pinned: sp.pinned })),
      });
    },
  );

  server.registerTool(
    'lumy_create_task',
    {
      description:
        'Crée une mission de fond (exécutée dans sa propre conversation) et, par défaut, la démarre immédiatement. À utiliser pour déléguer un travail long ou indépendant.',
      inputSchema: {
        title: z.string().trim().min(1).max(160).describe('Titre court de la mission'),
        prompt: z.string().min(1).max(40_000).describe('Consigne complète et autonome'),
        priority: LumyTaskPriority.optional().describe('Priorité (low, medium, high)'),
        startNow: z.boolean().optional().describe('Démarrer tout de suite (défaut : oui)'),
      },
    },
    async ({ title, prompt, priority, startNow }) => {
      try {
        const no = await lumy.guard(sessionId, {
          kind: 'write',
          title: 'Créer une mission de fond',
          action: title,
          payload: prompt,
        });
        if (no) return text(no, true);
        const task = lumy.createTaskFromMcp(sessionId, {
          title,
          prompt,
          ...(priority ? { priority } : {}),
          ...(startNow !== undefined ? { startNow } : {}),
        });
        return text(`Mission créée : ${task.id} (« ${task.title} »).`);
      } catch (e) {
        return errText(e);
      }
    },
  );

  server.registerTool(
    'lumy_update_task',
    {
      description:
        'Met à jour une mission : progression (0-100), note de statut, statut (running, completed, failed) ou résultat/livrable. À appeler régulièrement depuis une mission de fond.',
      inputSchema: {
        taskId: z.string().min(1).describe('Identifiant de la mission'),
        progress: z.number().min(0).max(100).optional().describe('Avancement en pourcentage'),
        statusNote: z.string().max(500).optional().describe('Phrase décrivant l’étape en cours'),
        status: LumyTaskStatus.extract(['running', 'completed', 'failed'])
          .optional()
          .describe('Nouveau statut'),
        result: z.string().max(100_000).optional().describe('Résultat ou livrable'),
      },
    },
    ({ taskId, progress, statusNote, status, result }) => {
      try {
        const t = lumy.updateTaskFromMcp(taskId, { progress, statusNote, status, result });
        return text(`Mission « ${t.title} » mise à jour (${t.status}, ${t.progress} %).`);
      } catch (e) {
        return errText(e);
      }
    },
  );

  server.registerTool(
    'lumy_list_routines',
    { description: 'Liste toutes les routines planifiées de Lumy.', inputSchema: {} },
    () => json(lumy.listRoutines()),
  );

  server.registerTool(
    'lumy_create_routine',
    {
      description:
        'Crée une routine récurrente (cron à 5 champs : minute heure jour mois jour-semaine, heure locale).',
      inputSchema: {
        name: z.string().trim().min(1).max(80).describe('Nom de la routine'),
        description: z.string().max(400).optional(),
        prompt: z.string().min(1).max(40_000).describe('Consigne exécutée à chaque échéance'),
        schedule: CronExpr.describe('Expression cron, ex. « 0 8 * * 1-5 »'),
        enabled: z.boolean().optional(),
        freshSession: z.boolean().optional().describe('Repartir d’un contexte neuf à chaque exécution'),
        requireApproval: z
          .boolean()
          .optional()
          .describe('Demander une approbation avant les actions externes ou d’écriture'),
      },
    },
    async (input) => {
      try {
        const no = await lumy.guard(sessionId, {
          kind: 'write',
          title: `Créer la routine « ${clipTitle(input.name)} »`,
          action: `Planification : ${input.schedule}`,
          payload: input.prompt,
        });
        if (no) return text(no, true);
        const r = lumy.createRoutine(input);
        return text(`Routine créée : ${r.id} (« ${r.name} », ${r.schedule}).`);
      } catch (e) {
        return errText(e);
      }
    },
  );

  server.registerTool(
    'lumy_update_routine',
    {
      description: 'Modifie une routine existante. Seuls les champs fournis sont mis à jour.',
      inputSchema: {
        routineId: z.string().min(1),
        name: z.string().trim().min(1).max(80).optional(),
        description: z.string().max(400).optional(),
        prompt: z.string().min(1).max(40_000).optional(),
        schedule: CronExpr.optional(),
        enabled: z.boolean().optional(),
        requireApproval: z.boolean().optional(),
      },
    },
    async ({ routineId, ...rest }) => {
      try {
        const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
        if (!Object.keys(patch).length) return text('Aucun champ à modifier n’a été fourni.', true);
        const current = lumy.getRoutine(routineId);
        // Une routine « avec validation » protège l'utilisateur : Lumy ne lève ni n'élargit cette limite seule.
        const no = await lumy.guard(sessionId, {
          kind: current.requireApproval ? 'sensitive' : 'write',
          title: `Modifier la routine « ${clipTitle(current.name)} »`,
          action: Object.keys(patch).join(', '),
          payload: JSON.stringify(patch, null, 2),
        });
        if (no) return text(no, true);
        const r = lumy.updateRoutine(routineId, patch);
        return text(`Routine « ${r.name} » mise à jour.`);
      } catch (e) {
        return errText(e);
      }
    },
  );

  server.registerTool(
    'lumy_post_inbox',
    {
      description:
        'Publie un briefing, une alerte ou un constat dans la boîte de réception de Lumy, et peut envoyer une notification push.',
      inputSchema: {
        kind: LumyInboxKind.extract(['briefing', 'alert', 'insight', 'task_done', 'routine_report']).describe(
          'Type d’élément',
        ),
        title: z.string().trim().min(1).max(200),
        body: z.string().max(50_000).describe('Contenu (Markdown accepté)'),
        notify: z.boolean().optional().describe('Envoyer aussi une notification push'),
      },
    },
    ({ kind, title, body, notify }) => {
      try {
        const task = lumy.taskOfSession(sessionId);
        const item = lumy.postInbox({
          kind,
          title,
          body,
          taskId: task?.id ?? null,
          routineId: task?.routineId ?? null,
          ...(notify ? { notify } : {}),
        });
        return text(`Publié dans la boîte de réception : ${item.id}.`);
      } catch (e) {
        return errText(e);
      }
    },
  );

  server.registerTool(
    'lumy_speak',
    {
      description:
        'Prend la parole à voix haute dans Lumio, sans que l’utilisateur ait parlé. Réservé à une information utile MAINTENANT, en une ou deux phrases orales, depuis une mission de fond. Inutile dans la conversation principale (tes réponses y sont déjà lues), pour la fin ou l’échec d’une mission et pour les approbations (annoncés automatiquement). Respecte les heures de silence et le seuil choisis par l’utilisateur.',
      inputSchema: {
        text: z.string().trim().min(1).max(400).describe('Phrase à dire, sans Markdown'),
        importance: LumySpeechImportance.optional().describe('low, medium (défaut) ou high (urgent)'),
      },
    },
    ({ text: spoken, importance }) => {
      const silent = lumy.announce({ text: spoken, importance: importance ?? 'medium' });
      return text(silent ? `Non dit : ${silent}. Utilise \`lumy_post_inbox\` si besoin.` : 'Annonce transmise.');
    },
  );

  server.registerTool(
    'lumy_request_approval',
    {
      description:
        'Demande confirmation à l’utilisateur avant une action sensible (règles de Lumy, autonomie supervisée, action externe ou irréversible). Notifie l’utilisateur puis, par défaut, attend sa décision et renvoie le verdict et sa note. N’exécute l’action que si le verdict est « approved ».',
      inputSchema: {
        title: z.string().trim().min(1).max(160).describe('Titre court de la demande'),
        action: z.string().min(1).max(4_000).describe('Action précise que tu comptes effectuer'),
        reason: z.string().max(2_000).optional().describe('Pourquoi cette action est nécessaire'),
        riskLevel: LumyApprovalRisk.optional().describe('Niveau de risque (low, medium, high)'),
        payload: z.string().max(50_000).optional().describe('Détails (commande, contenu à envoyer…)'),
        wait: z
          .boolean()
          .optional()
          .describe('Attendre la décision (défaut : oui). Sinon la demande est seulement créée.'),
      },
    },
    async ({ title, action, reason, riskLevel, payload, wait }) => {
      try {
        const approval = lumy.requestApproval({
          title,
          action,
          sessionId,
          ...(reason !== undefined ? { reason } : {}),
          ...(riskLevel ? { riskLevel } : {}),
          ...(payload !== undefined ? { payload } : {}),
        });
        if (wait === false)
          return text(
            `Demande ${approval.id} créée, en attente de décision. Ne poursuis pas l’action avant d’avoir l’accord de l’utilisateur.`,
          );
        const done = await lumy.waitForApproval(approval.id);
        return json({
          approvalId: done.id,
          verdict: done.status,
          note: done.decisionNote,
          instruction:
            done.status === 'approved'
              ? 'Approuvé : tu peux effectuer l’action.'
              : done.status === 'expired'
                ? 'Aucune réponse à temps : n’effectue pas l’action.'
                : 'Refusé : n’effectue pas l’action.',
        });
      } catch (e) {
        return errText(e);
      }
    },
  );

  server.registerTool(
    'lumy_list_spaces',
    { description: 'Liste les espaces de Lumy (tableaux de bord et suivis vivants).', inputSchema: {} },
    () => json(lumy.listSpaces()),
  );

  server.registerTool(
    'lumy_upsert_space',
    {
      description:
        'Crée ou met à jour un espace (page vivante : tableau de bord, suivi, notes). Identifié par `id` ou `slug` : un espace existant est mis à jour, seuls les champs fournis changent.',
      inputSchema: {
        id: z.string().min(1).optional(),
        slug: z.string().min(1).max(80).optional(),
        title: z.string().trim().min(1).max(80),
        icon: z.string().max(16).optional(),
        description: z.string().max(400).optional(),
        content: z.string().max(100_000).optional().describe('Contenu Markdown'),
        items: z.array(LumySpaceItem).max(50).optional().describe('Indicateurs (label, valeur, statut)'),
        pinned: z.boolean().optional(),
      },
    },
    (input) => {
      try {
        const space = lumy.upsertSpace(
          Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as typeof input,
        );
        return text(`Espace « ${space.title} » enregistré (id: ${space.id}, slug: ${space.slug}).`);
      } catch (e) {
        return errText(e);
      }
    },
  );

  return server;
}

/**
 * Gestionnaire HTTP du MCP de Lumy (Streamable HTTP, sans état). Le routage par chemin (`LUMY_MCP_PATH`)
 * est fait par l'appelant ; seules les sessions appartenant à Lumy sont acceptées.
 */
export function createLumyMcpHandler(
  lumy: LumyService,
  secret: string,
  logger: Logger,
  platform?: LumyPlatformDeps,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    const sessionId = authorized(secret, req);
    if (!sessionId || !lumy.isLumySession(sessionId)) {
      res.writeHead(401, { 'content-type': 'text/plain' }).end('Jeton invalide');
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain' }).end('POST uniquement');
      return;
    }
    try {
      const { StreamableHTTPServerTransport } = await loadStreamableHttp();
      const server = await createLumyMcpServer(lumy, sessionId, platform);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      const body = await readJson(req);
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      logger.warn('MCP Lumy : requête refusée', { error: e instanceof Error ? e.message : String(e) });
      if (!res.headersSent)
        res.writeHead(400, { 'content-type': 'text/plain' }).end('Requête invalide');
    }
  };
}
