// Point 6 — injection d'un serveur MCP stdio via `mcpServers`, appelé par Claude Code ; test aussi --mcp-config via CLI.
import { query } from "@anthropic-ai/claude-agent-sdk";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ISOLATED, cleanEnv, tmpProject, writeResult, MODEL, spikesDir } from "./lib/common.js";

const cwd = tmpProject("mcp");
const log = join(cwd, "mcp-calls.log");
const out: any = {};
const calls: string[] = [];
let permAsked: any[] = [];
const q = query({
  prompt: "Appelle l'outil MCP lumio_echo avec text='bonjour' et rapporte exactement sa réponse.",
  options: {
    cwd, env: cleanEnv(), model: MODEL, ...ISOLATED, permissionMode: "default", maxTurns: 5,
    mcpServers: { lumio_test: { type: "stdio", command: process.execPath, args: ["--import", import.meta.resolve("tsx"), join(spikesDir, "fixtures-mcp-server.ts")], env: { MCP_LOG: log } } },
    canUseTool: async (tool, input, o: any) => { permAsked.push({ tool, source: o.mcpServer ?? null }); return { behavior: "allow", updatedInput: input }; },
  },
});
for await (const m of q as AsyncIterable<any>) {
  if (m.type === "system" && m.subtype === "init") out.mcpStatus = (m.mcp_servers as any[]).filter((s) => s.name === "lumio_test");
  if (m.type === "assistant") for (const b of m.message.content) if (b.type === "tool_use") calls.push(b.name);
  if (m.type === "result") out.result = { subtype: m.subtype, text: String(m.result).slice(0, 160) };
}
out.toolCalls = calls;
out.serverSawCall = existsSync(log) && readFileSync(log, "utf8").includes("bonjour");
out.canUseToolForMcp = permAsked;
out.ok = out.serverSawCall && calls.some((c) => c.startsWith("mcp__lumio_test__"));
writeResult("06-mcp", out);
