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

const release = join(desktop, 'release');
mkdirSync(release, { recursive: true });
const name = `lumio-server-linux-x64-${version}.tar.gz`;
execFileSync('tar', ['-czf', join(release, name), '-C', out, '.'], { stdio: 'inherit' });
console.log(`[pack-server] ${join(release, name)}`);
