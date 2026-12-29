import { BrowserRequestSchema, CoreStatus } from '@lumio/protocol';
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  Menu,
  Notification,
  safeStorage,
  screen,
  session,
  shell,
  utilityProcess,
  WebContentsView,
} from 'electron';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER_FEED_URL } from './server-feed';
import {
  attachBrowserBridge,
  BrowserController,
  BrowserError,
  browserStateMessage,
  type BrowserBridgeChild,
  type BrowserWebContents,
} from './browser';
import { CoreSupervisor, findFreePort, type ChildLike } from './core-supervisor';
import {
  attachSecretBridge,
  MemorySecretStoreLike,
  SafeStorageSecretStore,
  type SecretStoreLike,
} from './secret-store';
import { sanitizeEnv } from './env';
import { runSelfTest } from './self-test';
import { checkForUpdateNow, installUpdateNow, startAutoUpdate, updateState } from './updater';
import { RotatingLog } from './log-file';
import { installApplicationMenu } from './menu';
import { pickSource } from './screen-picker';
import { createAppTray, destroyAppTray } from './tray';
import { COMPACT_TITLE_BAR_HEIGHT, TITLE_BAR_HEIGHT, windowOptions } from './window-options';
import { loadWindowState, saveWindowState } from './window-state';

const here = dirname(fileURLToPath(import.meta.url));

// Production : aucune variable de test ne doit rester active (moteur factice, dossiers de test, crochets e2e…).
const sanitized = sanitizeEnv(process.env, app.isPackaged);
for (const name of sanitized.removed) delete process.env[name];

// Tests (Playwright) : dossier de données isolé.
if (process.env['LUMIO_USER_DATA']) app.setPath('userData', process.env['LUMIO_USER_DATA']);

let supervisor: CoreSupervisor | undefined;
let quitting = false;
let pickCount = 0;

let logFile: RotatingLog | undefined;
let coreToken = '';
/** Processus du cœur courant (change après un redémarrage) : destinataire de l'état du navigateur. */
let coreChild: BrowserBridgeChild | undefined;
/** Fenêtre propriétaire de la vue native du navigateur (une seule vue, rattachée à la fenêtre active). */
let browserView: WebContentsView | undefined;
let browserOwner: BrowserWindow | undefined;

/**
 * Navigateur intégré (Phase 9) : une vue native unique, profil isolé `persist:lumio-browser`, sans Node ni preload.
 * Permissions (caméra, micro, géolocalisation, notifications…) et téléchargements refusés.
 */
const browser = new BrowserController({
  createView: () => {
    const win = browserOwner ?? BrowserWindow.getAllWindows()[0];
    if (!win) throw new BrowserError('Fenêtre de Lumio indisponible');
    const ses = session.fromPartition('persist:lumio-browser');
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', (e) => {
      e.preventDefault();
      log('navigateur : téléchargement refusé');
    });
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
        backgroundThrottling: false, // l'agent pilote la page même masquée
      },
    });
    view.setBackgroundColor('#ffffff');
    browserView = view;
    browserOwner = win;
    win.contentView.addChildView(view);
    return {
      webContents: view.webContents as unknown as BrowserWebContents,
      setBounds: (r) => view.setBounds(r),
      setVisible: (v) => view.setVisible(v),
      clearData: async () => {
        await ses.clearStorageData();
        await ses.clearCache();
      },
    };
  },
  onState: (state) => coreChild?.postMessage?.(browserStateMessage(state)),
});
/** Journal : stderr + `userData/logs/lumio.log` (rotation 1 Mo × 5, secrets masqués). */
const log = (line: string) => {
  process.stderr.write(`[core] ${line}\n`);
  try {
    logFile ??= new RotatingLog(join(app.getPath('userData'), 'logs'), {
      secrets: () => (coreToken ? [coreToken] : []),
    });
    logFile.write(line);
  } catch {
    /* journal indisponible : jamais bloquant */
  }
};

/** Cœur et ressources : sources du dépôt en développement, `resources/` une fois empaqueté. */
function coreEntry(): string {
  if (process.env['LUMIO_CORE_ENTRY']) return process.env['LUMIO_CORE_ENTRY'];
  return app.isPackaged
    ? join(process.resourcesPath, 'core', 'dist', 'bin.js')
    : join(app.getAppPath(), '../../packages/core/dist/bin.js');
}

/** Secrets MCP : chiffrés par safeStorage, écrits par ce processus seulement (docs/mcp-secrets.md). */
function createSecretStore(): SecretStoreLike {
  // Hook de test de bout en bout (tests uniquement) : safeStorage n'a pas de trousseau sous xvfb.
  if (process.env['LUMIO_E2E_SECRET_STORE'] === 'memory') return new MemorySecretStoreLike();
  return new SafeStorageSecretStore(join(app.getPath('userData'), 'secrets.json'), safeStorage);
}

async function startCore(): Promise<CoreSupervisor> {
  const secretStore = createSecretStore();
  const engine = process.env['LUMIO_ENGINE'] === 'fake' ? 'fake' : 'claude';
  const entry = coreEntry();
  const native = join(dirname(entry), '../native/electron/better_sqlite3.node');
  const extraEnv: NodeJS.ProcessEnv = {};
  // (ces variables n'existent plus dans l'app empaquetée : `sanitizeEnv` les a retirées au démarrage)
  for (const k of [
    'LUMIO_FAKE_FIXTURE',
    'LUMIO_FAKE_DELAY',
    'LUMIO_E2E_CLAUDE_STATE_FILE',
    'LUMIO_E2E_CLAUDE_BIN',
    'LUMIO_SERVER_PACKAGE', // développement : paquet serveur construit localement (pnpm pack:server)
  ]) {
    const v = process.env[k];
    if (v) extraEnv[k] = v;
  }
  if (process.env['LUMIO_CLAUDE_HOME'])
    extraEnv['LUMIO_CLAUDE_HOME'] = process.env['LUMIO_CLAUDE_HOME']; // tests : faux ~/.claude.json
  // Serveurs distants : le cœur distant installé est exactement la version de l'app.
  extraEnv['LUMIO_APP_VERSION'] = app.getVersion();
  extraEnv['LUMIO_SERVER_FEED'] = SERVER_FEED_URL;
  // Cache de compilation V8 du cœur (Node ≥ 22.1) : les démarrages suivants évitent de recompiler le JS
  // (nombreux petits fichiers + antivirus sous Windows = démarrage lent).
  extraEnv['NODE_COMPILE_CACHE'] = join(app.getPath('userData'), 'core', 'compile-cache');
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
    token: (coreToken = randomBytes(32).toString('hex')),
    extraEnv,
    onChild: (child) => {
      attachSecretBridge(child, secretStore);
      coreChild = child;
      attachBrowserBridge(child, browser);
      child.postMessage?.(browserStateMessage(browser.state()));
    },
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

/**
 * `getDisplayMedia` de l'interface : menu natif des écrans et fenêtres, à chaque demande. Rien n'est partagé sans
 * un choix de l'utilisateur, et seule l'interface de Lumio peut le demander (jamais le navigateur intégré).
 */
function handleScreenShare(win: BrowserWindow): void {
  win.webContents.session.setDisplayMediaRequestHandler((request, callback) => {
    // `null` : refus, reçu comme une annulation par l'interface.
    const refuse = () => callback(null as unknown as Electron.Streams);
    if (win.isDestroyed() || !trusted(request.frame?.url)) return refuse();
    void desktopCapturer
      .getSources({ types: ['screen', 'window'], thumbnailSize: { width: 64, height: 36 } })
      .then((sources) =>
        pickSource(sources, (items, onClose) =>
          Menu.buildFromTemplate(items).popup({ window: win, callback: onClose }),
        ),
      )
      .then((source) => (source ? callback({ video: source }) : refuse()))
      .catch((e: unknown) => {
        log(`partage d'écran impossible : ${e instanceof Error ? e.message : String(e)}`);
        refuse();
      });
  });
}

function createWindow(): void {
  const icon = join(app.getAppPath(), 'build/icon.png');
  const userDataDir = app.getPath('userData');
  const isFirstWindow = BrowserWindow.getAllWindows().length === 0;
  const savedState = isFirstWindow
    ? loadWindowState(
        userDataDir,
        screen.getAllDisplays().map((d) => d.workArea),
      )
    : null;
  const win = new BrowserWindow(
    windowOptions(
      join(here, '../preload/index.cjs'),
      existsSync(icon) ? icon : undefined,
      savedState,
    ),
  );
  if (savedState?.isMaximized) win.maximize();
  if (savedState?.isFullScreen) win.setFullScreen(true);
  handleScreenShare(win);
  // Permission micro (audio uniquement) pour le Chat vocal sur l'origine fiable de l'interface.
  win.webContents.session.setPermissionRequestHandler((wc, permission, callback, details) => {
    // Montrer son écran à Lumy : le choix de la fenêtre (handleScreenShare) fait office d'accord.
    if (permission === 'display-capture') return callback(trusted(wc.getURL()));
    if (permission === 'media' && trusted(wc.getURL())) {
      const types = (details as { mediaTypes?: string[] } | undefined)?.mediaTypes;
      const audioOnly = !types || (types.includes('audio') && !types.includes('video'));
      callback(audioOnly);
      return;
    }
    callback(false);
  });
  win.webContents.session.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    const url = wc?.getURL() || requestingOrigin;
    if (permission === 'media' && trusted(url)) {
      const mediaType = (details as { mediaType?: string } | undefined)?.mediaType;
      return !mediaType || mediaType === 'audio';
    }
    return false;
  });
  // Menu contextuel natif (Couper / Copier / Coller / Tout sélectionner) dans les champs et textes sélectionnés.
  win.webContents.on('context-menu', (_event, params) => {
    const items: Electron.MenuItemConstructorOptions[] = [];
    if (params.isEditable) {
      items.push(
        { role: 'undo', label: 'Annuler', enabled: params.editFlags.canUndo },
        { role: 'redo', label: 'Rétablir', enabled: params.editFlags.canRedo },
        { type: 'separator' },
        { role: 'cut', label: 'Couper', enabled: params.editFlags.canCut },
        { role: 'copy', label: 'Copier', enabled: params.editFlags.canCopy },
        { role: 'paste', label: 'Coller', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', label: 'Tout sélectionner', enabled: params.editFlags.canSelectAll },
      );
    } else if (params.selectionText.trim().length > 0) {
      items.push({ role: 'copy', label: 'Copier' });
    }
    if (items.length > 0) Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.once('ready-to-show', () => win.show());
  win.on('close', () => {
    saveWindowState(userDataDir, win);
    if (browserOwner === win && browserView) {
      try {
        win.contentView.removeChildView(browserView);
      } catch {
        /* vue déjà détachée */
      }
      browserOwner = undefined;
    }
  });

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

// Une seule instance à la fois (par dossier de données) : relancer l'app ouvre une nouvelle fenêtre partageant le cœur.
const selfTest = process.argv.includes('--self-test');
if (!selfTest && !app.requestSingleInstanceLock()) {
  app.quit();
} else if (!selfTest) {
  app.on('second-instance', () => {
    if (app.hasSingleInstanceLock()) createWindow();
  });
}

void app.whenReady().then(async () => {
  if (selfTest) return void runSelfTest(coreEntry()); // diagnostic de l'app empaquetée : aucune fenêtre
  if (!app.hasSingleInstanceLock()) return;
  // Le cœur démarre tout de suite, en parallèle de la fenêtre et du reste de l'amorçage (v0.1.8).
  const coreStarting = startCore();
  startAutoUpdate(log);
  if (sanitized.removed.length)
    log(`variables de test ignorées en production : ${sanitized.removed.join(', ')}`);
  // Crochets de test (jamais en production : LUMIO_E2E_* est retiré plus haut).
  if (process.env['LUMIO_E2E_HOOKS'] === '1')
    (globalThis as Record<string, unknown>)['__lumioTest'] = {
      crashCore: () => supervisor?.crashForTest(),
      browserVisible: () => browser.visible(),
      /** Pilote le navigateur comme le ferait l'agent (snapshot, click, type, screenshot…). */
      browser: (req: unknown) =>
        browser.handle(
          BrowserRequestSchema.parse({
            type: 'lumio:browser',
            id: 0,
            source: 'agent',
            ...(req as object),
          }),
        ),
    };

  // Navigateur intégré : la seule IPC est la MISE EN PAGE de la vue native (rectangle ou masquée) ; ses actions
  // passent par le core (WebSocket), qui relaie au processus principal.
  ipcMain.on('lumio:browser-bounds', (e, rect: unknown) => {
    if (!trusted(e.senderFrame?.url)) return;
    const senderWin = BrowserWindow.fromWebContents(e.sender);
    if (senderWin && !senderWin.isDestroyed()) {
      if (!browserView) browserOwner = senderWin;
      else if (browserOwner !== senderWin) {
        try {
          if (browserOwner && !browserOwner.isDestroyed())
            browserOwner.contentView.removeChildView(browserView);
          senderWin.contentView.addChildView(browserView);
          browserOwner = senderWin;
        } catch (err) {
          log(`navigateur : ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    const r = rect as { x?: unknown; y?: unknown; width?: unknown; height?: unknown } | null;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : NaN);
    const box = r ? { x: num(r.x), y: num(r.y), width: num(r.width), height: num(r.height) } : null;
    try {
      browser.setBounds(box && Object.values(box).every((v) => !Number.isNaN(v)) ? box : null);
    } catch (err) {
      log(`navigateur : ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  ipcMain.on('lumio:new-window', (e) => {
    if (!trusted(e.senderFrame?.url)) return;
    installApplicationMenu({
    onNewWindow: () => createWindow(),
    onOpenDataDir: () => void shell.openPath(app.getPath('userData')),
    onCheckUpdate: () => checkForUpdateNow(),
  });

  if (process.env['LUMIO_E2E_HOOKS'] !== '1') {
    createAppTray({
      iconPath: join(app.getAppPath(), 'build/icon.png'),
      onShow: () => {
        const w = BrowserWindow.getAllWindows()[0];
        if (!w) {
          createWindow();
          return;
        }
        if (w.isMinimized()) w.restore();
        w.show();
        w.focus();
      },
      onNewWindow: () => createWindow(),
      onQuit: () => app.quit(),
    });
  }

  createWindow();
  });
  ipcMain.on('lumio:browser-open-external', (e) => {
    if (!trusted(e.senderFrame?.url)) return;
    const url = browser.currentUrl(); // jamais une URL venant du renderer
    if (url) void shell.openExternal(url);
  });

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

  // Informations d'app (affichées dans Réglages) et ouverture du dossier de données : IPC étroits, sans paramètre.
  ipcMain.handle('lumio:app-info', (e) => {
    if (!trusted(e.senderFrame?.url)) throw new Error('appelant non autorisé');
    return {
      version: app.getVersion(),
      electron: process.versions.electron,
      dataDir: app.getPath('userData'),
      packaged: app.isPackaged,
    };
  });
  // Mise à jour : état courant, recherche manuelle, installation (aucun paramètre venant du renderer).
  ipcMain.handle('lumio:update-state', (e) => {
    if (!trusted(e.senderFrame?.url)) throw new Error('appelant non autorisé');
    return updateState();
  });
  ipcMain.handle('lumio:update-check', (e) => {
    if (!trusted(e.senderFrame?.url)) throw new Error('appelant non autorisé');
    checkForUpdateNow();
  });
  ipcMain.handle('lumio:update-install', (e) => {
    if (!trusted(e.senderFrame?.url)) throw new Error('appelant non autorisé');
    installUpdateNow();
  });
  ipcMain.handle('lumio:open-data-dir', async (e) => {
    if (!trusted(e.senderFrame?.url)) throw new Error('appelant non autorisé');
    return (await shell.openPath(app.getPath('userData'))) || null; // chaîne d'erreur vide = succès
  });

  // Habillage de la fenêtre (fond + boutons natifs de la barre de titre Windows/Linux) aligné sur le thème.
  const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
  const windowThemes = new Map<number, string>();
  ipcMain.on('lumio:window-theme', (e, payload: unknown) => {
    if (!trusted(e.senderFrame?.url)) return;
    const p = payload as {
      backgroundColor?: unknown;
      titleBarColor?: unknown;
      symbolColor?: unknown;
      titleBarHeight?: unknown;
    } | null;
    if (
      typeof p?.backgroundColor !== 'string' ||
      typeof p?.titleBarColor !== 'string' ||
      typeof p?.symbolColor !== 'string' ||
      !HEX_COLOR.test(p.backgroundColor) ||
      !HEX_COLOR.test(p.titleBarColor) ||
      !HEX_COLOR.test(p.symbolColor)
    )
      return;
    const rawHeight =
      typeof p.titleBarHeight === 'number' && Number.isFinite(p.titleBarHeight)
        ? Math.round(p.titleBarHeight)
        : TITLE_BAR_HEIGHT;
    const height = Math.max(COMPACT_TITLE_BAR_HEIGHT, Math.min(64, rawHeight));
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w || w.isDestroyed()) return;
    // Mêmes couleurs et hauteur : rien à faire (réappliquer fait perdre le focus clavier à la page sous Linux).
    const sig = `${p.backgroundColor}|${p.titleBarColor}|${p.symbolColor}|${height}`;
    if (windowThemes.get(w.id) === sig) return;
    windowThemes.set(w.id, sig);
    w.setBackgroundColor(p.backgroundColor);
    try {
      w.setTitleBarOverlay?.({
        color: p.titleBarColor,
        symbolColor: p.symbolColor,
        height,
      });
    } catch {
      /* titleBarOverlay non pris en charge sur cette plateforme (ex. macOS) */
    }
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

  installApplicationMenu({
    onNewWindow: () => createWindow(),
    onOpenDataDir: () => void shell.openPath(app.getPath('userData')),
    onCheckUpdate: () => checkForUpdateNow(),
  });

  if (process.env['LUMIO_E2E_HOOKS'] !== '1') {
    createAppTray({
      iconPath: join(app.getAppPath(), 'build/icon.png'),
      onShow: () => {
        const w = BrowserWindow.getAllWindows()[0];
        if (!w) {
          createWindow();
          return;
        }
        if (w.isMinimized()) w.restore();
        w.show();
        w.focus();
      },
      onNewWindow: () => createWindow(),
      onQuit: () => app.quit(),
    });
  }

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  // La fenêtre existe même si le core ne démarre pas : le renderer affiche alors l'erreur.
  try {
    supervisor = await coreStarting;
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
  destroyAppTray();
  if (quitting || !supervisor) return;
  e.preventDefault();
  quitting = true;
  void supervisor.stop().finally(() => app.quit());
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
