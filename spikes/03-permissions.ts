// Point 3 — canUseTool (allow/deny dynamiques), permissionMode default/acceptEdits/plan, setPermissionMode en cours de session.
import { query } from "@anthropic-ai/claude-agent-sdk";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ISOLATED, cleanEnv, tmpProject, writeResult, MODEL } from "./lib/common.js";
import { inputChannel } from "./lib/stream-input.js";

type Call = { tool: string; file?: string; suggestions?: number; decision: string };

async function run(label: string, prompt: string, mode: any, decide: (tool: string, input: any) => "allow" | "deny") {
  const cwd = tmpProject("perm-" + label);
  const calls: Call[] = [];
  let result: any;
  const q = query({
    prompt,
    options: {
      cwd, env: cleanEnv(), model: MODEL, ...ISOLATED, permissionMode: mode, maxTurns: 6, allowedTools: [],
      canUseTool: async (tool, input, opts) => {
        const d = decide(tool, input);
        calls.push({ tool, file: (input as any).file_path, suggestions: opts.suggestions?.length, decision: d });
        return d === "allow" ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: "Refusé par Lumio (spike)" };
      },
    },
  });
  for await (const m of q as AsyncIterable<any>) if (m.type === "result") result = { subtype: m.subtype, denials: m.permission_denials?.length, text: String(m.result).slice(0, 120) };
  return { cwd, calls, result };
}

const out: any = {};

// a) default: A autorisé, B refusé dynamiquement
{
  const r = await run("default", "Crée a.txt contenant 'A' puis b.txt contenant 'B' (outil Write), un après l'autre.", "default",
    (_t, i) => (String(i.file_path ?? "").endsWith("b.txt") ? "deny" : "allow"));
  out.default = { calls: r.calls, aExists: existsSync(join(r.cwd, "a.txt")), bExists: existsSync(join(r.cwd, "b.txt")), result: r.result };
}
// b) acceptEdits: Write ne doit PAS passer par canUseTool
{
  const r = await run("acceptEdits", "Crée c.txt contenant 'C' avec l'outil Write.", "acceptEdits", () => "allow");
  out.acceptEdits = { calls: r.calls, cExists: existsSync(join(r.cwd, "c.txt")), result: r.result };
}
// c) plan: aucune écriture
{
  const r = await run("plan", "Crée d.txt contenant 'D'.", "plan", () => "deny");
  out.plan = { calls: r.calls, dExists: existsSync(join(r.cwd, "d.txt")), result: r.result };
}
// d) changement de mode en cours de session (entrée streaming)
{
  const cwd = tmpProject("perm-switch");
  const ch = inputChannel();
  const calls: Call[] = [];
  let turn = 0, phase1: any, phase2: any;
  const q = query({
    prompt: ch.iterable,
    options: { cwd, env: cleanEnv(), model: MODEL, ...ISOLATED, permissionMode: "default", maxTurns: 6,
      canUseTool: async (tool, input) => { calls.push({ tool, file: (input as any).file_path, decision: `allow(turn${turn})` }); return { behavior: "allow", updatedInput: input }; } },
  });
  ch.send("Crée e1.txt contenant '1' avec l'outil Write.");
  for await (const m of q as AsyncIterable<any>) {
    if (m.type === "result") {
      turn++;
      if (turn === 1) {
        phase1 = [...calls];
        await q.setPermissionMode("acceptEdits");
        ch.send("Crée e2.txt contenant '2' avec l'outil Write.");
      } else { phase2 = calls.slice(phase1.length); ch.close(); }
    }
  }
  out.switchMode = { turn1Calls: phase1, turn2Calls: phase2, e1: existsSync(join(cwd, "e1.txt")), e2: existsSync(join(cwd, "e2.txt")) };
}
writeResult("03-permissions", out);
