import { serverPackageName } from '@lumio/protocol';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Fournit le chemin local du paquet serveur Linux d'une version (téléchargé et vérifié au besoin). */
export type PackageSource = (version: string) => Promise<string>;

const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

/** Adresse publique d'un paquet serveur et son SHA-256 : le serveur distant le télécharge lui-même. */
export interface RemotePackage {
  url: string;
  sha256: string;
}
export type RemotePackageSource = (version: string) => Promise<RemotePackage | null>;

async function lookupPackage(
  feedUrl: string,
  version: string,
  f: typeof fetch,
): Promise<RemotePackage & { name: string }> {
  const name = serverPackageName(version);
  const base = feedUrl.endsWith('/') ? feedUrl : `${feedUrl}/`;
  const sumsRes = await f(`${base}SHA256SUMS.txt`);
  if (!sumsRes.ok) throw new Error(`SHA256SUMS.txt indisponible (HTTP ${sumsRes.status})`);
  const line = (await sumsRes.text())
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+\*?/))
    .find(([, file]) => file === name);
  if (!line?.[0]) throw new Error(`Paquet serveur ${version} non publié sur le flux`);
  return { name, url: `${base}${name}`, sha256: line[0].toLowerCase() };
}

/**
 * Paquet à faire télécharger directement par le serveur (flux de mises à jour public). `null` en développement
 * (`localPackage`) ou sans flux : l'app envoie alors le paquet elle-même.
 */
export function defaultRemotePackageSource(opts: {
  feedUrl?: string;
  localPackage?: string;
  fetchImpl?: typeof fetch;
}): RemotePackageSource {
  return async (version) => {
    if (opts.localPackage || !opts.feedUrl) return null;
    const { url, sha256: hash } = await lookupPackage(
      opts.feedUrl,
      version,
      opts.fetchImpl ?? fetch,
    );
    return { url, sha256: hash };
  };
}

/**
 * Source par défaut :
 * - `LUMIO_SERVER_PACKAGE` (développement) : chemin d'un paquet construit localement (`pnpm pack:server`) ;
 * - sinon téléchargement depuis le flux de mises à jour (`feedUrl`), vérifié par le SHA-256 publié dans
 *   `SHA256SUMS.txt`, puis mis en cache dans `cacheDir`.
 */
export function defaultPackageSource(opts: {
  cacheDir: string;
  feedUrl?: string;
  localPackage?: string;
  fetchImpl?: typeof fetch;
}): PackageSource {
  return async (version) => {
    if (opts.localPackage) {
      if (!existsSync(opts.localPackage))
        throw new Error(`Paquet serveur introuvable : ${opts.localPackage}`);
      return opts.localPackage;
    }
    const name = serverPackageName(version);
    const target = join(opts.cacheDir, name);
    if (existsSync(target)) return target;
    if (!opts.feedUrl)
      throw new Error('Paquet serveur indisponible : aucun flux de mises à jour configuré');
    const pkg = await lookupPackage(opts.feedUrl, version, opts.fetchImpl ?? fetch);
    const res = await (opts.fetchImpl ?? fetch)(pkg.url);
    if (!res.ok)
      throw new Error(`Téléchargement du paquet serveur impossible (HTTP ${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (sha256(buf) !== pkg.sha256) throw new Error('Paquet serveur corrompu (SHA-256 invalide)');
    mkdirSync(opts.cacheDir, { recursive: true });
    writeFileSync(`${target}.part`, buf);
    renameSync(`${target}.part`, target);
    return target;
  };
}
