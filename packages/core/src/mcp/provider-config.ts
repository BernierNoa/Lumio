import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SdkMcpServer } from './launch';

export interface TempMcpFiles {
  /** Dossier temporaire (0700) contenant les fichiers générés pour cette session. */
  dir: string;
  /** Supprime récursivement le dossier temporaire (aucun secret ne reste sur le disque). */
  cleanup(): void;
}

export interface CodexMcpPrepared extends TempMcpFiles {
  /** Arguments `-c ...` à passer à `codex exec`. */
  configArgs: string[];
  /** Variables d'environnement additionnelles contenant les secrets MCP (jamais dans argv). */
  extraEnv: Record<string, string>;
}

export interface AgyMcpPrepared extends TempMcpFiles {
  /** Chemin du fichier `settings.json` à passer à `agy --settings`. */
  settingsPath: string;
  /** Chemin du fichier `mcp_config.json` généré. */
  mcpConfigPath: string;
}

function makeSessionTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* Windows : permissions gérées par ACL utilisateur */
  }
  return dir;
}

function writeRestrictedFile(filePath: string, content: string): void {
  writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(filePath, 0o600);
  } catch {
    /* Windows */
  }
}

function tomlString(v: string): string {
  return JSON.stringify(v);
}

/**
 * Prépare la configuration MCP pour Codex CLI.
 * Les valeurs secrètes (env / headers) transitent par `extraEnv` (variables d'environnement du processus enfant)
 * et ne sont JAMAIS placées dans `argv` ni laissées sur le disque après `cleanup()`.
 */
export function prepareCodexMcp(servers: Record<string, SdkMcpServer>): CodexMcpPrepared {
  const dir = makeSessionTempDir('lumio-codex-mcp-');
  const configArgs: string[] = [];
  const extraEnv: Record<string, string> = {};

  for (const [name, srv] of Object.entries(servers)) {
    const key = `mcp_servers.${name}`;
    if (srv.type === 'stdio') {
      configArgs.push('-c', `${key}.command=${tomlString(srv.command)}`);
      if (srv.args?.length) {
        configArgs.push('-c', `${key}.args=[${srv.args.map(tomlString).join(',')}]`);
      }
      const envNames = Object.keys(srv.env ?? {});
      if (envNames.length) {
        configArgs.push('-c', `${key}.env_vars=[${envNames.map(tomlString).join(',')}]`);
        for (const [k, v] of Object.entries(srv.env ?? {})) {
          extraEnv[k] = v;
        }
      }
    } else {
      configArgs.push('-c', `${key}.url=${tomlString(srv.url)}`);
      const headerEntries = Object.entries(srv.headers ?? {});
      if (headerEntries.length) {
        const envHeaderNames: Record<string, string> = {};
        for (const [hk, hv] of headerEntries) {
          const envKey = `LUMIO_MCP_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_${hk.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
          extraEnv[envKey] = hv;
          envHeaderNames[hk] = envKey;
        }
        const pairs = Object.entries(envHeaderNames)
          .map(([hk, ek]) => `${tomlString(hk)}=${tomlString(ek)}`)
          .join(',');
        configArgs.push('-c', `${key}.env_http_headers={${pairs}}`);
      }
    }
  }

  return {
    dir,
    configArgs,
    extraEnv,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/**
 * Prépare un dossier temporaire restreint (0700 / fichiers 0600) pour Antigravity CLI (`agy`).
 * `agy` ne lit `mcp_config.json` que dans `~/.gemini/config/` ou dans un plugin : on crée donc un plugin
 * de session `<dir>/.agents/plugins/lumio/` (découvert via `--add-dir <dir>`, sans rien écrire chez
 * l'utilisateur). Ses serveurs sont préfixés par le plugin (`lumio_<serveur>`), d'où les règles
 * `permissions.allow` en `mcp(lumio_<serveur>/*)` dans `settings.json` (passé par `--settings`).
 */
/** Nom du plugin de session d'agy : préfixe des serveurs MCP injectés. */
export const AGY_PLUGIN = 'lumio';

export function prepareAgyMcp(
  servers: Record<string, SdkMcpServer>,
  deny: readonly string[] = [],
  extraAllow: readonly string[] = [],
): AgyMcpPrepared {
  const dir = makeSessionTempDir('lumio-agy-mcp-');
  const pluginDir = join(dir, '.agents', 'plugins', AGY_PLUGIN);
  mkdirSync(pluginDir, { recursive: true, mode: 0o700 });
  const mcpConfigPath = join(pluginDir, 'mcp_config.json');
  const settingsPath = join(dir, 'settings.json');

  const mcpServers: Record<string, unknown> = {};
  const allow: string[] = [...extraAllow];

  for (const [name, srv] of Object.entries(servers)) {
    allow.push(`mcp(${AGY_PLUGIN}_${name}/*)`);
    if (srv.type === 'stdio') {
      mcpServers[name] = {
        command: srv.command,
        args: srv.args ?? [],
        ...(srv.env && Object.keys(srv.env).length ? { env: srv.env } : {}),
      };
    } else {
      mcpServers[name] = {
        url: srv.url,
        ...(srv.headers && Object.keys(srv.headers).length ? { headers: srv.headers } : {}),
      };
    }
  }

  writeRestrictedFile(join(pluginDir, 'plugin.json'), JSON.stringify({ name: AGY_PLUGIN }));
  writeRestrictedFile(mcpConfigPath, JSON.stringify({ mcpServers }, null, 2));
  writeRestrictedFile(
    settingsPath,
    JSON.stringify({ permissions: { allow, ...(deny.length ? { deny } : {}) } }, null, 2),
  );

  return {
    dir,
    mcpConfigPath,
    settingsPath,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
