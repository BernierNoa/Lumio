// Validation Phase 1 (point 8) : node-pty se charge DANS le processus Electron.
// Lancé par `pnpm --filter @lumio/desktop pty-smoke` ; sort en 0 si OK, 1 sinon. Rien de plus.
const { app } = require('electron');

app.whenReady().then(() => {
  try {
    const pty = require('node-pty');
    const shell = process.platform === 'win32' ? 'cmd.exe' : 'sh';
    const args = process.platform === 'win32' ? ['/c', 'echo lumio-pty'] : ['-c', 'echo lumio-pty'];
    const term = pty.spawn(shell, args, {
      name: 'xterm-color',
      cols: 80,
      rows: 24,
      env: process.env,
    });
    let data = '';
    term.onData((d) => (data += d));
    term.onExit(() => {
      const ok = data.includes('lumio-pty');
      console.log(
        `[pty-smoke] electron ${process.versions.electron} / ${process.platform}: ${ok ? 'OK' : 'KO'} (${JSON.stringify(data.trim())})`,
      );
      app.exit(ok ? 0 : 1);
    });
    setTimeout(() => {
      console.error('[pty-smoke] délai dépassé');
      app.exit(1);
    }, 15000);
  } catch (e) {
    console.error('[pty-smoke] échec de chargement de node-pty :', e && e.message ? e.message : e);
    app.exit(1);
  }
});
