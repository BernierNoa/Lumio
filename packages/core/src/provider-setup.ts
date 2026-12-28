import { ProtocolError, type Provider, type ProviderSetupProgress } from '@lumio/protocol';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { SecretStore } from './secrets';

/** Version d'OpenCode testée avec Lumio (format `run --format json`) ; épinglée comme le SDK Claude. */
export const OPENCODE_VERSION = '1.19.6';
export const DEEPSEEK_SECRET_KEY = 'provider:deepseek:apiKey';
export const OPENCODE_SECRET_KEY = 'provider:opencode:apiKey';
const REGISTRY = 'https://registry.npmjs.org';

export type SetupFetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

/** Nom du paquet npm contenant le binaire OpenCode de cette plateforme (même schéma que `opencode-ai`). */
export function opencodePlatformPackage(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  musl = isMusl(platform),
): string {
  const os =
    platform === 'win32'
      ? 'windows'
      : platform === 'darwin'
        ? 'darwin'
        : platform === 'linux'
          ? 'linux'
          : null;
  const cpu = arch === 'x64' || arch === 'arm64' ? arch : null;
  if (!os || !cpu)
    throw new ProtocolError(
      'unsupported_capability',
      `Plateforme non prise en charge : ${platform}/${arch}`,
    );
  return `opencode-${os}-${cpu}${os === 'linux' && musl ? '-musl' : ''}`;
}

let cachedLinuxMusl: boolean | undefined;

export function isMusl(platform: NodeJS.Platform): boolean {
  if (platform !== 'linux') return false;
  if (cachedLinuxMusl !== undefined) return cachedLinuxMusl;
  try {
    const header = (
      process.report?.getReport() as { header?: { glibcVersionRuntime?: string } } | undefined
    )?.header;
    cachedLinuxMusl = !header?.glibcVersionRuntime;
    return cachedLinuxMusl;
  } catch {
    return false;
  }
}

/** Extrait un fichier d'une archive tar (déjà décompressée) : premier fichier dont le chemin finit par `suffix`. */
export function extractFromTar(tar: Buffer, suffix: string): Buffer | null {
  let off = 0;
  while (off + 512 <= tar.length) {
    const header = tar.subarray(off, off + 512);
    if (header.every((b) => b === 0)) return null;
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const size = parseInt(
      header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim() || '0',
      8,
    );
    const type = String.fromCharCode(header[156] ?? 0x30);
    const body = off + 512;
    if ((type === '0' || type === '\0') && name.endsWith(suffix))
      return Buffer.from(tar.subarray(body, body + size));
    off = body + Math.ceil(size / 512) * 512;
  }
  return null;
}

/** Vérifie une empreinte npm `sha512-<base64>` (SRI). */
export function verifyIntegrity(data: Buffer, integrity: string): boolean {
  const [algo, expected] = integrity.split('-', 2);
  if (!algo || !expected || !['sha512', 'sha256', 'sha1'].includes(algo)) return false;
  return createHash(algo).update(data).digest('base64') === expected;
}

export interface ProviderSetupOptions {
  dataDir: string;
  secrets: SecretStore;
  fetchFn?: SetupFetch;
  platform?: NodeJS.Platform;
  arch?: string;
  /** Linux musl (Alpine) : détecté par défaut ; forçable pour les tests. */
  musl?: boolean;
  onProgress?: (p: ProviderSetupProgress) => void;
  /** Contrôle exécuté après l'installation (défaut : aucun) : `binary --version` doit répondre. */
  smokeTest?: (binary: string) => Promise<boolean>;
}

/** Installation des fournisseurs (OpenCode, DeepSeek) et clés API, sur la machine qui exécute le cœur. */
export class ProviderSetup {
  private deepseekKey: string | undefined;
  private opencodeKey: string | undefined;
  private installing: Promise<{ version: string; binary: string }> | null = null;
  private readonly fetchFn: SetupFetch;

  constructor(private readonly o: ProviderSetupOptions) {
    this.fetchFn = o.fetchFn ?? ((url, init) => fetch(url, init));
  }

  private loading: Promise<void> | null = null;

  /**
   * Charge les clés enregistrées. Ne bloque jamais le démarrage du cœur : le SecretStore de l'app passe par
   * le processus principal, qui n'est pas forcément prêt. Idempotent ; un échec est réessayé au prochain appel.
   */
  ready(): Promise<void> {
    this.loading ??= Promise.all([
      this.o.secrets.get(DEEPSEEK_SECRET_KEY),
      this.o.secrets.get(OPENCODE_SECRET_KEY),
    ])
      .then(([deepseek, opencode]) => {
        this.deepseekKey = deepseek || undefined;
        this.opencodeKey = opencode || undefined;
      })
      .catch(() => {
        this.loading = null;
      });
    return this.loading;
  }

  private dir(): string {
    return join(this.o.dataDir, 'providers', 'opencode');
  }

  private exe(): string {
    return (this.o.platform ?? process.platform) === 'win32' ? 'opencode.exe' : 'opencode';
  }

  /** Binaire OpenCode installé par Lumio, sinon undefined (le PATH sert alors de repli). */
  managedBinary(): string | undefined {
    try {
      const cur = JSON.parse(readFileSync(join(this.dir(), 'current.json'), 'utf8')) as {
        version?: string;
      };
      if (!cur.version || !/^[\w.-]+$/.test(cur.version)) return undefined;
      const bin = join(this.dir(), cur.version, this.exe());
      return existsSync(bin) ? bin : undefined;
    } catch {
      return undefined;
    }
  }

  /** Binaire à lancer : installation gérée, variable `LUMIO_OPENCODE_BIN`, sinon `opencode` du PATH. */
  binary(): string {
    return this.managedBinary() ?? process.env['LUMIO_OPENCODE_BIN'] ?? 'opencode';
  }

  hasKey(provider: Provider): boolean {
    if (provider === 'deepseek') return Boolean(this.deepseekKey);
    if (provider === 'opencode') return Boolean(this.opencodeKey);
    return false;
  }

  /** Variables d'environnement propres à un moteur (clé DeepSeek / OpenCode) : jamais dans argv ni dans les journaux. */
  envFor(provider: 'opencode' | 'deepseek'): Record<string, string> {
    if (provider === 'deepseek' && this.deepseekKey) return { DEEPSEEK_API_KEY: this.deepseekKey };
    if (provider === 'opencode' && this.opencodeKey) return { OPENCODE_API_KEY: this.opencodeKey };
    return {};
  }

  /** Clé API OpenCode / OpenCode Go enregistrée (ou variable d'environnement), réservée au cœur pour sonder les quotas Go. */
  opencodeApiKey(): string | undefined {
    const env = process.env['OPENCODE_API_KEY']?.trim();
    return this.opencodeKey || env || undefined;
  }

  secretValues(): string[] {
    return [this.deepseekKey, this.opencodeKey].filter((v): v is string => Boolean(v));
  }

  async setKey(provider: Provider, key: string): Promise<boolean> {
    if (provider !== 'deepseek' && provider !== 'opencode')
      throw new ProtocolError(
        'invalid_message',
        'Ce fournisseur ne se connecte pas avec une clé API',
      );
    const clean = key.trim();
    if (clean && /[\s\0]/.test(clean))
      throw new ProtocolError('invalid_message', 'Clé API invalide');
    const secretKey = provider === 'deepseek' ? DEEPSEEK_SECRET_KEY : OPENCODE_SECRET_KEY;
    if (!clean) {
      await this.o.secrets.delete(secretKey);
      if (provider === 'deepseek') this.deepseekKey = undefined;
      else this.opencodeKey = undefined;
      return false;
    }
    await this.o.secrets.set(secretKey, clean);
    if (provider === 'deepseek') this.deepseekKey = clean;
    else this.opencodeKey = clean;
    return true;
  }

  private progress(provider: Provider, p: Omit<ProviderSetupProgress, 'provider'>): void {
    this.o.onProgress?.({ provider, ...p });
  }

  /** Télécharge OpenCode depuis le registre npm (paquet de la plateforme), vérifie l'empreinte, l'installe. */
  install(provider: Provider): Promise<{ version: string; binary: string }> {
    if (provider !== 'opencode' && provider !== 'deepseek')
      throw new ProtocolError(
        'unsupported_capability',
        'Installation automatique indisponible pour ce fournisseur',
      );
    this.installing ??= this.doInstall(provider).finally(() => {
      this.installing = null;
    });
    return this.installing;
  }

  private async doInstall(provider: Provider): Promise<{ version: string; binary: string }> {
    const fail = (message: string): never => {
      this.progress(provider, { phase: 'error', message });
      throw new ProtocolError('adapter_error', message);
    };
    try {
      const pkg = opencodePlatformPackage(this.o.platform, this.o.arch, this.o.musl);
      this.progress(provider, {
        phase: 'start',
        message: `Recherche de ${pkg}@${OPENCODE_VERSION}…`,
      });
      const metaRes = await this.fetchFn(`${REGISTRY}/${pkg}/${OPENCODE_VERSION}`);
      if (!metaRes.ok) return fail(`Registre npm : réponse ${metaRes.status} pour ${pkg}`);
      const meta = (await metaRes.json()) as { dist?: { tarball?: string; integrity?: string } };
      const tarball = meta.dist?.tarball;
      const integrity = meta.dist?.integrity;
      if (!tarball || !integrity || !tarball.startsWith(`${REGISTRY}/`))
        return fail('Métadonnées du paquet invalides (adresse ou empreinte manquante)');

      const res = await this.fetchFn(tarball);
      if (!res.ok || !res.body) return fail(`Téléchargement impossible (${res.status})`);
      const total = Number(res.headers.get('content-length') ?? 0);
      const chunks: Buffer[] = [];
      let received = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value));
        received += value.length;
        this.progress(provider, {
          phase: 'download',
          message: `Téléchargement… ${(received / 1_048_576).toFixed(0)} Mo`,
          ...(total ? { ratio: Math.min(1, received / total) } : {}),
        });
      }
      const data = Buffer.concat(chunks);
      this.progress(provider, { phase: 'verify', message: 'Vérification de l’empreinte SHA-512…' });
      if (!verifyIntegrity(data, integrity))
        return fail('Empreinte invalide : téléchargement rejeté');

      this.progress(provider, { phase: 'extract', message: 'Extraction…' });
      const bin = extractFromTar(gunzipSync(data), `/bin/${this.exe()}`);
      if (!bin) return fail('Binaire introuvable dans l’archive');
      const versionDir = join(this.dir(), OPENCODE_VERSION);
      mkdirSync(versionDir, { recursive: true });
      const target = join(versionDir, this.exe());
      const tmp = `${target}.part`;
      writeFileSync(tmp, bin, { mode: 0o755 });
      try {
        chmodSync(tmp, 0o755);
      } catch {
        /* Windows */
      }
      rmSync(target, { force: true });
      renameSync(tmp, target);
      if (this.o.smokeTest && !(await this.o.smokeTest(target))) {
        rmSync(versionDir, { recursive: true, force: true });
        return fail('Le binaire installé ne démarre pas sur cette machine');
      }
      writeFileSync(
        join(this.dir(), 'current.json'),
        JSON.stringify({ version: OPENCODE_VERSION }),
      );
      this.progress(provider, {
        phase: 'done',
        message: `OpenCode ${OPENCODE_VERSION} installé`,
        ratio: 1,
      });
      return { version: OPENCODE_VERSION, binary: target };
    } catch (e) {
      if (e instanceof ProtocolError) throw e;
      return fail(e instanceof Error ? e.message : String(e));
    }
  }
}
