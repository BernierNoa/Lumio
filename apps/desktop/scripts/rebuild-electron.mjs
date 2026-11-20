// `pnpm rebuild:electron` — garantit que better-sqlite3 se charge DANS Electron.
//
// better-sqlite3 ≥ 12 est en Node-API et embarque des binaires précompilés (win32-x64 inclus) : le même
// fichier sert Node (Vitest) et Electron, sans recompilation. On le VÉRIFIE en le chargeant avec le Node
// d'Electron (ELECTRON_RUN_AS_NODE). Si le chargement échoue (build depuis les sources, autre ABI),
// on recompile avec @electron/rebuild, on garde la version Electron dans packages/core/native/electron/
// (le core la charge via LUMIO_SQLITE_NATIVE) puis on restaure la version Node pour Vitest.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const coreDir = resolve(here, '../../../packages/core');
const require = createRequire(import.meta.url);
const electronBin = require('electron');
const electronVersion = require('electron/package.json').version;
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const probe =
  "const D=require('better-sqlite3');const d=new D(':memory:');console.log('sqlite '+d.prepare('select sqlite_version() v').get().v+' / ABI '+process.versions.modules);d.close()";

function loadsInElectron(env = {}) {
  const r = spawnSync(electronBin, ['-e', probe], {
    cwd: coreDir,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...env },
    encoding: 'utf8',
  });
  if (r.status === 0)
    console.log(`[rebuild:electron] Electron ${electronVersion} : ${r.stdout.trim()}`);
  return r.status === 0;
}

if (loadsInElectron()) {
  console.log(
    '[rebuild:electron] OK — binaire Node-API précompilé, aucune recompilation nécessaire.',
  );
  process.exit(0);
}

console.log(
  `[rebuild:electron] chargement impossible dans Electron ${electronVersion} : recompilation…`,
);
const { rebuild } = await import('@electron/rebuild');
const sqliteDir = dirname(
  createRequire(join(coreDir, 'package.json')).resolve('better-sqlite3/package.json'),
);
await rebuild({
  buildPath: coreDir,
  electronVersion,
  onlyModules: ['better-sqlite3'],
  force: true,
});
const built = join(sqliteDir, 'build', 'Release', 'better_sqlite3.node');
if (!existsSync(built)) throw new Error(`binaire introuvable après recompilation : ${built}`);
const out = join(coreDir, 'native', 'electron');
mkdirSync(out, { recursive: true });
copyFileSync(built, join(out, 'better_sqlite3.node'));
execFileSync(pnpm, ['rebuild', 'better-sqlite3'], {
  cwd: coreDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (!loadsInElectron({ LUMIO_SQLITE_NATIVE: join(out, 'better_sqlite3.node') })) process.exit(1);
console.log('[rebuild:electron] OK — version Electron dans packages/core/native/electron/.');
