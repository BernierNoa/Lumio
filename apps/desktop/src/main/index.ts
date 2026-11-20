import { CoreStatus } from '@lumio/protocol';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Notification,
  safeStorage,
  shell,
  utilityProcess,
} from 'electron';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CoreSupervisor, findFreePort, type ChildLike } from './core-supervisor';
import {
  attachSecretBridge,
  MemorySecretStoreLike,
  SafeStorageSecretStore,
  type SecretStoreLike,
} from './secret-store';
import { windowOptions } from './window-options';

const here = dirname(fileURLToPath(import.meta.url));

// Tests (Playwright) : dossier de données isolé.
if (process.env['LUMIO_USER_DATA']) app.setPath('userData', process.env['LUMIO_USER_DATA']);

let supervisor: CoreSupervisor | undefined;
let quitting = false;
let pickCount = 0;

const log = (line: string) => process.stderr.write(`[core] ${line}\n`);

/** Secrets MCP : chiffrés par safeStorage, écrits par ce processus seulement (docs/mcp-secrets.md). */
function createSecretStore(): SecretStoreLike {
  // Hook de test de bout en bout (tests uniquement) : safeStorage n'a pas de trousseau sous xvfb.
  if (process.env['LUMIO_E2E_SECRET_STORE'] === 'memory') return new MemorySecretStoreLike();
  return new SafeStorageSecretStore(join(app.getPath('userData'), 'secrets.json'), safeStorage);
}

async function startCore(): Promise<CoreSupervisor> {
  const secretStore = createSecretStore();
  const engine = process.env['LUMIO_ENGINE'] === 'fake' ? 'fake' : 'claude';
  const entry =
    process.env['LUMIO_CORE_ENTRY'] ?? join(app.getAppPath(), '../../packages/core/dist/bin.js');
  const native = join(dirname(entry), '../native/electron/better_sqlite3.node');
  const extraEnv: NodeJS.ProcessEnv = {};
  for (const k of ['LUMIO_FAKE_FIXTURE', 'LUMIO_FAKE_DELAY']) {
    const v = process.env[k];
    if (v) extraEnv[k] = v;
  }
  if (process.env['LUMIO_CLAUDE_HOME'])
    extraEnv['LUMIO_CLAUDE_HOME'] = process.env['LUMIO_CLAUDE_HOME']; // tests : faux ~/.claude.json
  if (existsSync(native)) extraEnv['LUMIO_SQLITE_NATIVE'] = native; // repli si recompilé (rebuild:electron)

  const s = new CoreSupervisor({
    spawn: (e, args, env) =>
      utilityProcess.fork(e, args, {
        env,
        stdio: 'pipe',
        serviceName: 'lumio-core',
      }) as unknown as ChildLike,
    entry,
    dataDir: join(app.getPath('userData'), 'core'),
    engine,
    port: await findFreePort(),
    token: randomBytes(32).toString('hex'),
    extraEnv,
    onChild: (child) => attachSecretBridge(child, secretStore),
    log,
    onStatus: (status) => {
      for (const w of BrowserWindow.getAllWindows())
        w.webContents.send('lumio:core-status', status);
    },
  });
  void s.start().then((ok) => log(ok ? 'prêt' : 'échec du démarrage'));
  return s;
}

function trusted(url: string | undefined): boolean {
  const dev = process.env['ELECTRON_RENDERER_URL'];
  return !!url && (dev ? url.startsWith(dev) : url.startsWith('file://'));
}

function createWindow(): void {
  const win = new BrowserWindow(windowOptions(join(here, '../preload/index.cjs')));
  win.once('ready-to-show', () => win.show());

  // Aucune navigation ni nouvelle fenêtre dans l'app : les liens externes partent au navigateur.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault();
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(here, '../renderer/index.html'));
}

void app.whenReady().then(async () => {
  // Amorçage uniquement (pas d'IPC métier) : adresse + jeton du core, et son état.
  ipcMain.handle('lumio:core-connection', (e) => {
    if (!trusted(e.senderFrame?.url)) throw new Error('appelant non autorisé');
    if (!supervisor) throw new Error('Le cœur démarre…');
    return {
      connection: supervisor.connection,
      status: CoreStatus.parse(supervisor.currentStatus),
    };
  });

  // Sélecteur de dossier natif : le renderer ne touche jamais au système de fichiers, il reçoit seulement
  // le chemin choisi et le transmet au core, qui le valide. (`LUMIO_E2E_PICK_FOLDER` : tests uniquement.)
  ipcMain.handle('lumio:pick-folder', async (e) => {
    if (!trusted(e.senderFrame?.url)) throw new Error('appelant non autorisé');
    const forced = process.env['LUMIO_E2E_PICK_FOLDER'];
    if (forced) {
      const list = forced.split('|'); // tests : une liste de dossiers rendus dans l'ordre
      return list[Math.min(pickCount++, list.length - 1)] ?? null;
    }
    const win = BrowserWindow.fromWebContents(e.sender);
    const options = {
      title: 'Choisir un dossier de projet',
      properties: ['openDirectory' as const],
    };
    const r = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  // Notification système discrète quand une session non affichée attend ta réponse.
  ipcMain.on('lumio:notify', (e, payload: unknown) => {
    if (!trusted(e.senderFrame?.url) || !Notification.isSupported()) return;
    const p = payload as { title?: unknown; body?: unknown; sessionId?: unknown } | null;
    if (
      typeof p?.title !== 'string' ||
      typeof p.body !== 'string' ||
      typeof p.sessionId !== 'string'
    )
      return;
    const n = new Notification({
      title: p.title.slice(0, 120),
      body: p.body.slice(0, 300),
      silent: true,
    });
    const sessionId = p.sessionId.slice(0, 100);
    n.on('click', () => {
      const w = BrowserWindow.fromWebContents(e.sender);
      w?.show();
      w?.focus();
      e.sender.send('lumio:notification-click', sessionId);
    });
    n.show();
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  // La fenêtre existe même si le core ne démarre pas : le renderer affiche alors l'erreur.
  try {
    supervisor = await startCore();
  } catch (e) {
    log(`démarrage impossible : ${e instanceof Error ? e.message : String(e)}`);
    const status = {
      state: 'failed',
      message: 'Le cœur de Lumio n’a pas pu démarrer.',
      restarts: 0,
    };
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('lumio:core-status', status);
  }
});

// Arrêt propre du core avant de quitter.
app.on('before-quit', (e) => {
  if (quitting || !supervisor) return;
  e.preventDefault();
  quitting = true;
  void supervisor.stop().finally(() => app.quit());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
