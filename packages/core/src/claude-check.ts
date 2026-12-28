import type { ClaudeCheck } from '@lumio/protocol';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { managedClaudeBinary } from './claude-cli';
import { cliProbeLimit, lowerPriority } from './process-utils';

const require_ = createRequire(import.meta.url);

/** Binaire officiel de Claude Code livré avec le SDK (paquet natif de la plateforme), sinon `claude` du PATH. */
export function findClaudeBinary(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string {
  const managed = managedClaudeBinary(platform);
  if (managed) return managed;
  const exe = platform === 'win32' ? 'claude.exe' : 'claude';
  // Le paquet natif est une dépendance du SDK (pas du cœur) : on le résout depuis l'emplacement du SDK.
  let fromSdk = require_;
  try {
    fromSdk = createRequire(require_.resolve('@anthropic-ai/claude-agent-sdk'));
  } catch {
    /* SDK introuvable : on tente depuis le cœur */
  }
  for (const pkg of [`${platform}-${arch}`, `${platform}-${arch}-musl`]) {
    try {
      const dir = path.dirname(
        fromSdk.resolve(`@anthropic-ai/claude-agent-sdk-${pkg}/package.json`),
      );
      const file = path.join(dir, exe);
      if (existsSync(file)) return file;
    } catch {
      /* paquet absent pour cette plateforme */
    }
  }
  return 'claude';
}

export type Runner = (
  file: string,
  args: string[],
  timeoutMs: number,
  /** Variables ajoutées à l'environnement du processus (ex. clé API d'un fournisseur). */
  extraEnv?: Record<string, string>,
) => Promise<{ stdout: string; code: number | null; error?: string }>;

const run: Runner = (file, args, timeoutMs) =>
  cliProbeLimit(
    () =>
      new Promise((resolve) => {
        try {
          const child = execFile(
            file,
            args,
            { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024, env: cleanEnv() },
            (err, stdout) => {
              const code = (err as { code?: unknown } | null)?.code;
              resolve({
                stdout: String(stdout),
                code: err ? (typeof code === 'number' ? code : null) : 0,
                ...(err ? { error: (err as { code?: string }).code ?? err.message } : {}),
              });
            },
          );
          lowerPriority(child.pid, 15);
        } catch (e) {
          // Windows : un binaire invalide fait lever `spawn` de façon synchrone.
          resolve({
            stdout: '',
            code: null,
            error: (e as { code?: string }).code ?? (e instanceof Error ? e.message : String(e)),
          });
        }
      }),
  );

/** Environnement du contrôle : jamais de clé API (seule la connexion `claude login` compte). */
function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env['ANTHROPIC_API_KEY'];
  delete env['ANTHROPIC_AUTH_TOKEN'];
  return env;
}

/**
 * Constate si Claude Code est utilisable et connecté en lançant le binaire OFFICIEL (`claude auth status`).
 * RÈGLE : seul le booléen `loggedIn` est lu ; le reste de la sortie (compte, e-mail…) est jeté, jamais
 * journalisé ni renvoyé, et aucun fichier d'identifiants n'est ouvert par Lumio.
 */
export async function checkClaude(
  options: { binary?: string; timeoutMs?: number; runner?: Runner } = {},
): Promise<ClaudeCheck> {
  const binary = options.binary ?? findClaudeBinary();
  const runner = options.runner ?? run;
  const timeoutMs = options.timeoutMs ?? 10_000;

  const [version, status] = await Promise.all([
    runner(binary, ['--version'], timeoutMs),
    runner(binary, ['auth', 'status'], timeoutMs),
  ]);
  if (version.error === 'ENOENT' || status.error === 'ENOENT')
    return {
      state: 'not_found',
      message: 'Claude Code est introuvable : réinstalle Lumio ou installe Claude Code.',
    };
  const v = /\d+\.\d+\.\d+/.exec(version.stdout)?.[0];
  let loggedIn: boolean | undefined;
  try {
    const parsed: unknown = JSON.parse(status.stdout);
    if (parsed && typeof parsed === 'object' && 'loggedIn' in parsed)
      loggedIn = (parsed as { loggedIn: unknown }).loggedIn === true;
  } catch {
    /* sortie non JSON : traitée plus bas */
  }
  if (loggedIn === true) return { state: 'ok', ...(v ? { version: v } : {}) };
  if (loggedIn === false) return { state: 'not_logged_in', ...(v ? { version: v } : {}) };
  return {
    state: 'error',
    ...(v ? { version: v } : {}),
    message: 'Impossible de déterminer l’état de connexion de Claude Code.',
  };
}
