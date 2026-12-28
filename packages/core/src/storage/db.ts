import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema';

export type LumioDb = BetterSQLite3Database<typeof schema>;

export interface Storage {
  db: LumioDb;
  raw: Database.Database;
  close(): void;
}

/** Cherche le dossier `drizzle/` du paquet, que l'on s'exécute depuis `src/` ou `dist/`. */
export function findMigrationsFolder(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    const candidate = join(dir, 'drizzle');
    if (existsSync(join(candidate, 'meta', '_journal.json'))) return candidate;
    dir = resolve(dir, '..');
  }
  throw new Error('Dossier de migrations Drizzle introuvable');
}

/** Ouvre (ou crée) la base SQLite et applique les migrations versionnées. `:memory:` pour les tests. */
export function openStorage(dataDirOrMemory: string): Storage {
  let file = ':memory:';
  if (dataDirOrMemory !== ':memory:') {
    mkdirSync(dataDirOrMemory, { recursive: true });
    file = join(dataDirOrMemory, 'lumio.db');
  }
  // ABI : Electron et Node n'utilisent pas le même binaire natif (voir `pnpm rebuild:electron`).
  const nativeBinding = process.env['LUMIO_SQLITE_NATIVE'];
  const raw = new Database(file, nativeBinding ? { nativeBinding } : {});
  raw.pragma('journal_mode = WAL');
  raw.pragma('synchronous = NORMAL');
  raw.pragma('temp_store = MEMORY');
  raw.pragma('cache_size = -16000');
  raw.pragma('busy_timeout = 5000');
  raw.pragma('foreign_keys = ON');
  const db = drizzle(raw, { schema });
  migrate(db, { migrationsFolder: findMigrationsFolder() });
  return { db, raw, close: () => raw.close() };
}
