import { ProtocolError, type DirListing } from '@lumio/protocol';
import { readdirSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const MAX_DIRS = 2000;

/**
 * Dossiers d'un répertoire de la machine du cœur (choix d'un projet sur un serveur distant). Lecture seule ;
 * les dossiers cachés sont omis. `path` absent ou vide : dossier personnel.
 */
export function listDirs(path: string | undefined, home: string): DirListing {
  const target = path?.trim() ? path.trim() : home;
  if (!isAbsolute(target)) throw new ProtocolError('invalid_path', 'Chemin absolu requis');
  const abs = resolve(target);
  let names: string[];
  try {
    if (!statSync(abs).isDirectory()) throw new Error('not a dir');
    names = readdirSync(abs, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.'))
      .filter((d) => {
        if (d.isDirectory()) return true;
        if (!d.isSymbolicLink()) return false;
        try {
          return statSync(join(abs, d.name)).isDirectory();
        } catch {
          return false;
        }
      })
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b))
      .slice(0, MAX_DIRS);
  } catch {
    throw new ProtocolError('invalid_path', `Dossier illisible : ${abs}`);
  }
  const parent = dirname(abs);
  return { path: abs, parent: parent === abs ? null : parent, home, dirs: names };
}
