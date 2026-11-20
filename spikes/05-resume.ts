// Point 5 — resume après arrêt complet du process. Lance 2 process distincts (phase1 puis phase2).
import { query, getSessionMessages, listSessions } from "@anthropic-ai/claude-agent-sdk";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ISOLATED, cleanEnv, tmpProject, writeResult, MODEL, spikesDir } from "./lib/common.js";

const stateFile = join(spikesDir, "results", ".05-state.json");
const phase = process.argv[2];

async function ask(prompt: string, cwd: string, resume?: string) {
  let sid = "", text = "";
  for await (const m of query({ prompt, options: { cwd, env: cleanEnv(), model: MODEL, ...ISOLATED, permissionMode: "default", ...(resume ? { resume } : {}) } }) as AsyncIterable<any>) {
    if (m.type === "system" && m.subtype === "init") sid = m.session_id;
    if (m.type === "result") text = String(m.result);
  }
  return { sid, text };
}

if (phase === "phase1") {
  const cwd = tmpProject("resume");
  const r = await ask("Retiens ce code secret: KIWI-4242. Réponds juste 'noté'.", cwd);
  writeFileSync(stateFile, JSON.stringify({ cwd, sid: r.sid, text: r.text }));
} else if (phase === "phase2") {
  const st = JSON.parse(readFileSync(stateFile, "utf8"));
  const r = await ask("Quel est le code secret que je t'ai demandé de retenir ?", st.cwd, st.sid);
  const msgs = await getSessionMessages(st.sid, { dir: st.cwd } as any);
  const sessions = await listSessions({ dir: st.cwd } as any);
  writeResult("05-resume", {
    ok: r.text.includes("KIWI-4242"), sameIdAfterResume: r.sid === st.sid, newSid: r.sid, origSid: st.sid, answer: r.text.slice(0, 120),
    historyMessages: msgs.length, historyTypes: msgs.map((m: any) => m.type), listSessions: sessions.length,
  });
} else {
  for (const p of ["phase1", "phase2"]) {
    const r = spawnSync(process.execPath, ["--import", "tsx", process.argv[1]!, p], { stdio: "inherit", env: process.env });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}
