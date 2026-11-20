// Point 7 — 2 sessions simultanées dans 2 dossiers, sans interférence.
import { query } from "@anthropic-ai/claude-agent-sdk";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ISOLATED, cleanEnv, tmpProject, writeResult, MODEL } from "./lib/common.js";

async function session(tag: string) {
  const cwd = tmpProject("par-" + tag);
  const t0 = Date.now(); let sid = "", result = "";
  for await (const m of query({ prompt: `Crée ${tag}.txt contenant '${tag}' avec l'outil Write, puis réponds 'fini ${tag}'.`,
    options: { cwd, env: cleanEnv(), model: MODEL, ...ISOLATED, permissionMode: "acceptEdits", maxTurns: 5 } }) as AsyncIterable<any>) {
    if (m.type === "system" && m.subtype === "init") sid = m.session_id;
    if (m.type === "result") result = String(m.result);
  }
  return { tag, cwd, sid, result, ms: Date.now() - t0, files: readdirSync(cwd) };
}
const t0 = Date.now();
const [a, b] = await Promise.all([session("A"), session("B")]);
writeResult("07-parallel", {
  ok: a.sid !== b.sid && a.files.join() === "A.txt" && b.files.join() === "B.txt" && !existsSync(join(a.cwd, "B.txt")),
  wallMs: Date.now() - t0, sumMs: a.ms + b.ms, a, b,
  contentA: readFileSync(join(a.cwd, "A.txt"), "utf8"), contentB: readFileSync(join(b.cwd, "B.txt"), "utf8"),
});
