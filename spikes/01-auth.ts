// Point 1 — Agent SDK avec la connexion `claude login`, sans ANTHROPIC_API_KEY.
import { query } from "@anthropic-ai/claude-agent-sdk";
import { ISOLATED, cleanEnv, tmpProject, writeResult, MODEL } from "./lib/common.js";

const out: any = { apiKeyPresentInEnv: !!process.env.ANTHROPIC_API_KEY, model: MODEL };
try {
  const q = query({
    prompt: "Réponds uniquement par le mot: pong",
    options: { cwd: tmpProject("auth"), env: cleanEnv(), ...ISOLATED, model: MODEL, permissionMode: "default", maxTurns: 1 },
  });
  for await (const m of q as AsyncIterable<any>) {
    if (m.type === "system" && m.subtype === "init") {
      out.init = { apiKeySource: m.apiKeySource, model: m.model, session_id: m.session_id, permissionMode: m.permissionMode };
    }
    if (m.type === "result") out.result = { subtype: m.subtype, is_error: m.is_error, text: m.result, usd: m.total_cost_usd };
  }
  out.ok = out.result?.is_error === false;
} catch (e: any) {
  out.ok = false;
  out.error = String(e?.message ?? e);
}
writeResult("01-auth", out);
