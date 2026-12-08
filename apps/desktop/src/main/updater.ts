import type { UpdateState } from '@lumio/protocol';
import { app, BrowserWindow, powerMonitor } from 'electron';
import { autoUpdater } from 'electron-updater';
import {
  friendlyUpdateError,
  reduceUpdate,
  retryDelayMs,
  type UpdateEvent,
} from './update-machine';

const FIRST_CHECK_MS = 10_000;
const CHECK_EVERY_MS = 2 * 60 * 60 * 1000;
/** Au retour sur la fenêtre, on revérifie si la dernière recherche date de plus d'une heure. */
const FOCUS_RECHECK_MS = 60 * 60 * 1000;
/** Une recherche qui n'aboutit pas dans ce délai est abandonnée (réseau coupé, proxy muet) au lieu de rester « en cours ». */
const CHECK_TIMEOUT_MS = 45_000;
/** Garde-fou contre la dérive des minuteurs (veille prolongée) : on compare l'âge de la dernière recherche. */
const WATCHDOG_EVERY_MS = 10 * 60 * 1000;
/** Délai après le retour de veille, le temps que le réseau revienne. */
const RESUME_CHECK_MS = 15_000;

let state: UpdateState = { state: 'unsupported' };
let checkNow: () => void = () => undefined;

export const updateState = (): UpdateState => state;
export const checkForUpdateNow = (): void => checkNow();
export function installUpdateNow(): void {
  if (state.state === 'ready') autoUpdater.quitAndInstall();
}

function push(next: UpdateState): void {
  state = next;
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('lumio:update-state', state);
}

/**
 * Mise à jour automatique (Windows, application installée) : l'URL du flux (`latest.yml`) est fixée à la
 * construction par `publish` dans electron-builder.yml. Vérification peu après le démarrage, toutes les 2 h et
 * au retour sur la fenêtre ; téléchargement en arrière-plan (SHA-512 vérifié) ; l'interface affiche l'état et
 * propose « Redémarrer maintenant » (sinon installation à la fermeture). En cas d'échec, nouvelle tentative
 * espacée. Aucune donnée utilisateur n'est envoyée au serveur de mises à jour.
 */
export function startAutoUpdate(log: (line: string) => void): void {
  if (!app.isPackaged || process.platform !== 'win32') return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = null;

  autoUpdater.requestHeaders = { 'Cache-Control': 'no-cache' };

  let failures = 0;
  let timer: NodeJS.Timeout | undefined;
  let lastCheck = 0;
  let lastOk = 0;
  /** Numéro de la recherche en cours : une réponse tardive d'une recherche abandonnée est ignorée. */
  let attempt = 0;
  const apply = (ev: UpdateEvent) => push(reduceUpdate(state, ev));

  const schedule = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(check, ms);
    timer.unref();
  };
  /** Échec d'une recherche (une seule fois par tentative, qu'il vienne de la promesse ou de l'évènement). */
  const fail = (e: unknown, id: number): void => {
    if (id !== attempt || state.state === 'ready') return;
    attempt += 1; // clôt la tentative : un second signal d'erreur pour la même recherche est ignoré
    failures += 1;
    const msg = friendlyUpdateError(e);
    log(`recherche de mise à jour impossible : ${msg}`);
    state = { state: 'idle' };
    apply({ type: 'error', message: msg, at: Date.now() });
    schedule(retryDelayMs(failures));
  };
  function check(): void {
    if (state.state === 'ready' || state.state === 'downloading') return;
    // Une recherche récente est déjà en cours ; au-delà du délai elle est considérée bloquée et relancée.
    if (state.state === 'checking' && Date.now() - lastCheck < CHECK_TIMEOUT_MS) return;
    attempt += 1;
    const id = attempt;
    lastCheck = Date.now();
    state = { state: 'idle' };
    apply({ type: 'checking' });
    const guard = setTimeout(() => fail(new Error('délai dépassé'), id), CHECK_TIMEOUT_MS);
    guard.unref();
    autoUpdater
      .checkForUpdates()
      .then((result) => {
        clearTimeout(guard);
        // Rien ni « disponible » ni « à jour » n'a été émis (mise à jour désactivée, résultat vide).
        if (!result && id === attempt) fail(new Error('mises à jour indisponibles'), id);
        else if (id === attempt) lastOk = Date.now();
      })
      .catch((e: unknown) => {
        clearTimeout(guard);
        fail(e, id);
      });
  }
  checkNow = check;

  autoUpdater.on('update-available', (info) => {
    log(`mise à jour ${info.version} disponible`);
    apply({ type: 'available', version: info.version });
  });
  autoUpdater.on('update-not-available', () => {
    failures = 0;
    lastOk = Date.now();
    apply({ type: 'none', at: Date.now() });
    schedule(CHECK_EVERY_MS);
  });
  autoUpdater.on('download-progress', (p) => apply({ type: 'progress', percent: p.percent }));
  autoUpdater.on('update-downloaded', (info) => {
    log(`mise à jour ${info.version} téléchargée`);
    failures = 0;
    apply({ type: 'downloaded', version: info.version });
  });
  autoUpdater.on('error', (e) => {
    // Erreur pendant la recherche ou le téléchargement : on repart de zéro à la prochaine tentative.
    if (state.state === 'downloading') attempt += 1; // rouvre une tentative pour que fail() l'accepte
    fail(e, attempt);
  });

  app.on('browser-window-focus', () => {
    if (Date.now() - lastCheck > FOCUS_RECHECK_MS) check();
  });
  // Retour de veille : les minuteurs ont pu être suspendus et le réseau n'est pas encore là.
  powerMonitor.on('resume', () => schedule(RESUME_CHECK_MS));
  const watchdog = setInterval(() => {
    const idle = state.state === 'idle' || state.state === 'error';
    if (idle && Date.now() - Math.max(lastCheck, lastOk) > CHECK_EVERY_MS + 5 * 60_000) check();
    else if (state.state === 'checking' && Date.now() - lastCheck > CHECK_TIMEOUT_MS * 2) check();
  }, WATCHDOG_EVERY_MS);
  watchdog.unref();

  state = { state: 'idle' };
  schedule(FIRST_CHECK_MS);
}
