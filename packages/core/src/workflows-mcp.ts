import {
  WORKFLOW_MAX_STEPS,
  WorkflowDraft,
  WorkflowName,
  WorkflowPatch,
  WorkflowStepInput,
  WorkflowTrigger,
  type WorkflowInfo,
  type WorkflowRun,
} from '@lumio/protocol';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { authorized, readJson, text } from './agents-mcp';
import type { Logger } from './logger';
import type { WorkflowService } from './workflows';

/** Serveur MCP des workflows, proposé aux conversations Chat et Code (outils `mcp__lumio_workflows__*`). */
export const WORKFLOWS_MCP_NAME = 'lumio_workflows';
export const WORKFLOWS_MCP_PATH = '/mcp/workflows';

const FORMAT = `
Un workflow = un déclencheur + des étapes exécutées dans l'ordre.
Déclencheur : {"type":"manual"} ou {"type":"schedule","cron":"0 8 * * 1-5"} (cron 5 champs, heure locale).
Étapes (champ "type") :
- ai : {"type":"ai","prompt":"…"} — une IA (conversation neuve, outils MCP autorisés) ; sortie = sa réponse. Options : provider, model, effort.
- agent : {"type":"agent","agent":"Nom","message":"…"} — écrit à un agent Lumio existant ; sortie = sa réponse.
- http : {"type":"http","method":"GET","url":"https://…","headers":{},"body":""} — appel HTTP sans IA ; sortie = corps de la réponse. Pas d'en-tête Authorization/Cookie/clé API : pour un service authentifié, passer par une étape ai qui utilise un serveur MCP.
- condition : {"type":"condition","value":"{{last}}","operator":"contains","operand":"urgent"} — si faux, le workflow s'arrête (sans erreur). Opérateurs : contains, not_contains, equals, not_equals, matches (regex), empty, not_empty.
- transform : {"type":"transform","template":"Bilan : {{last}}"} — assemble du texte sans IA.
Chaque étape peut avoir "id" (minuscules/chiffres/_, sinon step1, step2…) et "label". Dans tous les textes :
{{trigger.text}} consigne du lancement manuel, {{last}} sortie de l'étape précédente, {{steps.<id>.output}} sortie d'une étape, {{now}} date et heure, {{workflow.name}}.
Maximum ${WORKFLOW_MAX_STEPS} étapes.`.trim();

const summarize = (w: WorkflowInfo) =>
  `- ${w.name} (id: ${w.id}) | ${w.enabled ? 'activé' : 'désactivé'} | ${
    w.trigger.type === 'schedule' ? `cron ${w.trigger.cron}` : 'manuel'
  } | ${w.steps.length} étape(s)${w.lastStatus ? ` | dernier : ${w.lastStatus}` : ''}`;

const summarizeRun = (run: WorkflowRun) =>
  [
    `Exécution ${run.id} : ${run.status}${run.error ? ` — ${run.error}` : ''}`,
    ...run.results.map(
      (r) =>
        `[${r.stepId}] ${r.status}${r.error ? ` (${r.error})` : ''}\n${r.output.slice(0, 2_000)}`,
    ),
  ].join('\n\n');

export async function createWorkflowsMcpServer(workflows: WorkflowService) {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const server = new McpServer({ name: WORKFLOWS_MCP_NAME, version: '1.0.0' });
  const fail = (e: unknown) => text(e instanceof Error ? e.message : String(e), true);
  const unknown = (q: string) =>
    text(
      `Workflow inconnu : « ${q} ». Workflows existants : ${
        workflows
          .list()
          .map((w) => w.name)
          .join(', ') || 'aucun'
      }`,
      true,
    );

  server.registerTool(
    'list_workflows',
    {
      description: `Liste les workflows Lumio (onglet Workflows). ${FORMAT}`,
      inputSchema: {},
    },
    () => {
      const all = workflows.list();
      return text(all.length ? all.map(summarize).join('\n') : 'Aucun workflow.');
    },
  );

  server.registerTool(
    'get_workflow',
    {
      description:
        'Lit un workflow (déclencheur, étapes) et ses dernières exécutions. À appeler avant update_workflow : les étapes fournies remplacent toute la liste.',
      inputSchema: { workflow: z.string().min(1).max(120).describe('Nom ou identifiant') },
    },
    ({ workflow }) => {
      const w = workflows.find(workflow);
      if (!w) return unknown(workflow);
      const runs = workflows.runs(w.id).slice(0, 3).map(summarizeRun);
      return text([JSON.stringify(w, null, 2), ...runs].join('\n\n'));
    },
  );

  server.registerTool(
    'create_workflow',
    {
      description: `Crée un workflow dans l'onglet Workflows de Lumio. Il est créé DÉSACTIVÉ : l'utilisateur doit l'activer lui-même avant qu'il ne se déclenche seul ou puisse être lancé par run_workflow ; dis-le-lui. ${FORMAT}`,
      inputSchema: {
        name: WorkflowName,
        description: z.string().max(2_000).optional().describe('À quoi sert ce workflow'),
        trigger: WorkflowTrigger.optional().describe('Défaut : manuel'),
        steps: z.array(WorkflowStepInput).max(WORKFLOW_MAX_STEPS),
      },
    },
    (input) => {
      try {
        const draft = WorkflowDraft.parse({ ...input, enabled: false });
        const w = workflows.create(draft, 'ai');
        return text(
          `Workflow « ${w.name} » créé (id: ${w.id}), désactivé. Demande à l'utilisateur de l'activer dans l'onglet Workflows.`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'update_workflow',
    {
      description: `Modifie un workflow existant (seuls les champs fournis changent ; "steps" remplace toute la liste). Le workflow repasse DÉSACTIVÉ après toute modification : l'utilisateur doit le réactiver. ${FORMAT}`,
      inputSchema: {
        workflow: z.string().min(1).max(120).describe('Nom ou identifiant'),
        name: WorkflowName.optional(),
        description: z.string().max(2_000).optional(),
        trigger: WorkflowTrigger.optional(),
        steps: z.array(WorkflowStepInput).max(WORKFLOW_MAX_STEPS).optional(),
      },
    },
    ({ workflow, ...fields }) => {
      const w = workflows.find(workflow);
      if (!w) return unknown(workflow);
      try {
        const raw = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
        if (Object.keys(raw).length === 0) return text('Aucun champ à modifier.', true);
        const updated = workflows.update(w.id, WorkflowPatch.parse(raw), true);
        return text(
          `Workflow « ${updated.name} » mis à jour et désactivé : l'utilisateur doit le réactiver.`,
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'delete_workflow',
    {
      description:
        'Supprime un workflow créé par une IA. Les workflows créés par l’utilisateur ne peuvent être supprimés que par lui.',
      inputSchema: { workflow: z.string().min(1).max(120).describe('Nom ou identifiant') },
    },
    ({ workflow }) => {
      const w = workflows.find(workflow);
      if (!w) return unknown(workflow);
      if (w.origin !== 'ai')
        return text('Ce workflow a été créé par l’utilisateur : seul lui peut le supprimer.', true);
      workflows.remove(w.id);
      return text(`Workflow « ${w.name} » supprimé.`);
    },
  );

  server.registerTool(
    'run_workflow',
    {
      description:
        'Lance un workflow ACTIVÉ et attend son résultat (sortie de chaque étape). Refusé s’il est désactivé : seul l’utilisateur l’active.',
      inputSchema: {
        workflow: z.string().min(1).max(120).describe('Nom ou identifiant'),
        text: z.string().max(10_000).optional().describe('Valeur de {{trigger.text}}'),
      },
    },
    async ({ workflow, text: input }) => {
      const w = workflows.find(workflow);
      if (!w) return unknown(workflow);
      if (!w.enabled)
        return text(
          `« ${w.name} » est désactivé : demande à l'utilisateur de l'activer (il valide ainsi ce que le workflow fait).`,
          true,
        );
      try {
        const { done } = workflows.start(w.id, 'ai', input ?? '');
        const run = await done;
        return text(summarizeRun(run), run.status === 'error');
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}

/** Point d'accès HTTP local du MCP des workflows (Streamable HTTP, sans état). `false` si la requête ne le concerne pas. */
export function createWorkflowsMcpHandler(opts: {
  workflows: WorkflowService;
  secret: string;
  logger: Logger;
  /** La session est-elle une conversation Chat ou Code classique (ni agent, ni étape de workflow) ? */
  isEligibleSession: (sessionId: string) => boolean;
}): (req: IncomingMessage, res: ServerResponse) => boolean {
  return (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== WORKFLOWS_MCP_PATH) return false;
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
      const { StreamableHTTPServerTransport } =
        await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
      const server = await createWorkflowsMcpServer(opts.workflows);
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
        opts.logger.warn('MCP workflows : requête refusée', {
          error: e instanceof Error ? e.message : String(e),
        });
        if (!res.headersSent)
          res.writeHead(400, { 'content-type': 'text/plain' }).end('Requête invalide');
      }
    })();
    return true;
  };
}
