// Point 9 (bonus) — Antigravity CLI: testé seulement si `agy` est installé.
import { spawnSync } from "node:child_process";
import { writeResult } from "./lib/common.js";

const probe = spawnSync(process.platform === "win32" ? "where" : "which", ["agy"], { encoding: "utf8" });
if (probe.status !== 0) {
  writeResult("09-agy", { tested: false, note: "non testé : `agy` introuvable sur le PATH" });
} else {
  const r = spawnSync("agy", ["-p", "--output-format", "stream-json", "Réponds: pong"], { encoding: "utf8", shell: process.platform === "win32", timeout: 120000 });
  writeResult("09-agy", { tested: true, status: r.status, stdoutHead: r.stdout.slice(0, 2000), stderr: r.stderr.slice(0, 500) });
}
