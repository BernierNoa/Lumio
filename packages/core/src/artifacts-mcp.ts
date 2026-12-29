import {
  ArtifactContent,
  ArtifactKind,
  ArtifactTitle,
  type ArtifactDetail,
  type ArtifactInfo,
} from '@lumio/protocol';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { authorized, readJson, text } from './agents-mcp';
import type { ArtifactService } from './artifacts';
import type { Logger } from './logger';

/** Serveur MCP des artéfacts, proposé aux conversations Chat et Code (outils `mcp__lumio_artifacts__*`). */
export const ARTIFACTS_MCP_NAME = 'lumio_artifacts';
export const ARTIFACTS_MCP_PATH = '/mcp/artifacts';

export interface ArtifactsMcpEvent {
  sessionId: string;
  action: 'created' | 'updated' | 'deleted';
  artifact: ArtifactInfo;
}

/** Fiche sans contenu (les événements de conversation n'embarquent jamais le contenu de l'artéfact). */
export function artifactInfoOf(d: ArtifactDetail): ArtifactInfo {
  return {
    id: d.id,
    sessionId: d.sessionId,
    title: d.title,
    kind: d.kind,
    version: d.version,
    shared: d.shared,
    sharePath: d.sharePath,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

const KIND_LABEL: Record<ArtifactKind, string> = {
  html: 'page HTML',
  markdown: 'document Markdown',
  svg: 'image SVG',
};

const summarize = (a: ArtifactInfo): string =>
  `- « ${a.title} » (id: ${a.id}) | ${KIND_LABEL[a.kind]} | version ${a.version} | ${
    a.shared ? 'partagé' : 'privé'
  } | mis à jour ${new Date(a.updatedAt).toISOString()}`;

const importMcpServer = () => import('@modelcontextprotocol/sdk/server/mcp.js');
const importStreamableHttp = () => import('@modelcontextprotocol/sdk/server/streamableHttp.js');
let mcpModPromise: ReturnType<typeof importMcpServer> | undefined;
let httpModPromise: ReturnType<typeof importStreamableHttp> | undefined;

const loadMcpServer = () => (mcpModPromise ??= importMcpServer());
const loadStreamableHttp = () => (httpModPromise ??= importStreamableHttp());

export async function createArtifactsMcpServer(
  artifacts: ArtifactService,
  sessionId: string,
  onEvent?: (ev: ArtifactsMcpEvent) => void,
) {
  const { McpServer } = await loadMcpServer();
  const server = new McpServer({ name: ARTIFACTS_MCP_NAME, version: '1.0.0' });
  const fail = (e: unknown) => text(e instanceof Error ? e.message : String(e), true);
  /** Un agent ne lit et ne modifie que les artéfacts de sa propre conversation. */
  const own = (id: string): ArtifactDetail | null => {
    try {
      const a = artifacts.get(id);
      return a.sessionId === sessionId ? a : null;
    } catch {
      return null;
    }
  };
  const unknown = (id: string) =>
    text(
      `Artéfact introuvable dans cette conversation : ${id}. Utilise list_artifacts pour voir ceux de cette conversation.`,
      true,
    );

  server.registerTool(
    'list_artifacts',
    {
      description:
        'Liste les artéfacts persistants de cette conversation (id, titre, type, version, partage). Le contenu se lit avec get_artifact.',
      inputSchema: {},
    },
    () => {
      const all = artifacts.listForSession(sessionId);
      return text(
        all.length ? all.map(summarize).join('\n') : 'Aucun artéfact dans cette conversation.',
      );
    },
  );

  server.registerTool(
    'get_artifact',
    {
      description:
        'Lit le contenu complet d’un artéfact de cette conversation (à appeler avant de le modifier avec update_artifact).',
      inputSchema: { artifactId: z.string().min(1).max(200).describe('Identifiant de l’artéfact') },
    },
    ({ artifactId }) => {
      const a = own(artifactId);
      if (!a) return unknown(artifactId);
      return text(
        `Artéfact « ${a.title} » (id: ${a.id}) — ${KIND_LABEL[a.kind]}, version ${a.version}, ${
          a.shared ? 'partagé' : 'privé'
        }.\n\n${a.content}`,
      );
    },
  );

  server.registerTool(
    'create_artifact',
    {
      description:
        'Crée un artéfact persistant affiché dans la conversation et l’onglet Artifacts de Lumio : ' +
        '« html » = page web interactive autonome (CSS/JS en ligne, ressources https autorisées, responsive), ' +
        '« markdown » = document structuré, « svg » = image vectorielle. ' +
        'À utiliser dès que l’utilisateur demande une page, une maquette, un tableau de bord, un document, un diagramme ou un outil interactif ; si tu as cherché des informations sur Internet, synthétise-les dans l’artéfact. ' +
        'N’y mets jamais de secrets ni de données sensibles. L’utilisateur peut l’ouvrir, le télécharger et le partager par lien. ' +
        'Renvoie un identifiant à réutiliser avec update_artifact pour itérer.',
      inputSchema: {
        title: ArtifactTitle.describe('Titre court et descriptif'),
        kind: ArtifactKind.describe('Type : html, markdown ou svg'),
        content: ArtifactContent.describe('Contenu complet de l’artéfact'),
      },
    },
    ({ title, kind, content }) => {
      try {
        const created = artifacts.create({ sessionId, title, kind, content });
        const info = artifactInfoOf(created);
        onEvent?.({ sessionId, action: 'created', artifact: info });
        return text(
          `Artéfact « ${created.title} » créé (id: ${created.id}, ${KIND_LABEL[created.kind]}, version ${created.version}). ` +
            'Il est visible dans la conversation et dans l’onglet Artifacts de Lumio ; l’utilisateur peut le partager par lien. ' +
            'Pour l’améliorer, rappelle update_artifact avec cet identifiant.',
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'update_artifact',
    {
      description:
        'Met à jour le titre et/ou le contenu d’un artéfact de cette conversation (incrémente sa version ; le lien de partage éventuel reste le même). ' +
        'Fournis le contenu complet, pas un diff.',
      inputSchema: {
        artifactId: z.string().min(1).max(200).describe('Identifiant de l’artéfact'),
        title: ArtifactTitle.optional().describe('Nouveau titre'),
        content: ArtifactContent.optional().describe('Nouveau contenu complet'),
      },
    },
    ({ artifactId, title, content }) => {
      const current = own(artifactId);
      if (!current) return unknown(artifactId);
      if (title === undefined && content === undefined)
        return text('Aucun champ à modifier (titre ou contenu requis).', true);
      try {
        const updated = artifacts.update(artifactId, {
          ...(title !== undefined ? { title } : {}),
          ...(content !== undefined ? { content } : {}),
        });
        onEvent?.({ sessionId, action: 'updated', artifact: artifactInfoOf(updated) });
        return text(
          `Artéfact « ${updated.title} » mis à jour (id: ${updated.id}, version ${updated.version}).`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'delete_artifact',
    {
      description:
        'Supprime définitivement un artéfact de cette conversation (et son lien de partage).',
      inputSchema: { artifactId: z.string().min(1).max(200).describe('Identifiant de l’artéfact') },
    },
    ({ artifactId }) => {
      const current = own(artifactId);
      if (!current) return unknown(artifactId);
      try {
        const removed = artifacts.remove(artifactId);
        onEvent?.({ sessionId, action: 'deleted', artifact: removed });
        return text(`Artéfact « ${current.title} » supprimé.`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}

/** Point d'accès HTTP local du MCP des artéfacts (Streamable HTTP, sans état). */
export function createArtifactsMcpHandler(opts: {
  artifacts: ArtifactService;
  secret: string;
  logger: Logger;
  isEligibleSession: (sessionId: string) => boolean;
  onEvent?: (ev: ArtifactsMcpEvent) => void;
}): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== ARTIFACTS_MCP_PATH) return false;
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
      const server = await createArtifactsMcpServer(opts.artifacts, sessionId, opts.onEvent);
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
        opts.logger.warn('MCP artéfacts : requête refusée', {
          error: e instanceof Error ? e.message : String(e),
        });
        if (!res.headersSent)
          res.writeHead(400, { 'content-type': 'text/plain' }).end('Requête invalide');
      }
    })();
    return true;
  };
}
