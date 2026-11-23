// Prépare le cœur pour l'empaquetage : apps/desktop/build/core/ (dist + drizzle + node_modules RÉELS, sans symlinks),
// élagué pour la plateforme cible. Copié tel quel dans resources/core/ par electron-builder (extraResources) :
// modules natifs et binaire de Claude Code restent des fichiers ordinaires, hors de l'archive asar.
//   node scripts/stage-core.mjs [--platform win32|linux|darwin]   (défaut : plateforme courante)
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = join(here, '..');
const repo = join(desktop, '../..');
const out = join(desktop, 'build', 'core');
const arg = process.argv.indexOf('--platform');
const platform = arg > 0 ? process.argv[arg + 1] : process.platform;
const arch = 'x64';
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const run = (cmd, args, cwd = repo) =>
  execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

console.log(`[stage-core] cible ${platform}-${arch}`);
run(pnpm, ['--filter', '@lumio/core', 'build']);
rmSync(out, { recursive: true, force: true });
// `hoisted` : arborescence node_modules plate avec de vrais fichiers (un lien symbolique casserait la copie).
run(pnpm, ['--filter', '@lumio/core', 'deploy', '--prod', '--config.node-linker=hoisted', out]);

const nm = join(out, 'node_modules');
const rm = (p) => rmSync(p, { recursive: true, force: true });
for (const f of ['src', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) rm(join(out, f));
rm(join(nm, '.bin'));
rm(join(nm, '.pnpm'));
rm(join(nm, '.modules.yaml'));

// Binaire de Claude Code (SDK) : uniquement celui de la plateforme cible.
const scope = join(nm, '@anthropic-ai');
for (const d of readdirSync(scope)) {
  if (d.startsWith('claude-agent-sdk-') && d !== `claude-agent-sdk-${platform}-${arch}`)
    rm(join(scope, d));
}
if (!existsSync(join(scope, `claude-agent-sdk-${platform}-${arch}`)))
  throw new Error(
    `binaire du SDK Claude absent pour ${platform}-${arch} (pnpm install avec supportedArchitectures ?)`,
  );

// better-sqlite3 (prébuilds N-API) : uniquement la plateforme cible.
const sqlite = join(nm, 'better-sqlite3', 'prebuilds');
if (existsSync(sqlite))
  for (const f of readdirSync(sqlite)) if (f !== `${platform}-${arch}.node`) rm(join(sqlite, f));

// node-pty : prébuilds Windows/macOS livrés ; sous Linux il faut compiler (aucun prébuild).
const pty = join(nm, 'node-pty');
const ptyPre = join(pty, 'prebuilds');
if (existsSync(ptyPre))
  for (const d of readdirSync(ptyPre)) if (d !== `${platform}-${arch}`) rm(join(ptyPre, d));
if (platform === 'linux' && process.platform === 'linux') {
  console.log('[stage-core] compilation de node-pty (Linux)');
  run('npx', ['--yes', 'node-gyp', 'rebuild'], pty);
}
for (const d of ['src', 'deps', 'third_party', 'scripts', 'typings']) rm(join(pty, d));
rm(join(pty, 'build', 'node_gyp_bins'));

const size = (p) =>
  readdirSync(p, { withFileTypes: true }).reduce(
    (n, e) => n + (e.isDirectory() ? size(join(p, e.name)) : statSync(join(p, e.name)).size),
    0,
  );
console.log(`[stage-core] prêt : ${out} (${Math.round(size(out) / 1e6)} Mo)`);
