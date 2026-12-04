import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BrowserKey, BrowserRef, BrowserUrl, type BrowserReply } from '@lumio/protocol';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { Logger } from '../logger';
import type { BrowserBackend, BrowserCall } from './remote-browser';

/** Nom du serveur dans les sessions (préfixe des outils : `mcp__lumio_browser__browser_navigate`…). */
export const BROWSER_MCP_NAME = 'lumio_browser';
export const BROWSER_MCP_PATH = '/mcp/browser';
const MAX_BODY = 1024 * 1024;

type ToolResult = {
  content: Array<
    { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
  >;
  isError?: boolean;
};

const describe = (r: BrowserReply) =>
  r.state ? `Page : « ${r.state.title || 'sans titre'} » (${r.state.url || 'about:blank'})` : '';

/** Déduit le type MIME d'une capture encodée en base64 (JPEG commence par `0xFF 0xD8` → `/9j/`). */
export function detectImageMime(base64: string): 'image/jpeg' | 'image/png' {
  return base64.startsWith('/9j/') ? 'image/jpeg' : 'image/png';
}

/** Outils du navigateur intégré, exposés à l'agent. Une erreur devient un résultat lisible (`isError`), jamais une exception. */
export async function createBrowserMcpServer(backend: BrowserBackend): Promise<McpServer> {
  // Import différé : le SDK MCP ne sert qu'à la première requête de l'agent.
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const server = new McpServer({ name: BROWSER_MCP_NAME, version: '1.0.0' });
  const run = async (
    call: BrowserCall,
    format: (r: BrowserReply) => ToolResult,
  ): Promise<ToolResult> => {
    try {
      return format(await backend.call(call, 'agent'));
    } catch (e) {
      return {
        isError: true,
        content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }],
      };
    }
  };
  const text = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] });

  server.registerTool(
    'browser_navigate',
    {
      description:
        "Ouvre une adresse http(s) dans le navigateur intégré de Lumio (visible par l'utilisateur) et attend le chargement. Ensuite, utilise browser_snapshot pour lire la page.",
      inputSchema: { url: BrowserUrl.describe('Adresse complète, ex. http://localhost:5173/') },
    },
    ({ url }) => run({ op: 'navigate', url }, (r) => text(`Chargée. ${describe(r)}`)),
  );
  server.registerTool(
    'browser_snapshot',
    {
      description:
        'Lit la page courante : titre, URL, éléments interactifs numérotés ([e12] bouton « Envoyer ») et texte visible. Les références servent à browser_click et browser_type ; refais une lecture après chaque changement de page.',
      inputSchema: {},
    },
    () => run({ op: 'snapshot' }, (r) => text(r.snapshot ?? '')),
  );
  server.registerTool(
    'browser_click',
    {
      description:
        'Clique sur un élément de la dernière lecture (browser_snapshot), par sa référence.',
      inputSchema: { ref: BrowserRef.describe('Référence, ex. e12') },
    },
    ({ ref }) => run({ op: 'click', ref }, (r) => text(`Clic sur ${ref}. ${describe(r)}`)),
  );
  server.registerTool(
    'browser_type',
    {
      description:
        'Remplace le contenu d’un champ de saisie (référence de browser_snapshot) par le texte donné ; submit=true appuie ensuite sur Entrée.',
      inputSchema: {
        ref: BrowserRef.describe('Référence du champ, ex. e4'),
        text: z.string().max(10_000),
        submit: z.boolean().optional(),
      },
    },
    ({ ref, text: value, submit }) =>
      run({ op: 'type', ref, text: value, submit: submit ?? false }, (r) =>
        text(`Saisi dans ${ref}${submit ? ' puis Entrée' : ''}. ${describe(r)}`),
      ),
  );
  server.registerTool(
    'browser_press_key',
    {
      description: 'Appuie sur une touche dans la page (Entrée, Tab, Échap, flèches…).',
      inputSchema: { key: BrowserKey },
    },
    ({ key }) => run({ op: 'press', key }, (r) => text(`Touche ${key}. ${describe(r)}`)),
  );
  server.registerTool(
    'browser_back',
    { description: 'Revient à la page précédente.', inputSchema: {} },
    () => run({ op: 'back' }, (r) => text(`Retour. ${describe(r)}`)),
  );
  server.registerTool(
    'browser_screenshot',
    {
      description: 'Capture d’écran de la page courante (JPEG/PNG, 1024 px de large au plus).',
      inputSchema: {},
    },
    () =>
      run({ op: 'screenshot' }, (r) => {
        const data = r.image ?? '';
        return {
          content: [
            { type: 'image', data, mimeType: detectImageMime(data) },
            { type: 'text', text: describe(r) },
          ],
        };
      }),
  );
  server.registerTool(
    'browser_console',
    {
      description: 'Derniers messages de la console de la page (erreurs JavaScript comprises).',
      inputSchema: {},
    },
    () =>
      run({ op: 'console' }, (r) =>
        text(r.console?.length ? r.console.join('\n') : '(aucun message dans la console)'),
      ),
  );
  return server;
}

function tokenOk(expected: string, header: string | undefined): boolean {
  const given = /^Bearer (.+)$/.exec(header ?? '')?.[1] ?? '';
  const a = createHash('sha256').update(expected).digest();
  const b = createHash('sha256').update(given).digest();
  return given.length > 0 && timingSafeEqual(a, b);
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

/**
 * Point d'accès HTTP local du MCP navigateur (Streamable HTTP, sans état : un serveur par requête). Jeton Bearer
 * distinct de celui de l'interface ; renvoie `false` si la requête ne le concerne pas.
 */
export function createBrowserMcpHandler(opts: {
  backend: BrowserBackend;
  token: string;
  logger: Logger;
}): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== BROWSER_MCP_PATH) return false;
    if (!tokenOk(opts.token, req.headers.authorization)) {
      res.writeHead(401, { 'content-type': 'text/plain' }).end('Jeton invalide');
      return true;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain' }).end('POST uniquement');
      return true;
    }
    void (async () => {
      const { StreamableHTTPServerTransport } = await import(
        '@modelcontextprotocol/sdk/server/streamableHttp.js'
      );
      const server = await createBrowserMcpServer(opts.backend);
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
        opts.logger.warn('MCP navigateur : requête refusée', {
          error: e instanceof Error ? e.message : String(e),
        });
        if (!res.headersSent)
          res.writeHead(400, { 'content-type': 'text/plain' }).end('Requête invalide');
      }
    })();
    return true;
  };
}
