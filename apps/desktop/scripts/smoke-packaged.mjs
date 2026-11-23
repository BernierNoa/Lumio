// Smoke test de l'application EMPAQUETÉE : lance l'exécutable avec `--self-test` (le cœur charge better-sqlite3 et
// node-pty dans le runtime Electron, trouve le binaire de Claude Code, démarre et répond en WebSocket).
//   node scripts/smoke-packaged.mjs [chemin-de-l'exécutable]
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const release = join(dirname(fileURLToPath(import.meta.url)), '..', 'release');
const candidates = [
  process.argv[2],
  join(release, 'win-unpacked', 'Lumio.exe'),
  join(release, 'linux-unpacked', 'lumio'),
  join(release, 'mac', 'Lumio.app', 'Contents', 'MacOS', 'Lumio'),
].filter(Boolean);
const exe = candidates.find((c) => existsSync(c));
if (!exe) {
  console.error(
    '[smoke] exécutable introuvable (lance `pnpm pack:dir` ou `pnpm pack:win`) :',
    candidates.join(', '),
  );
  process.exit(2);
}
const linux = process.platform === 'linux';
// Le résultat est lu dans un fichier : un exécutable Windows « GUI » n'a pas de console.
const outFile = join(mkdtempSync(join(tmpdir(), 'lumio-smoke-')), 'result.json');
const args = [
  '--self-test',
  `--self-test-out=${outFile}`,
  ...(linux || process.env.LUMIO_SMOKE_NO_SANDBOX ? ['--no-sandbox'] : []),
];
// Sans écran (CI Linux) : xvfb-run si disponible.
const needsX = linux && !process.env.DISPLAY;
const [cmd, cmdArgs] = needsX ? ['xvfb-run', ['-a', exe, ...args]] : [exe, args];
console.log(`[smoke] ${cmd} ${cmdArgs.join(' ')}`);
const r = spawnSync(cmd, cmdArgs, {
  encoding: 'utf8',
  timeout: 120_000,
  env: { ...process.env, ELECTRON_ENABLE_LOGGING: '' },
});
const line = existsSync(outFile) ? readFileSync(outFile, 'utf8').trim() : undefined;
if (r.status !== 0 || !line) {
  console.error(
    '[smoke] ÉCHEC (code',
    r.status,
    ')\n',
    (r.stdout ?? '').slice(-2000),
    (r.stderr ?? '').slice(-1500),
  );
  process.exit(1);
}
const result = JSON.parse(line);
console.log(JSON.stringify(result, null, 2));
const checks = result.core?.checks ?? {};
const failed = Object.entries(checks).filter(([, c]) => !c.ok);
if (!result.ok || !result.app?.packaged || failed.length) {
  console.error(
    '[smoke] ÉCHEC :',
    failed.map(([k, c]) => `${k}: ${c.detail}`).join(' ; ') || 'app non empaquetée',
  );
  process.exit(1);
}
console.log('[smoke] OK : app empaquetée, SQLite, node-pty, binaire Claude, cœur répondant.');
