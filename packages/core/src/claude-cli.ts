import { EFFORT_ORDER, type Effort, type ProviderModelInfo } from '@lumio/protocol';
import { execFile, spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { extractFromTar, isMusl, verifyIntegrity, type SetupFetch } from './provider-setup';
import { cliProbeLimit, lowerPriority } from './process-utils';

const require_ = createRequire(import.meta.url);
const REGISTRY = 'https://registry.npmjs.org';
const DAY_MS = 24 * 60 * 60 * 1000;
const MODELS_TTL_MS = 60 * 60 * 1000;

let managedDir: string | undefined;
let modelsCache: { at: number; models: Promise<ProviderModelInfo[]> } | undefined;

/** Active la version de Claude Code téléchargée par Lumio (sous `<dataDir>/providers/claude`). */
export function configureClaudeCli(dataDir: string | undefined): void {
  managedDir = dataDir ? path.join(dataDir, 'providers', 'claude') : undefined;
  modelsCache = undefined;
}

/** Version du SDK embarqué : `0.3.N` correspond au CLI `2.1.N`. */
export function bundledSdkVersion(): string {
  try {
    const dir = path.dirname(require_.resolve('@anthropic-ai/claude-agent-sdk'));
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function isNewerVersion(a: string, b: string): boolean {
  return a.localeCompare(b, 'en', { numeric: true }) > 0;
}

function currentVersion(dir: string): string | undefined {
  try {
    const cur = JSON.parse(readFileSync(path.join(dir, 'current.json'), 'utf8')) as {
      version?: string;
    };
    return cur.version && /^\d[\w.-]*$/.test(cur.version) ? cur.version : undefined;
  } catch {
    return undefined;
  }
}

const exeName = (platform: NodeJS.Platform) => (platform === 'win32' ? 'claude.exe' : 'claude');

/** Binaire téléchargé par Lumio, seulement s'il est plus récent que celui livré avec le SDK. */
export function managedClaudeBinary(
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (!managedDir) return undefined;
  const version = currentVersion(managedDir);
  if (!version || !isNewerVersion(version, bundledSdkVersion())) return undefined;
  const bin = path.join(managedDir, version, exeName(platform));
  return existsSync(bin) ? bin : undefined;
}

export interface ClaudeUpdateOptions {
  fetchFn?: SetupFetch;
  platform?: NodeJS.Platform;
  arch?: string;
  musl?: boolean;
  bundledVersion?: string;
  smokeTest?: (binary: string) => Promise<boolean>;
}

const exec = (file: string, args: string[], timeout: number) =>
  new Promise<boolean>((resolve) => {
    try {
      const child = execFile(file, args, { timeout, windowsHide: true }, (err) => resolve(!err));
      lowerPriority(child.pid, 15);
    } catch {
      resolve(false);
    }
  });

/** Télécharge la dernière version du CLI Claude (empreinte vérifiée). Rend la version installée, sinon undefined. */
export async function updateClaudeCli(opts: ClaudeUpdateOptions = {}): Promise<string | undefined> {
  const dir = managedDir;
  if (!dir) return undefined;
  const fetchFn = opts.fetchFn ?? ((url, init) => fetch(url, init));
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const musl = opts.musl ?? isMusl(platform);
  const pkg = `@anthropic-ai/claude-agent-sdk-${platform}-${arch}${musl ? '-musl' : ''}`;

  const meta = await fetchFn(`${REGISTRY}/${pkg}/latest`, { signal: AbortSignal.timeout(30_000) });
  if (!meta.ok) throw new Error(`registre npm : HTTP ${meta.status}`);
  const { version, dist } = (await meta.json()) as {
    version?: string;
    dist?: { tarball?: string; integrity?: string };
  };
  if (!version || !/^\d[\w.-]*$/.test(version)) throw new Error('version invalide');
  const installed = currentVersion(dir) ?? '0.0.0';
  const bundled = opts.bundledVersion ?? bundledSdkVersion();
  if (!isNewerVersion(version, bundled) || !isNewerVersion(version, installed)) return undefined;
  if (!dist?.tarball?.startsWith(`${REGISTRY}/`) || !dist.integrity)
    throw new Error('paquet sans empreinte vérifiable');

  const res = await fetchFn(dist.tarball, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!res.ok) throw new Error(`téléchargement : HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (!verifyIntegrity(data, dist.integrity)) throw new Error('empreinte du paquet incorrecte');
  const bin = extractFromTar(await promisify(gunzip)(data), `/${exeName(platform)}`);
  if (!bin) throw new Error('binaire absent du paquet');

  const versionDir = path.join(dir, version);
  mkdirSync(versionDir, { recursive: true });
  const target = path.join(versionDir, exeName(platform));
  writeFileSync(`${target}.tmp`, bin, { mode: 0o755 });
  renameSync(`${target}.tmp`, target);
  const smoke = opts.smokeTest ?? ((b) => exec(b, ['--version'], 30_000));
  if (!(await smoke(target))) {
    rmSync(versionDir, { recursive: true, force: true });
    throw new Error('le binaire téléchargé ne démarre pas');
  }
  writeFileSync(path.join(dir, 'current.json'), JSON.stringify({ version }));
  modelsCache = undefined;
  // On garde la version précédente : des sessions peuvent encore l'exécuter.
  for (const name of readdirSync(dir)) {
    if (name === version || name === installed || !/^\d/.test(name)) continue;
    try {
      rmSync(path.join(dir, name), { recursive: true, force: true });
    } catch {
      /* binaire en cours d'exécution (Windows) : supprimé à la prochaine mise à jour */
    }
  }
  return version;
}

/** Une fois par jour : CLI Claude (géré par Lumio) et Antigravity (`agy update`). Silencieux hors ligne. */
export function startCliAutoUpdate(log: (message: string) => void): void {
  const tick = async () => {
    try {
      const version = await updateClaudeCli();
      if (version) log(`CLI Claude mis à jour (paquet ${version})`);
    } catch (e) {
      log(`mise à jour du CLI Claude impossible : ${e instanceof Error ? e.message : String(e)}`);
    }
    await exec(process.env['LUMIO_AGY_BIN'] ?? 'agy', ['update'], 5 * 60_000);
  };
  void tick();
  setInterval(() => void tick(), DAY_MS).unref();
}

export interface SdkModelInfo {
  value: string;
  resolvedModel?: string;
  displayName: string;
  supportedEffortLevels?: readonly string[];
}

/** Garde les alias (`opus`, `sonnet`…) : ils désignent la dernière version de chaque famille. */
export function toClaudeModels(infos: readonly SdkModelInfo[]): ProviderModelInfo[] {
  const order = ['sonnet', 'opus', 'haiku', 'fable'];
  const rank = (v: string) => order.indexOf(v) + 1 || order.length + 1;
  const out = new Map<string, ProviderModelInfo>();
  const aliases = infos
    .filter((m) => m.value !== 'default' && /^[a-z]+$/.test(m.value) && m.resolvedModel)
    .sort((a, b) => rank(a.value) - rank(b.value));
  for (const m of aliases) {
    const id = m.resolvedModel!;
    const efforts = EFFORT_ORDER.filter((e: Effort) => m.supportedEffortLevels?.includes(e));
    out.set(id, { id, label: m.displayName || id, ...(efforts.length ? { efforts } : {}) });
  }
  return [...out.values()];
}

async function querySupportedModels(): Promise<SdkModelInfo[]> {
  return cliProbeLimit(async () => {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    let release = () => {};
    const closed = new Promise<void>((resolve) => (release = resolve));
    // Aucun message envoyé : on interroge seulement le CLI.
    // eslint-disable-next-line require-yield
    async function* idle(): AsyncGenerator<never> {
      await closed;
    }
    const env = { ...process.env };
    delete env['ANTHROPIC_API_KEY'];
    delete env['ANTHROPIC_AUTH_TOKEN'];
    const managed = managedClaudeBinary();
    const q = query({
      prompt: idle(),
      options: {
        settingSources: [],
        env,
        ...(managed ? { pathToClaudeCodeExecutable: managed } : {}),
        spawnClaudeCodeProcess: (o) => {
          const child = spawn(o.command, o.args, {
            cwd: o.cwd,
            env: o.env,
            stdio: ['pipe', 'pipe', 'pipe'],
            signal: o.signal,
            windowsHide: true,
          });
          lowerPriority(child.pid, 15);
          return child;
        },
      },
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        q.supportedModels(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('délai dépassé')), 20_000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      release();
      q.close();
    }
  });
}

/** Modèles Claude annoncés par le CLI (cache d'une heure) ; liste vide s'il ne répond pas. */
export function listClaudeModels(
  load: () => Promise<readonly SdkModelInfo[]> = querySupportedModels,
): Promise<ProviderModelInfo[]> {
  if (!modelsCache || Date.now() - modelsCache.at > MODELS_TTL_MS) {
    modelsCache = {
      at: Date.now(),
      models: load()
        .then(toClaudeModels)
        .catch(() => {
          modelsCache = undefined;
          return [];
        }),
    };
  }
  return modelsCache.models;
}
