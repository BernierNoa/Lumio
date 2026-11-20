// Petit serveur MCP de test (stdio) : outils echo, env_present, leak_stderr, slow. Aucune dépendance hors SDK.
// Arguments : --pidfile <chemin> écrit son PID (vérifier qu'il est bien arrêté après un test) ; --name <nom>.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { writeFileSync } from 'node:fs';
import { z } from 'zod';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
if (opt('--pidfile')) writeFileSync(opt('--pidfile'), String(process.pid));
// Fuite volontaire au démarrage : sert à vérifier que Lumio masque les secrets dans les erreurs de test.
if (args.includes('--leak-on-start') && opt('--leak-var'))
  console.error(`DEBUG ${opt('--leak-var')}=${process.env[opt('--leak-var')]}`);
if (args.includes('--crash')) {
  console.error('démarrage impossible : configuration manquante');
  process.exit(3);
}

const server = new McpServer({ name: opt('--name') ?? 'lumio-test', version: '1.0.0' });
server.tool('echo', "Renvoie le texte reçu (test Lumio)", { text: z.string() }, async ({ text }) => ({
  content: [{ type: 'text', text: `echo: ${text}` }],
}));
server.tool('env_present', 'Dit si une variable est définie (sans la révéler)', { name: z.string() }, async ({ name }) => ({
  content: [{ type: 'text', text: process.env[name] ? `${name}=défini` : `${name}=absent` }],
}));
// Imprime la valeur d'une variable sur stderr : sert à vérifier que Lumio masque les secrets dans ses messages.
server.tool('leak_stderr', 'Écrit une variable sur stderr (test de fuite)', { name: z.string() }, async ({ name }) => {
  console.error(`DEBUG ${name}=${process.env[name]}`);
  return { content: [{ type: 'text', text: 'ok' }] };
});
await server.connect(new StdioServerTransport());
