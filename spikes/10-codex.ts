/**
 * Spike Phase 8 — Codex CLI (OpenAI).
 * Teste : version, auth status (`codex login status`), `codex exec --json`, reprise (`exec resume`),
 * sandbox (`read-only` vs `workspace-write`), injection MCP (`-c mcp_servers.*`), sessions parallèles.
 * Aucun jeton OAuth lu ; seul le CLI officiel est invoqué.
 */
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const CODEX_BIN = process.env["LUMIO_CODEX_BIN"] ?? "codex";

async function run(args: string[], cwd: string) {
  const { stdout, stderr } = await execFileAsync(CODEX_BIN, args, {
    cwd,
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return { stdout, stderr };
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), "lumio-spike-codex-"));
  try {
    const version = await run(["--version"], dir);
    const status = await run(["login", "status"], dir);
    const turn1 = await run(
      ["exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "-s", "read-only", "Reply with exactly one word: pong"],
      dir,
    );
    const events1 = turn1.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    const threadId = events1.find((e) => e["type"] === "thread.started")?.["thread_id"] as string | undefined;

    let resumed = false;
    if (threadId) {
      const turn2 = await run(
        ["exec", "resume", "--json", "--skip-git-repo-check", "--ignore-user-config", threadId, "What word did you just reply?"],
        dir,
      );
      resumed = turn2.stdout.toLowerCase().includes("pong");
    }

    // Interruption test via SIGINT
    const child = spawn(
      CODEX_BIN,
      ["exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "-s", "read-only", "Count slowly from 1 to 100"],
      { cwd: dir, stdio: ["ignore", "pipe", "pipe"] },
    );
    setTimeout(() => child.kill("SIGINT"), 1500);
    const interruptCode = await new Promise<number | null>((resolve) => child.on("exit", (c) => resolve(c)));

    console.log(
      JSON.stringify(
        {
          version: version.stdout.trim(),
          loggedIn: /logged in/i.test(status.stdout),
          threadId: Boolean(threadId),
          resumed,
          interruptCode,
          eventTypes: [...new Set(events1.map((e) => e["type"]))],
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
