import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const here = dirname(fileURLToPath(import.meta.url));
export const spikesDir = join(here, "..");
export const fixturesDir = join(spikesDir, "..", "packages", "core", "test", "fixtures");
export const MODEL = process.env.SPIKE_MODEL ?? "claude-haiku-5-5";

/** Env passed to the SDK: explicitly NO API key, so only the `claude login` session can work. */
export function cleanEnv(): Record<string, string | undefined> {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  return env;
}

export function tmpProject(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `lumio-spike-${label}-`));
  return dir;
}

export function writeResult(name: string, data: unknown): void {
  mkdirSync(join(spikesDir, "results"), { recursive: true });
  writeFileSync(join(spikesDir, "results", `${name}.json`), JSON.stringify(data, null, 2));
  console.log(`\n[result:${name}]`, JSON.stringify(data, null, 2));
}

export class Jsonl {
  constructor(public path: string) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "");
  }
  write(obj: unknown) {
    appendFileSync(this.path, JSON.stringify(obj) + "\n");
  }
}

/** Short summary of an SDK message for logs. */
export function kind(m: any): string {
  if (m.type === "stream_event") return `stream_event/${m.event?.type}${m.event?.delta?.type ? "/" + m.event.delta.type : ""}`;
  if (m.type === "system") return `system/${m.subtype}`;
  if (m.type === "result") return `result/${m.subtype}`;
  return m.type;
}

export function count(items: string[]): Record<string, number> {
  const o: Record<string, number> = {};
  for (const i of items) o[i] = (o[i] ?? 0) + 1;
  return o;
}

/** Isolation: n'hérite ni des settings user/projet ni de leurs plugins/hooks/MCP (mesuré au point 2). */
export const ISOLATED = { settingSources: [] as never[] };
