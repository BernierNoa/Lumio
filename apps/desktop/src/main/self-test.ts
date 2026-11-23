import { app, utilityProcess } from 'electron';
import { writeFileSync } from 'node:fs';

/**
 * Diagnostic de l'application empaquetée (`Lumio --self-test`) : lance le cœur DANS le runtime Electron avec
 * `--self-test` (il charge better-sqlite3 et node-pty, trouve le binaire du SDK Claude, démarre, répond en
 * WebSocket), puis imprime un JSON et quitte (0 = tout fonctionne). Aucune fenêtre, aucune donnée utilisateur.
 */
export function runSelfTest(coreEntry: string): void {
  const out: Record<string, unknown> = {
    app: {
      version: app.getVersion(),
      packaged: app.isPackaged,
      electron: process.versions.electron,
    },
    coreEntry,
  };
  // Sous Windows l'exécutable est une application « GUI » sans console : le résultat est aussi écrit dans un
  // fichier (`--self-test-out=<chemin>`), seule façon fiable de le récupérer.
  const outArg = process.argv
    .find((a) => a.startsWith('--self-test-out='))
    ?.slice('--self-test-out='.length);
  const finish = (ok: boolean) => {
    const text = `${JSON.stringify({ ok, ...out })}\n`;
    if (outArg) {
      try {
        writeFileSync(outArg, text);
      } catch {
        /* chemin invalide : le code de sortie reste fiable */
      }
    }
    try {
      process.stdout.write(text);
    } catch {
      /* pas de console (Windows GUI) */
    }
    app.exit(ok ? 0 : 1);
  };
  const timer = setTimeout(() => {
    out['error'] = 'délai dépassé (60 s)';
    finish(false);
  }, 60_000);
  let buffer = '';
  const child = utilityProcess.fork(coreEntry, ['--self-test'], {
    stdio: 'pipe',
    serviceName: 'lumio-core-selftest',
  });
  child.stdout?.on('data', (d: Buffer) => (buffer += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (buffer += d.toString()));
  const resultLine = () =>
    buffer
      .split('\n')
      .reverse()
      .find((l) => l.includes('"lumio-core.selftest"'));
  child.on('exit', (code) => {
    clearTimeout(timer);
    out['exitCode'] = code;
    // `exit` peut précéder la fin de la lecture de stdout (observé sous Windows) : on attend la ligne de résultat.
    const deadline = Date.now() + 5000;
    const wait = setInterval(() => {
      if (resultLine() === undefined && Date.now() < deadline) return;
      clearInterval(wait);
      report(code);
    }, 100);
  });
  const report = (code: number | null) => {
    const line = resultLine();
    try {
      const result = line ? (JSON.parse(line) as { ok?: boolean }) : undefined;
      out['core'] = result;
      if (result?.ok !== true) out['output'] = buffer.slice(-2000); // aide au diagnostic (jamais de secret ici)
      finish(code === 0 && result?.ok === true);
    } catch {
      out['error'] = `sortie du cœur illisible (code ${code ?? '?'})`;
      out['output'] = buffer.slice(-2000);
      finish(false);
    }
  };
}
