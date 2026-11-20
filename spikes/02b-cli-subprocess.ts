// Point 1 (comparaison) — `claude -p --input-format stream-json --output-format stream-json` en sous-processus.
import { spawn } from "node:child_process";
import { cleanEnv, tmpProject, writeResult, MODEL, kind, count } from "./lib/common.js";

const shell = process.platform === "win32"; // piège Windows: claude peut être un .cmd
const child = spawn(
  "claude",
  ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--model", MODEL, "--permission-mode", "default"],
  { cwd: tmpProject("cli"), env: cleanEnv() as NodeJS.ProcessEnv, shell, stdio: ["pipe", "pipe", "pipe"] },
);
const kinds: string[] = [];
let buf = "", stderr = "", result: any;
child.stdout.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    kinds.push(kind(m));
    if (m.type === "result") { result = { subtype: m.subtype, is_error: m.is_error, text: m.result }; child.stdin.end(); }
  }
});
child.stderr.on("data", (d) => (stderr += d));
child.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: "Réponds uniquement par: pong" } }) + "\n");
child.on("close", (code) => writeResult("02b-cli-subprocess", { ok: result?.is_error === false, code, result, kinds: count(kinds), stderr: stderr.slice(0, 500) }));
