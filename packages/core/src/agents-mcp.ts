import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { AgentService } from './agents';
import type { Logger } from './logger';

/** Nom du serveur dans les sessions d'agents (outils `mcp__lumio_agents__ask_agent`…). */
export const AGENTS_MCP_NAME = 'lumio_agents';
export const AGENTS_MCP_PATH = '/mcp/agents';
/** En-tête qui porte la session appelante ; le jeton Bearer en est la signature (HMAC). */
export const AGENTS_SESSION_HEADER = 'x-lumio-session';
const MAX_BODY = 1024 * 1024;

/** Jeton propre à une session d'agent : un agent ne peut pas se faire passer pour un autre. */
export function agentToken(secret: string, sessionId: string): string {
  return createHmac('sha256', secret).update(sessionId).digest('hex');
}

function authorized(secret: string, req: IncomingMessage): string | null {
  const sessionId = req.headers[AGENTS_SESSION_HEADER];
  const given = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
  if (typeof sessionId !== 'string' || !sessionId || !given) return null;
  const a = Buffer.from(agentToken(secret, sessionId));
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b) ? sessionId : null;
}

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };
const text = (t: string, isError = false): ToolResult => ({
  content: [{ type: 'text', text: t }],
  ...(isError ? { isError } : {}),
});

export async function createAgentsMcpServer(
  agents: AgentService,
  sessionId: string,
): Promise<McpServer> {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const server = new McpServer({ name: AGENTS_MCP_NAME, version: '1.0.0' });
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

function readJson(req: IncomingMessage): Promise<unknown> {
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
}): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== AGENTS_MCP_PATH) return false;
    const sessionId = authorized(opts.secret, req);
    if (!sessionId || !opts.agents.ofSession(sessionId)) {
      res.writeHead(401, { 'content-type': 'text/plain' }).end('Jeton invalide');
      return true;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain' }).end('POST uniquement');
      return true;
    }
    void (async () => {
      const { StreamableHTTPServerTransport } =
        await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
      const server = await createAgentsMcpServer(opts.agents, sessionId);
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
