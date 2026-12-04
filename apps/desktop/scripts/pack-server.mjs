// Paquet du serveur distant (Linux x64) : cœur + dépendances de production, SANS le binaire de Claude Code
// (installé sur le serveur par `server/install.sh` depuis npm, version épinglée).
//   node scripts/pack-server.mjs   (sous Linux : node-pty est compilé pour Node)
// Sortie : release/lumio-server-linux-x64-<version>.tar.gz
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux') throw new Error('pack-server : à lancer sous Linux');
const here = dirname(fileURLToPath(import.meta.url));
const desktop = join(here, '..');
const version = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).version;
execFileSync('node', [join(here, 'stage-core.mjs'), '--platform', 'linux'], { stdio: 'inherit' });

const staged = join(desktop, 'build', 'core');
const out = join(desktop, 'build', 'server');
rmSync(out, { recursive: true, force: true });
cpSync(staged, out, { recursive: true });
const sdk = join(out, 'node_modules', '@anthropic-ai', 'claude-agent-sdk-linux-x64');
const sdkVersion = JSON.parse(readFileSync(join(sdk, 'package.json'), 'utf8')).version;
rmSync(sdk, { recursive: true, force: true });
writeFileSync(join(out, 'VERSION'), `${version}\n`);
writeFileSync(join(out, 'CLAUDE_SDK_VERSION'), `${sdkVersion}\n`);
mkdirSync(join(out, 'server'), { recursive: true });
for (const f of ['install.sh', 'start.sh'])
  cpSync(join(desktop, 'server', f), join(out, 'server', f));
if (!existsSync(join(out, 'dist', 'bin.js'))) throw new Error('dist/bin.js absent');
// Interface web (`--web`) : construite par `build:web`, servie par le cœur depuis `<cœur>/web`.
execFileSync('pnpm', ['run', 'build:web'], { cwd: desktop, stdio: 'inherit' });
const webOut = join(desktop, 'out', 'web');
if (!existsSync(join(webOut, 'index.html'))) throw new Error('out/web/index.html absent');
cpSync(webOut, join(out, 'web'), { recursive: true });

// Modules natifs : refuser une glibc requise trop récente (le paquet doit tourner sur des serveurs courants).
const MAX_GLIBC = '2.35';
const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};
const natives = execFileSync('find', [out, '-name', '*.node', '-type', 'f'], { encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);
for (const f of natives) {
  const syms = execFileSync('objdump', ['-T', f], { encoding: 'utf8' });
  const versions = [...syms.matchAll(/GLIBC_([\d.]+)/g)].map((m) => m[1]);
  const max = versions.reduce((a, v) => (newer(v, a) ? v : a), '0');
  if (newer(max, MAX_GLIBC))
    throw new Error(
      `${f} exige GLIBC_${max} (maximum ${MAX_GLIBC}) : compiler sur une distribution plus ancienne`,
    );
}
console.log(`[pack-server] ${natives.length} module(s) natif(s), glibc ≤ ${MAX_GLIBC}`);

const release = join(desktop, 'release');
mkdirSync(release, { recursive: true });
const name = `lumio-server-linux-x64-${version}.tar.gz`;
execFileSync('tar', ['-czf', join(release, name), '-C', out, '.'], { stdio: 'inherit' });
console.log(`[pack-server] ${join(release, name)}`);
