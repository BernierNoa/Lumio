import {
  AgentContext,
  AgentDraft,
  AgentName,
  AgentPatch,
  AgentText,
  CronExpr,
  Effort,
  Provider,
  type AgentInfo,
} from '@lumio/protocol';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { AgentService } from './agents';
import type { Logger } from './logger';

/** Nom du serveur dans les sessions d'agents et de chat (outils `mcp__lumio_agents__*`). */
export const AGENTS_MCP_NAME = 'lumio_agents';
export const AGENTS_MCP_PATH = '/mcp/agents';
/** En-tête qui porte la session appelante ; le jeton Bearer en est la signature (HMAC). */
export const AGENTS_SESSION_HEADER = 'x-lumio-session';
const MAX_BODY = 1024 * 1024;

export type AgentsMcpMode = 'agent' | 'chat' | 'lumy';

/** Jeton propre à une session : une session ne peut pas se faire passer pour une autre. */
export function agentToken(secret: string, sessionId: string): string {
  return createHmac('sha256', secret).update(sessionId).digest('hex');
}

export function authorized(secret: string, req: IncomingMessage): string | null {
  const sessionId = req.headers[AGENTS_SESSION_HEADER];
  const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
  if (typeof sessionId !== 'string' || !sessionId || !given) return null;
  const a = Buffer.from(agentToken(secret, sessionId));
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b) ? sessionId : null;
}

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };
export const text = (t: string, isError = false): ToolResult => ({
  content: [{ type: 'text', text: t }],
  ...(isError ? { isError } : {}),
});

function resolveAgent(agents: AgentService, query: string): AgentInfo | undefined {
  const q = query.trim();
  return agents.byName(q) ?? agents.list().find((a) => a.id === q);
}

function unknownAgentMessage(agents: AgentService, query: string): string {
  const names = agents.list().map((a) => a.name);
  return `Agent inconnu : « ${query} ». Agents existants : ${names.join(', ') || 'aucun'}`;
}

const importMcpServer = () => import('@modelcontextprotocol/sdk/server/mcp.js');
const importStreamableHttp = () => import('@modelcontextprotocol/sdk/server/streamableHttp.js');
let mcpModPromise: ReturnType<typeof importMcpServer> | undefined;
let httpModPromise: ReturnType<typeof importStreamableHttp> | undefined;

const loadMcpServer = () => (mcpModPromise ??= importMcpServer());
const loadStreamableHttp = () => (httpModPromise ??= importStreamableHttp());

export async function createAgentsMcpServer(
  agents: AgentService,
  sessionId: string,
  mode: AgentsMcpMode = 'agent',
): Promise<McpServer> {
  const { McpServer } = await loadMcpServer();
  const server = new McpServer({ name: AGENTS_MCP_NAME, version: '1.0.0' });

  if (mode === 'chat' || mode === 'lumy') {
    server.registerTool(
      'list_agents',
      {
        description:
          'Liste tous les agents Lumio actuellement créés (id, nom, rôle, fournisseur, modèle, planification).',
        inputSchema: {},
      },
      () => {
        const all = agents.list();
        if (!all.length) return text('Aucun agent créé dans Lumio.');
        return text(
          all
            .map((a) => {
              const parts = [
                `${a.name} (id: ${a.id})`,
                ...(a.role ? [a.role] : []),
                `fournisseur: ${a.provider}${a.model ? ` (${a.model})` : ''}`,
                `MCP: ${a.mcp ? 'oui' : 'non'}`,
                `équipe: ${a.talk ? 'oui' : 'non'}`,
                ...(a.schedule
                  ? [`cron ${a.scheduleEnabled ? 'actif' : 'inactif'}: ${a.schedule}`]
                  : []),
              ];
              return `- ${parts.join(' | ')}`;
            })
            .join('\n'),
        );
      },
    );

    server.registerTool(
      'get_agent',
      {
        description:
          'Lit la configuration complète d’un agent Lumio existant (rôle, instructions, mission, contexte, fournisseur, modèle, effort, MCP, équipe, planification) par son nom ou son identifiant. À appeler avant update_agent pour préserver le contenu existant.',
        inputSchema: {
          agent: z
            .string()
            .min(1)
            .max(120)
            .describe('Nom exact (insensible à la casse) ou identifiant de l’agent'),
        },
      },
      ({ agent }) => {
        const found = resolveAgent(agents, agent);
        if (!found) return text(unknownAgentMessage(agents, agent), true);
        return text(JSON.stringify(found, null, 2));
      },
    );

    server.registerTool(
      'update_agent',
      {
        description:
          'Modifie un agent Lumio existant (nom, rôle, instructions, mission, contexte, fournisseur, modèle, effort, accès MCP, discussion entre agents, planification cron). Seuls les champs fournis sont mis à jour ; les changements sont enregistrés et visibles immédiatement dans Lumio.',
        inputSchema: {
          agent: z
            .string()
            .min(1)
            .max(120)
            .describe('Nom exact (insensible à la casse) ou identifiant de l’agent à modifier'),
          name: AgentName.optional().describe('Nouveau nom de l’agent (unique)'),
          role: z.string().max(300).optional().describe('Rôle en une phrase'),
          instructions: AgentText.optional().describe(
            'Instructions complètes (ton, règles, limites)',
          ),
          mission: AgentText.optional().describe('Mission complète accomplie à chaque exécution'),
          context: AgentContext.optional().describe(
            'Contexte complet (connaissances, notes, références)',
          ),
          provider: Provider.optional().describe('Fournisseur (claude, codex, agy, ollama)'),
          model: z
            .string()
            .max(120)
            .nullable()
            .optional()
            .describe('Identifiant du modèle, ou null pour le défaut'),
          effort: Effort.nullable()
            .optional()
            .describe('Niveau d’effort (low, medium, high, max), ou null pour le défaut'),
          mcp: z
            .boolean()
            .optional()
            .describe('Accès aux serveurs MCP globaux et au navigateur intégré'),
          talk: z.boolean().optional().describe('Autoriser la discussion avec les autres agents'),
          projectId: z
            .string()
            .min(1)
            .nullable()
            .optional()
            .describe('Agent code : identifiant du projet Lumio dans lequel il travaille, ou null'),
          schedule: CronExpr.nullable()
            .optional()
            .describe('Expression cron à 5 champs (min heure jour mois jour-semaine), ou null'),
          scheduleEnabled: z
            .boolean()
            .optional()
            .describe('Activer ou désactiver la planification cron'),
          freshSessionOnCron: z
            .boolean()
            .optional()
            .describe('Repartir d’un contexte moteur neuf à chaque exécution planifiée'),
        },
      },
      async (input) => {
        const found = resolveAgent(agents, input.agent);
        if (!found) return text(unknownAgentMessage(agents, input.agent), true);
        const raw: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(input)) {
          if (k !== 'agent' && v !== undefined) raw[k] = v;
        }
        const changed = Object.keys(raw);
        if (changed.length === 0) return text('Aucun champ à modifier n’a été fourni.', true);
        try {
          const patch = AgentPatch.parse(raw);
          const updated = await agents.update(found.id, patch);
          return text(
            `Agent « ${updated.name} » (${updated.id}) mis à jour. Champs modifiés : ${changed.join(', ')}.`,
          );
        } catch (e) {
          return text(e instanceof Error ? e.message : String(e), true);
        }
      },
    );

    if (mode === 'lumy') {
      server.registerTool(
        'create_agent',
        {
          description:
            'Crée un nouvel agent Lumio (nom, rôle, instructions, mission, contexte, fournisseur, modèle, accès MCP, planification cron).',
          inputSchema: {
            name: AgentName.describe('Nom unique de l’agent'),
            role: z.string().max(300).optional().describe('Rôle en une phrase'),
            instructions: AgentText.optional().describe('Instructions (ton, règles, limites)'),
            mission: AgentText.optional().describe('Mission accomplie à chaque exécution'),
            context: AgentContext.optional().describe('Connaissances, notes, références'),
            provider: Provider.optional().describe('Fournisseur (défaut : claude)'),
            model: z.string().max(120).nullable().optional(),
            effort: Effort.nullable().optional(),
            mcp: z.boolean().optional().describe('Accès MCP globaux et navigateur'),
            talk: z.boolean().optional().describe('Discussion inter-agents'),
            projectId: z.string().min(1).nullable().optional(),
            schedule: CronExpr.nullable().optional(),
            scheduleEnabled: z.boolean().optional(),
          },
        },
        (input) => {
          try {
            const clean = Object.fromEntries(
              Object.entries(input).filter(([, v]) => v !== undefined),
            );
            const created = agents.create(AgentDraft.parse(clean));
            return text(`Agent « ${created.name} » créé (id: ${created.id}).`);
          } catch (e) {
            return text(e instanceof Error ? e.message : String(e), true);
          }
        },
      );

      server.registerTool(
        'run_agent',
        {
          description:
            'Déclenche immédiatement l’exécution de la mission d’un agent Lumio existant.',
          inputSchema: {
            agent: z.string().min(1).max(120).describe('Nom ou identifiant de l’agent'),
          },
        },
        async ({ agent }) => {
          const found = resolveAgent(agents, agent);
          if (!found) return text(unknownAgentMessage(agents, agent), true);
          try {
            const res = await agents.run(found.id, 'manual');
            return text(`Agent « ${res.agent.name} » lancé (session ${res.session.id}).`);
          } catch (e) {
            return text(e instanceof Error ? e.message : String(e), true);
          }
        },
      );

      server.registerTool(
        'ask_agent',
        {
          description:
            'Envoie une demande à un agent Lumio (par son nom ou id) et attend sa réponse complète.',
          inputSchema: {
            agent: z.string().min(1).max(120).describe('Nom ou identifiant de l’agent destinataire'),
            message: z.string().min(1).max(20_000).describe('Demande claire et autonome'),
          },
        },
        async ({ agent, message }) => {
          const found = resolveAgent(agents, agent);
          if (!found) return text(unknownAgentMessage(agents, agent), true);
          try {
            return text(await agents.ask(sessionId, found.name, message));
          } catch (e) {
            return text(e instanceof Error ? e.message : String(e), true);
          }
        },
      );
    }

    return server;
  }

  server.registerTool(
    'list_agents',
    {
      description:
        'Liste les autres agents de Lumio joignables avec ask_agent : nom, rôle, planification.',
      inputSchema: {},
    },
    () => {
      const me = agents.ofSession(sessionId);
      const others = agents.list().filter((a) => a.talk && a.id !== me?.id);
      if (!others.length) return text('Aucun autre agent disponible.');
      return text(
        others
          .map(
            (a) =>
              `- ${a.name}${a.role ? ` — ${a.role}` : ''}${a.scheduleEnabled && a.schedule ? ` (planifié : ${a.schedule})` : ''}`,
          )
          .join('\n'),
      );
    },
  );
  server.registerTool(
    'ask_agent',
    {
      description:
        'Écrit à un autre agent (par son nom) et attend sa réponse. Le message apparaît dans sa conversation ; il répond avec son propre contexte et ses outils. À utiliser pour déléguer une sous-tâche ou demander une information relevant de son rôle.',
      inputSchema: {
        agent: z.string().min(1).max(60).describe('Nom exact de l’agent destinataire'),
        message: z.string().min(1).max(20_000).describe('Demande claire et autonome'),
      },
    },
    async ({ agent, message }) => {
      try {
        return text(await agents.ask(sessionId, agent, message));
      } catch (e) {
        return text(e instanceof Error ? e.message : String(e), true);
      }
    },
  );
  return server;
}

export function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Requête trop volumineuse'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON invalide'));
      }
    });
    req.on('error', reject);
  });
}

/** Point d'accès HTTP local du MCP des agents (Streamable HTTP, sans état). `false` si la requête ne le concerne pas. */
export function createAgentsMcpHandler(opts: {
  agents: AgentService;
  secret: string;
  logger: Logger;
  /** Indique si la session appelante est une conversation Chat classique (accès lecture/modification d'agents). */
  isChatSession?: (sessionId: string) => boolean;
  /** Indique si la session appelante appartient à Lumy (accès complet : création, lancement, discussion). */
  isLumySession?: (sessionId: string) => boolean;
}): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== AGENTS_MCP_PATH) return false;
    const sessionId = authorized(opts.secret, req);
    const mode: AgentsMcpMode | null = !sessionId
      ? null
      : opts.isLumySession?.(sessionId)
        ? 'lumy'
        : opts.agents.ofSession(sessionId)
          ? 'agent'
          : opts.isChatSession?.(sessionId)
            ? 'chat'
            : null;
    if (!sessionId || !mode) {
      res.writeHead(401, { 'content-type': 'text/plain' }).end('Jeton invalide');
      return true;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain' }).end('POST uniquement');
      return true;
    }
    void (async () => {
      const { StreamableHTTPServerTransport } = await loadStreamableHttp();
      const server = await createAgentsMcpServer(opts.agents, sessionId, mode);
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
        opts.logger.warn('MCP agents : requête refusée', {
          error: e instanceof Error ? e.message : String(e),
        });
        if (!res.headersSent)
          res.writeHead(400, { 'content-type': 'text/plain' }).end('Requête invalide');
      }
    })();
    return true;
  };
}
