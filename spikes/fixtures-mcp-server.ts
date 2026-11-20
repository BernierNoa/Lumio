// Mini serveur MCP stdio de test (outil `lumio_echo`). Écrit chaque appel dans $MCP_LOG si défini.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { appendFileSync } from "node:fs";
import { z } from "zod";

const server = new McpServer({ name: "lumio-test", version: "0.0.1" });
server.tool("lumio_echo", "Renvoie le texte donné, préfixé par ECHO:", { text: z.string() }, async ({ text }) => {
  if (process.env.MCP_LOG) appendFileSync(process.env.MCP_LOG, JSON.stringify({ text }) + "\n");
  return { content: [{ type: "text", text: `ECHO:${text}` }] };
});
await server.connect(new StdioServerTransport());
