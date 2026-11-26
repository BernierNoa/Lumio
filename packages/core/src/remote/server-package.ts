import { serverPackageName } from '@lumio/protocol';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Fournit le chemin local du paquet serveur Linux d'une version (téléchargé et vérifié au besoin). */
export type PackageSource = (version: string) => Promise<string>;

const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex');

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
    const f = opts.fetchImpl ?? fetch;
    const base = opts.feedUrl.endsWith('/') ? opts.feedUrl : `${opts.feedUrl}/`;
    const sumsRes = await f(`${base}SHA256SUMS.txt`);
    if (!sumsRes.ok) throw new Error(`SHA256SUMS.txt indisponible (HTTP ${sumsRes.status})`);
    const line = (await sumsRes.text())
      .split(/\r?\n/)
      .map((l) => l.trim().split(/\s+\*?/))
      .find(([, file]) => file === name);
    if (!line?.[0]) throw new Error(`Paquet serveur ${version} non publié sur le flux`);
    const res = await f(`${base}${name}`);
    if (!res.ok)
      throw new Error(`Téléchargement du paquet serveur impossible (HTTP ${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (sha256(buf) !== line[0].toLowerCase())
      throw new Error('Paquet serveur corrompu (SHA-256 invalide)');
    mkdirSync(opts.cacheDir, { recursive: true });
    writeFileSync(`${target}.part`, buf);
    renameSync(`${target}.part`, target);
    return target;
  };
}
