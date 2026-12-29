import { MemoryCategory, type MemoryScope } from '@lumio/protocol';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { authorized, readJson, text } from './agents-mcp';
import type { Logger } from './logger';
import { MEMORY_ITEM_MAX_CHARS, type MemoryItem, type MemoryService } from './memory';

export const MEMORY_MCP_NAME = 'lumio_memory';
export const MEMORY_MCP_PATH = '/mcp/memory';

const DAY_MS = 86_400_000;

export interface MemoryMcpSessionContext {
  sessionId: string;
  scopeId: string;
  agentScopeId?: string;
  readOnly?: boolean;
}

export interface MemoryMcpEvent {
  sessionId: string;
  action: 'added' | 'updated' | 'superseded' | 'forgotten';
  item: Pick<MemoryItem, 'id' | 'content' | 'category'>;
  previousContent?: string;
}

function fmtDate(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

const importMcpServer = () => import('@modelcontextprotocol/sdk/server/mcp.js');
const importStreamableHttp = () => import('@modelcontextprotocol/sdk/server/streamableHttp.js');
let mcpModPromise: ReturnType<typeof importMcpServer> | undefined;
let httpModPromise: ReturnType<typeof importStreamableHttp> | undefined;

const loadMcpServer = () => (mcpModPromise ??= importMcpServer());
const loadStreamableHttp = () => (httpModPromise ??= importStreamableHttp());

export async function createMemoryMcpServer(
  memory: MemoryService,
  ctx: MemoryMcpSessionContext,
  onEvent?: (ev: MemoryMcpEvent) => void,
): Promise<McpServer> {
  const { McpServer } = await loadMcpServer();
  const server = new McpServer({ name: MEMORY_MCP_NAME, version: '2.0.0' });
  const extraScopes = ctx.agentScopeId ? [ctx.agentScopeId] : [];

  if (!ctx.readOnly) {
    server.registerTool(
      'remember',
      {
        description:
          `Enregistre un fait DURABLE (≤ ${MEMORY_ITEM_MAX_CHARS} car.) : préférence, profil, décision, objectif, convention de projet ou procédure. ` +
          'Jamais de secrets ni de détails temporaires de debug. Utilise `replacesId` pour mettre à jour un fait existant qui a évolué.',
        inputSchema: {
          fact: z.string().min(1).max(1000).describe('Le fait, une phrase autonome et claire'),
          scope: z
            .enum(['global', 'project', 'agent'])
            .default('global')
            .describe(
              'global = toutes les conversations ; project = ce projet seulement ; agent = mémoire privée de cet agent',
            ),
          category: MemoryCategory.optional().describe(
            'profile, preference, decision, project, goal, procedure, fact',
          ),
          tags: z.array(z.string().max(60)).max(10).optional().describe('Mots-clés thématiques'),
          entities: z
            .array(z.string().max(60))
            .max(10)
            .optional()
            .describe('Entités nommées (projets, écoles, outils, personnes…)'),
          importance: z.number().int().min(1).max(5).optional().describe('Importance de 1 à 5'),
          pinned: z.boolean().optional().describe('Toujours injecté en priorité dans le bloc Core'),
          expiresInDays: z
            .number()
            .int()
            .min(1)
            .max(365)
            .optional()
            .describe('Archive automatiquement le fait après N jours (pour les contextes temporaires)'),
          replacesId: z
            .string()
            .optional()
            .describe('ID d’un ancien fait que celui-ci remplace (conserve l’historique)'),
        },
      },
      ({ fact, scope, category, tags, entities, importance, pinned, expiresInDays, replacesId }) => {
        try {
          const targetScope: MemoryScope = scope;
          const targetScopeId =
            targetScope === 'global'
              ? ''
              : targetScope === 'agent'
                ? (ctx.agentScopeId ?? '')
                : ctx.scopeId;

          const previous = replacesId ? memory.get(replacesId) : undefined;
          // Détection douce de quasi-doublon avant insertion (si pas de remplacement explicite)
          if (!replacesId) {
            const near = memory.findSimilar(fact, targetScopeId, { threshold: 0.88, limit: 2 });
            if (near.length && near[0]!.item.content.toLowerCase() !== fact.trim().toLowerCase()) {
              const dup = near[0]!.item;
              return text(
                `Un fait très similaire existe déjà (id ${dup.id}) : « ${dup.content} ». ` +
                  `Utilise \`update\` sur cet id ou rappelle \`remember\` avec \`replacesId: "${dup.id}"\` pour le remplacer proprement.`,
              );
            }
          }

          const m = memory.remember(fact, {
            scope: targetScope,
            scopeId: targetScopeId,
            category,
            tags,
            entities,
            importance,
            pinned,
            sourceType: 'mcp',
            sessionId: ctx.sessionId,
            expiresAt: expiresInDays ? Date.now() + expiresInDays * DAY_MS : null,
            ...(replacesId ? { replacesId } : {}),
          });
          onEvent?.({
            sessionId: ctx.sessionId,
            action: previous ? 'superseded' : 'added',
            item: m,
            ...(previous ? { previousContent: previous.content } : {}),
          });
          return text(
            previous
              ? `Fait mis à jour (${m.scope}/${m.category}, id ${m.id}, remplace ${previous.id}).`
              : `Mémorisé (${m.scope}/${m.category}, id ${m.id}).`,
          );
        } catch (e) {
          return text(e instanceof Error ? e.message : String(e), true);
        }
      },
    );

    server.registerTool(
      'update',
      {
        description:
          'Modifie un fait existant par son identifiant (contenu, catégorie, tags, importance ou épinglage) sans le supprimer.',
        inputSchema: {
          id: z.string().min(1).describe('Identifiant du fait à modifier'),
          content: z.string().min(1).max(1000).optional(),
          category: MemoryCategory.optional(),
          tags: z.array(z.string().max(60)).max(10).optional(),
          entities: z.array(z.string().max(60)).max(10).optional(),
          importance: z.number().int().min(1).max(5).optional(),
          pinned: z.boolean().optional(),
        },
      },
      ({ id, content, category, tags, entities, importance, pinned }) => {
        try {
          const prev = memory.get(id);
          const updated = memory.update(id, {
            ...(content !== undefined ? { content } : {}),
            ...(category !== undefined ? { category } : {}),
            ...(tags !== undefined ? { tags } : {}),
            ...(entities !== undefined ? { entities } : {}),
            ...(importance !== undefined ? { importance } : {}),
            ...(pinned !== undefined ? { pinned } : {}),
          });
          onEvent?.({
            sessionId: ctx.sessionId,
            action: 'updated',
            item: updated,
            ...(prev ? { previousContent: prev.content } : {}),
          });
          return text(`Fait modifié (id ${updated.id}) : ${updated.content}`);
        } catch (e) {
          return text(e instanceof Error ? e.message : String(e), true);
        }
      },
    );

    server.registerTool(
      'forget',
      {
        description:
          'Archive (oublie) un fait par identifiant exact, ou par recherche texte. Par sécurité, si plusieurs faits correspondent à un texte, renvoie la liste des candidats sauf si `confirmAll: true`.',
        inputSchema: {
          target: z.string().min(1).max(300),
          confirmAll: z
            .boolean()
            .optional()
            .describe('Obligatoire pour oublier plusieurs faits correspondant au même texte'),
        },
      },
      ({ target, confirmAll }) => {
        const prev = memory.get(target.trim());
        const n = memory.forget(target, ctx.scopeId, { safe: true, confirmAll });
        if (n < 0) {
          const cands = memory.findForgetCandidates(target, ctx.scopeId, 8);
          return text(
            `Plusieurs faits (${Math.abs(n)}) correspondent à « ${target} ». Précise l'id exact ou passe confirmAll: true :\n` +
              cands.map((c) => `- [${c.id}] ${c.content}`).join('\n'),
          );
        }
        if (n > 0) {
          onEvent?.({
            sessionId: ctx.sessionId,
            action: 'forgotten',
            item: prev ?? { id: target, content: target, category: 'fact' },
          });
          return text(`${n} fait(s) archivé(s) dans la corbeille mémoire.`);
        }
        return text('Rien ne correspond.', true);
      },
    );
  }

  server.registerTool(
    'recall',
    {
      description:
        'Recherche hybride (sémantique FR/EN + mots-clés + graphe d’entités) dans la mémoire durable. ' +
        'Passe `mode: "topics"` pour lister les thèmes existants, ou `includeSessions: true` pour chercher aussi dans les conversations passées.',
      inputSchema: {
        query: z.string().max(300).default(''),
        mode: z.enum(['search', 'topics']).default('search'),
        category: MemoryCategory.optional(),
        tag: z.string().max(60).optional(),
        limit: z.number().int().min(1).max(25).default(8),
        includeSessions: z.boolean().default(false),
      },
    },
    async ({ query, mode, category, tag, limit, includeSessions }) => {
      if (mode === 'topics') {
        const topics = memory.listTopics(ctx.scopeId, extraScopes, 25);
        return text(
          topics.length
            ? topics.map((t) => `- ${t.name} (${t.count})`).join('\n')
            : 'Aucun thème en mémoire.',
        );
      }

      const items = query.trim()
        ? (
            await memory.searchHybrid(query, ctx.scopeId, limit, {
              extraScopeIds: extraScopes,
              category,
              tag,
            })
          ).map((h) => h.item)
        : memory
            .list(ctx.scopeId, extraScopes)
            .filter((i) => (!category || i.category === category))
            .slice(0, Math.max(limit, 20));

      const sections: string[] = [];
      if (items.length) {
        sections.push(
          items
            .map(
              (i) =>
                `- [${i.id} | ${i.category} | ${i.scope} | ${fmtDate(i.updatedAt)}] ${i.content}`,
            )
            .join('\n'),
        );
      }
      if (includeSessions) {
        const sessHits = memory.searchSessions(query, 5, ctx.sessionId);
        if (sessHits.length) {
          sections.push(
            'Conversations passées :\n' +
              sessHits
                .map((s) => `- [${fmtDate(s.updatedAt)} · ${s.title}] ${s.summary}`)
                .join('\n'),
          );
        }
      }
      return text(sections.length ? sections.join('\n\n') : 'Aucun résultat.');
    },
  );

  server.registerTool(
    'recall_sessions',
    {
      description:
        'Mémoire épisodique : cherche dans les conversations précédentes (résumés et messages historiques) par mots-clés ou liste les conversations récentes si la requête est vide.',
      inputSchema: {
        query: z.string().max(300).default(''),
        limit: z.number().int().min(1).max(12).default(6),
      },
    },
    ({ query, limit }) => {
      const hits = memory.searchSessions(query, limit, ctx.sessionId);
      return text(
        hits.length
          ? hits
              .map(
                (s) =>
                  `- [${fmtDate(s.updatedAt)} · ${s.title} (${s.source})] ${s.summary}`,
              )
              .join('\n')
          : 'Aucune conversation passée correspondante.',
      );
    },
  );

  return server;
}

/** Point d'accès HTTP local du MCP mémoire (Streamable HTTP, sans état). `false` si la requête ne le concerne pas. */
export function createMemoryMcpHandler(opts: {
  memory: MemoryService;
  secret: string;
  logger: Logger;
  /** Retourne le contexte mémoire de la session, ou `null` si la session n'est pas éligible. */
  contextOf: (sessionId: string) => MemoryMcpSessionContext | null;
  onEvent?: (ev: MemoryMcpEvent) => void;
}): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== MEMORY_MCP_PATH) return false;
    const sessionId = authorized(opts.secret, req);
    const ctx = sessionId ? opts.contextOf(sessionId) : null;
    if (!sessionId || ctx === null) {
      res.writeHead(401, { 'content-type': 'text/plain' }).end('Jeton invalide');
      return true;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain' }).end('POST uniquement');
      return true;
    }
    void (async () => {
      const { StreamableHTTPServerTransport } = await loadStreamableHttp();
      const server = await createMemoryMcpServer(opts.memory, ctx, opts.onEvent);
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
