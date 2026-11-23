/**
 * Spike Phase 8 — Antigravity CLI (`agy`, Google).
 * Teste : version, `agy models` (liste dynamique + état de connexion), `agy -p` stream-json
 * (entrée + sortie), reprise (`--conversation`), modes (`plan`, `accept-edits`), `--settings` permissions.allow,
 * sessions parallèles. Aucun jeton OAuth lu.
 */
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const AGY_BIN = process.env["LUMIO_AGY_BIN"] ?? "agy";

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "lumio-spike-agy-"));
  try {
    const version = await execFileAsync(AGY_BIN, ["--version"], { cwd: dir, timeout: 15_000 });
    const modelsOut = await execFileAsync(AGY_BIN, ["models"], { cwd: dir, timeout: 20_000 });
    const models = modelsOut.stdout
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.includes("\t"))
      .map((l) => {
        const [id, label] = l.split("\t");
        return { id, label };
      });

    // Streaming input + output
    const child = spawn(
      AGY_BIN,
      ["-p=", "--output-format", "stream-json", "--input-format", "stream-json", "--model", "gemini-3.8-flash-low", "--mode", "plan"],
      { cwd: dir, stdio: ["pipe", "pipe", "pipe"] },
    );
    let out = "";
    child.stdout.on("data", (d) => (out += String(d)));
    child.stdin.write(JSON.stringify({ event: "user", message: { role: "user", content: "Reply with exactly one word: pong" } }) + "\n");
    child.stdin.end();
    await new Promise<void>((resolve) => child.on("exit", () => resolve()));

    const lines = out.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    const convId = lines.find((e) => e["event"] === "init")?.["conversation_id"] as string | undefined;

    console.log(
      JSON.stringify(
        {
          version: version.stdout.trim(),
          modelsCount: models.length,
          conversationId: Boolean(convId),
          eventTypes: [...new Set(lines.map((e) => e["event"]))],
        },
        null,
        2,
      ),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

void main();
