// Point 2 — streaming temps réel (deltas, tool_use, tool_result, result) + fixture JSONL.
import { query } from "@anthropic-ai/claude-agent-sdk";
import { join } from "node:path";
import { ISOLATED, cleanEnv, tmpProject, writeResult, MODEL, kind, count, Jsonl, fixturesDir } from "./lib/common.js";

const cwd = tmpProject("stream");
const fx = new Jsonl(join(fixturesDir, "claude-stream.jsonl"));
const kinds: string[] = [];
const t0 = Date.now();
let firstDeltaMs: number | undefined, deltas = 0, toolCalls: string[] = [], toolResults = 0, result: any;

const q = query({
  prompt: "Crée le fichier hello.txt contenant 'salut', puis lis-le avec l'outil Read, puis dis-moi ce qu'il contient en une phrase.",
  options: { cwd, env: cleanEnv(), ...ISOLATED, model: MODEL, permissionMode: "acceptEdits", includePartialMessages: true, allowedTools: ["Read", "Write"], maxTurns: 6 },
});
for await (const m of q as AsyncIterable<any>) {
  fx.write(m);
  kinds.push(kind(m));
  if (m.type === "stream_event" && m.event?.delta?.type === "text_delta") { deltas++; firstDeltaMs ??= Date.now() - t0; }
  if (m.type === "assistant") for (const b of m.message.content) if (b.type === "tool_use") toolCalls.push(b.name);
  if (m.type === "user") for (const b of (Array.isArray(m.message.content) ? m.message.content : [])) if (b.type === "tool_result") toolResults++;
  if (m.type === "result") result = { subtype: m.subtype, is_error: m.is_error, text: m.result, usage: m.usage, duration_ms: m.duration_ms };
}
writeResult("02-streaming", { ok: result?.is_error === false && deltas > 0, kinds: count(kinds), textDeltas: deltas, firstDeltaMs, toolCalls, toolResults, result, fixture: fx.path });
