import { existsSync, statSync } from 'node:fs';
import {
  buildLaunch as buildLaunchFor,
  needsCmdWrapper as needsCmdWrapperFor,
  type LaunchSpec,
} from '@lumio/protocol';
import path from 'node:path';

export { displayCommand, type LaunchSpec } from '@lumio/protocol';

/** Plateforme courante par défaut ; la logique est partagée avec l'écran de confirmation (@lumio/protocol). */
export const needsCmdWrapper = (command: string, platform: Platform = process.platform): boolean =>
  needsCmdWrapperFor(command, platform);
export const buildLaunch = (
  command: string,
  args: readonly string[],
  platform: Platform = process.platform,
): LaunchSpec => buildLaunchFor(command, args, platform);

type Platform = NodeJS.Platform;

/** Chemin absolu d'une commande trouvée dans PATH (PATHEXT sous Windows) ; la commande telle quelle sinon. */
export function resolveCommand(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: Platform = process.platform,
): string {
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (p.isAbsolute(command) || command.includes('/') || command.includes('\\')) return command;
  const dirs = (env[platform === 'win32' ? 'Path' : 'PATH'] ?? env['PATH'] ?? '')
    .split(p.delimiter)
    .filter(Boolean);
  const exts =
    platform === 'win32'
      ? ['', ...(env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.toLowerCase())]
      : [''];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = p.join(dir, command + ext);
      try {
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
      } catch {
        /* entrée de PATH illisible : on continue */
      }
    }
  }
  return command;
}

/** Configuration d'un serveur telle que la comprend le SDK Claude (`mcpServers`), secrets résolus. */
export type SdkMcpServer =
  | { type: 'stdio'; command: string; args: string[]; env: Record<string, string> }
  | { type: 'http' | 'sse'; url: string; headers: Record<string, string> };

export interface ResolvedServerInput {
  transport: 'stdio' | 'http' | 'sse';
  command: string | null;
  args: string[];
  url: string | null;
  env: Record<string, string>;
  headers: Record<string, string>;
}

export function toSdkConfig(
  s: ResolvedServerInput,
  platform: Platform = process.platform,
  hostEnv: NodeJS.ProcessEnv = process.env,
): SdkMcpServer {
  if (s.transport === 'stdio') {
    const spec = buildLaunch(s.command ?? '', s.args, platform);
    // Chemin absolu (acquis du spike §6) ; le wrapper `cmd` se résout seul.
    const command =
      spec.command === 'cmd' ? 'cmd' : resolveCommand(spec.command, hostEnv, platform);
    return { type: 'stdio', command, args: spec.args, env: s.env };
  }
  return { type: s.transport, url: s.url ?? '', headers: s.headers };
}
