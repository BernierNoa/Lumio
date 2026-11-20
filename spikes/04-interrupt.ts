// Point 4 — interruption propre d'un tour (équivalent Échap) puis réutilisation de la session.
import { query } from "@anthropic-ai/claude-agent-sdk";
import { ISOLATED, cleanEnv, tmpProject, writeResult, MODEL } from "./lib/common.js";
import { inputChannel } from "./lib/stream-input.js";

const ch = inputChannel();
const out: any = {};
let turn = 0, deltasBefore = 0, t0 = 0, interruptedAt = 0, sid = "";
const q = query({ prompt: ch.iterable, options: { cwd: tmpProject("int"), env: cleanEnv(), model: MODEL, ...ISOLATED, permissionMode: "default", includePartialMessages: true } });
ch.send("Écris les nombres de 1 à 400, un par ligne, sans rien d'autre.");
t0 = Date.now();
for await (const m of q as AsyncIterable<any>) {
  sid ||= m.session_id ?? "";
  if (m.type === "stream_event" && m.event?.delta?.type === "text_delta" && turn === 0) {
    deltasBefore++;
    if (deltasBefore === 3 && !interruptedAt) { interruptedAt = Date.now() - t0; out.interruptReturn = await q.interrupt(); out.interruptCallMs = Date.now() - t0 - interruptedAt; }
  }
  if (m.type === "result") {
    turn++;
    if (turn === 1) {
      out.turn1 = { subtype: m.subtype, is_error: m.is_error, durationMs: Date.now() - t0 };
      ch.send("Réponds uniquement: ok-apres-interruption");
    } else { out.turn2 = { subtype: m.subtype, is_error: m.is_error, text: String(m.result).slice(0, 80) }; ch.close(); }
  }
}
out.sameSession = !!sid; out.deltasBeforeInterrupt = deltasBefore;
writeResult("04-interrupt", out);
