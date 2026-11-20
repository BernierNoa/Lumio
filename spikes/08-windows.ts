// Point 8 — vérifications portables, À EXÉCUTER SUR WINDOWS NATIF (`pnpm spike:win`). Sous Linux: valide seulement le script.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, win32, posix } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { ISOLATED, cleanEnv, tmpProject, writeResult, MODEL, spikesDir } from "./lib/common.js";

const out: any = { platform: process.platform, arch: process.arch, node: process.version, checks: {} };
const c = out.checks;

// 1. Où est `claude` ? (.exe natif vs .cmd npm)
const which = spawnSync(process.platform === "win32" ? "where" : "which", ["claude"], { encoding: "utf8" });
c.claudeOnPath = which.stdout.trim().split(/\r?\n/);
// 2. spawn sans shell: échoue sur .cmd (EINVAL/ENOENT), OK sur .exe
const noShell = spawnSync("claude", ["--version"], { encoding: "utf8" });
c.spawnNoShell = { status: noShell.status, error: noShell.error?.message, out: noShell.stdout.trim() };
const withShell = spawnSync("claude", ["--version"], { encoding: "utf8", shell: true });
c.spawnShell = { status: withShell.status, out: withShell.stdout.trim() };
// 3. Chemins avec espaces / accents / backslashes comme cwd du SDK
const base = tmpProject("win"); const weird = join(base, "dossier avec espaces é");
import("node:fs").then(({ mkdirSync }) => mkdirSync(weird, { recursive: true }));
await new Promise((r) => setTimeout(r, 50));
let pathRes: any = {};
try {
  for await (const m of query({ prompt: "Réponds 'ok'.", options: { cwd: weird, env: cleanEnv(), model: MODEL, ...ISOLATED, permissionMode: "default", maxTurns: 1 } }) as AsyncIterable<any>)
    if (m.type === "result") pathRes = { ok: !m.is_error, text: m.result };
} catch (e: any) { pathRes = { ok: false, error: String(e.message ?? e) }; }
c.sdkCwdWithSpacesAccents = pathRes;
c.pathNormalize = { win: win32.normalize("C:/a/b/../c"), posix: posix.normalize("/a/b/../c") };
// 4. node-pty / ConPTY
try {
  const pty = createRequire(import.meta.url)("node-pty");
  const shell = process.platform === "win32" ? "powershell.exe" : "bash";
  const args = process.platform === "win32" ? ["-NoLogo", "-Command", "echo lumio-pty-ok"] : ["-c", "echo lumio-pty-ok"];
  const term = pty.spawn(shell, args, { name: "xterm-color", cols: 80, rows: 24, cwd: weird, env: process.env, ...(process.platform === "win32" ? { useConpty: true } : {}) });
  let data = "";
  term.onData((d: string) => (data += d));
  await new Promise<void>((r) => { term.onExit(() => r()); setTimeout(r, 8000); });
  c.nodePty = { ok: data.includes("lumio-pty-ok"), sample: data.slice(0, 120) };
} catch (e: any) { c.nodePty = { ok: false, error: String(e.message ?? e).slice(0, 200) }; }
c.nodePtyPrebuilds = (() => { try { return readdirSync(join(spikesDir, "node_modules/node-pty/prebuilds")); } catch { return []; } })();
writeResult("08-windows-" + process.platform, out);
