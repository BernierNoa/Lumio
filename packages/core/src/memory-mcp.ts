import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { authorized, readJson, text } from './agents-mcp';
import type { Logger } from './logger';
import { MEMORY_ITEM_MAX_CHARS, type MemoryService } from './memory';

export const MEMORY_MCP_NAME = 'lumio_memory';
export const MEMORY_MCP_PATH = '/mcp/memory';

export async function createMemoryMcpServer(
  memory: MemoryService,
  scopeId: string,
): Promise<McpServer> {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const server = new McpServer({ name: MEMORY_MCP_NAME, version: '1.0.0' });

  server.registerTool(
    'remember',
    {
      description: `Enregistre un fait DURABLE et court (≤ ${MEMORY_ITEM_MAX_CHARS} caractères) : préférence de l'utilisateur, décision, convention de projet. Pas de détails temporaires ni de secrets. Un fait par appel.`,
      inputSchema: {
        fact: z.string().min(1).max(1000).describe('Le fait, une phrase autonome'),
        scope: z
          .enum(['global', 'project'])
          .default('global')
          .describe('global = toutes les conversations ; project = ce projet seulement'),
        pinned: z.boolean().optional().describe('Toujours injecté en priorité'),
      },
    },
    ({ fact, scope, pinned }) => {
      try {
        const m = memory.remember(fact, { scope, scopeId, ...(pinned ? { pinned } : {}) });
        return text(`Mémorisé (${m.scope}, id ${m.id}).`);
      } catch (e) {
        return text(e instanceof Error ? e.message : String(e), true);
      }
    },
  );

  server.registerTool(
    'recall',
    {
      description:
        'Cherche dans la mémoire par mots-clés (ou liste tout si la requête est vide). Utile quand le bloc de mémoire initial ne contient pas le fait voulu.',
      inputSchema: { query: z.string().max(200).default('') },
    },
    ({ query }) => {
      const items = query.trim()
        ? memory.search(query, scopeId)
        : memory.list(scopeId).slice(0, 30);
      return text(
        items.length
          ? items.map((i) => `- ${i.content} (id ${i.id})`).join('\n')
          : 'Aucun résultat.',
      );
    },
  );

  server.registerTool(
    'forget',
    {
      description: 'Supprime un fait par identifiant, ou tous ceux contenant le texte donné.',
      inputSchema: { target: z.string().min(1).max(300) },
    },
    ({ target }) => {
      const n = memory.forget(target, scopeId);
      return text(n ? `${n} fait(s) oublié(s).` : 'Rien ne correspond.', !n);
    },
  );

  return server;
}

/** Point d'accès HTTP local du MCP mémoire (Streamable HTTP, sans état). `false` si la requête ne le concerne pas. */
export function createMemoryMcpHandler(opts: {
  memory: MemoryService;
  secret: string;
  logger: Logger;
  /** Retourne la portée « projet » de la session, ou `null` si la session n'est pas éligible. */
  scopeOf: (sessionId: string) => string | null;
}): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== MEMORY_MCP_PATH) return false;
    const sessionId = authorized(opts.secret, req);
    const scopeId = sessionId ? opts.scopeOf(sessionId) : null;
    if (!sessionId || scopeId === null) {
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
      const server = await createMemoryMcpServer(opts.memory, scopeId);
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
        opts.logger.warn('MCP mémoire : requête refusée', {
          error: e instanceof Error ? e.message : String(e),
        });
        if (!res.headersSent)
          res.writeHead(400, { 'content-type': 'text/plain' }).end('Requête invalide');
      }
    })();
    return true;
  };
}
