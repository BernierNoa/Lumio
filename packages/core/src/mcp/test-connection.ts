import type { McpTestResult } from '@lumio/protocol';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildLaunch, resolveCommand, type ResolvedServerInput } from './launch';
import { redactSecrets } from './redact';

export const TEST_TIMEOUT_MS = 15_000;
const STDERR_LIMIT = 2000;

export interface TestOptions {
  timeoutMs?: number;
  platform?: NodeJS.Platform;
  /** Valeurs secrètes à masquer dans tout message produit. */
  secrets?: readonly string[];
  hostEnv?: NodeJS.ProcessEnv;
}

type AnyTransport = StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport;

/** Traduit une erreur technique en message clair et actionnable (sans secret). */
export function explainError(
  e: unknown,
  server: Pick<ResolvedServerInput, 'transport' | 'command' | 'url'>,
  stderrTail: string,
): string {
  const raw = e instanceof Error ? e.message : String(e);
  const code = (e as { code?: unknown } | null)?.code;
  const tail = stderrTail.trim() ? `\nSortie d'erreur du serveur :\n${stderrTail.trim()}` : '';
  if (server.transport === 'stdio') {
    // Sous Windows la commande passe par `cmd /c` : l'échec se lit dans la sortie d'erreur de cmd.
    if (
      code === 'ENOENT' ||
      /ENOENT|not found|introuvable/i.test(raw) ||
      /n.est pas reconnu|is not recognized/i.test(stderrTail)
    ) {
      return `Commande introuvable : « ${server.command ?? ''} ». Vérifie qu'elle est installée et présente dans le PATH (npx : installe Node.js ; uvx : installe uv), ou saisis son chemin complet.${tail}`;
    }
    if (code === 'EACCES')
      return `Commande non exécutable : « ${server.command ?? ''} » (permissions).${tail}`;
    if (/timed? ?out|timeout/i.test(raw))
      return `Le serveur n'a pas répondu à temps. Vérifie la commande et ses arguments ; un premier lancement via npx peut être long (téléchargement).${tail}`;
    if (/connection closed|closed/i.test(raw))
      return `Le serveur s'est arrêté dès le démarrage. Vérifie les arguments et les variables d'environnement requises.${tail}`;
    return `${raw}${tail}`;
  }
  const status = code === 401 || code === 403 ? String(code) : /\b(401|403)\b/.exec(raw)?.[1];
  if (status)
    return `Accès refusé par le serveur (HTTP ${status}). Vérifie l'en-tête d'authentification (ex. Authorization: Bearer …).`;
  if (code === 404 || /\b404\b/.test(raw))
    return `URL introuvable (HTTP 404) : vérifie l'adresse du serveur et son type (http ou sse).`;
  if (code === 'ECONNREFUSED' || /ECONNREFUSED|fetch failed/i.test(raw))
    return `Connexion refusée : le serveur n'écoute pas à cette adresse (${server.url ?? ''}). Est-il démarré ?`;
  if (code === 'ENOTFOUND' || /ENOTFOUND/.test(raw))
    return `Nom d'hôte introuvable (${server.url ?? ''}). Vérifie l'URL et ta connexion réseau.`;
  if (/timed? ?out|timeout|abort/i.test(raw))
    return `Le serveur n'a pas répondu à temps. Vérifie l'URL et ta connexion réseau.`;
  return raw;
}

/**
 * Se connecte au serveur, liste ses outils, mesure la durée. Délai maximal, et le processus stdio est
 * toujours arrêté (`finally`). Ne lève jamais : l'échec est un résultat.
 */
export async function testConnection(
  server: ResolvedServerInput,
  options: TestOptions = {},
): Promise<McpTestResult> {
  const timeoutMs = options.timeoutMs ?? TEST_TIMEOUT_MS;
  const secrets = options.secrets ?? [];
  const started = Date.now();
  let stderrTail = '';
  let transport: AnyTransport | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const client = new Client({ name: 'lumio', version: '0.0.0' }, { capabilities: {} });

  const finish = (ok: boolean, tools: McpTestResult['tools'], error?: string): McpTestResult => ({
    ok,
    ms: Date.now() - started,
    tools,
    ...(error === undefined ? {} : { error: redactSecrets(error, secrets) }),
    at: Date.now(),
  });

  try {
    if (server.transport === 'stdio') {
      const spec = buildLaunch(server.command ?? '', server.args, options.platform);
      const command =
        spec.command === 'cmd'
          ? 'cmd'
          : resolveCommand(spec.command, options.hostEnv, options.platform);
      const stdio = new StdioClientTransport({
        command,
        args: spec.args,
        env: server.env,
        stderr: 'pipe',
      });
      stdio.stderr?.on('data', (d: Buffer | string) => {
        stderrTail = (stderrTail + String(d)).slice(-STDERR_LIMIT);
      });
      transport = stdio;
    } else if (server.transport === 'http') {
      transport = new StreamableHTTPClientTransport(new URL(server.url ?? ''), {
        requestInit: { headers: server.headers },
      });
    } else {
      transport = new SSEClientTransport(new URL(server.url ?? ''), {
        requestInit: { headers: server.headers },
      });
    }

    const work = (async () => {
      await client.connect(transport!);
      const listed = await client.listTools();
      return listed.tools.map((t) => ({
        name: t.name,
        description: (t.description ?? '').slice(0, 500),
      }));
    })();
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`timeout après ${Math.round(timeoutMs / 1000)} s`)),
        timeoutMs,
      );
    });
    const tools = await Promise.race([work, deadline]);
    return finish(true, tools);
  } catch (e) {
    return finish(false, [], explainError(e, server, redactSecrets(stderrTail, secrets)));
  } finally {
    clearTimeout(timer);
    // Arrêt propre du processus stdio (fermeture de stdin puis SIGTERM) ; jamais bloquant.
    await Promise.race([
      client.close().catch(() => undefined),
      new Promise((r) => setTimeout(r, 4000)),
    ]);
    await transport?.close().catch(() => undefined);
  }
}
