import { app, BrowserWindow, dialog } from 'electron';
import { autoUpdater } from 'electron-updater';

const FIRST_CHECK_MS = 30_000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * Mise à jour automatique (Windows, application installée) : l'URL du flux (`latest.yml`) est fixée à la
 * construction par `publish` dans electron-builder.yml. La nouvelle version est téléchargée en arrière-plan,
 * vérifiée (SHA-512 de `latest.yml`), puis une boîte de dialogue native propose de redémarrer. Sinon elle
 * s'installe à la fermeture de Lumio. Aucune donnée utilisateur n'est envoyée au serveur de mises à jour.
 */
export function startAutoUpdate(log: (line: string) => void): void {
  if (!app.isPackaged || process.platform !== 'win32') return;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = null;

  autoUpdater.on('update-available', (info) => log(`mise à jour ${info.version} disponible`));
  autoUpdater.on('error', (e) => log(`mise à jour : ${e instanceof Error ? e.message : String(e)}`));
  autoUpdater.on('update-downloaded', (info) => {
    log(`mise à jour ${info.version} téléchargée`);
    const win = BrowserWindow.getAllWindows()[0];
    const options = {
      type: 'info' as const,
      title: 'Mise à jour de Lumio',
      message: `Lumio ${info.version} est prête à être installée.`,
      detail: 'Redémarrer maintenant, ou elle sera installée à la fermeture de Lumio.',
      buttons: ['Redémarrer maintenant', 'Plus tard'],
      defaultId: 0,
      cancelId: 1,
    };
    void (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)).then((r) => {
      if (r.response === 0) autoUpdater.quitAndInstall();
    });
  });

  const check = () => {
    autoUpdater.checkForUpdates().catch((e: unknown) => {
      log(`recherche de mise à jour impossible : ${e instanceof Error ? e.message : String(e)}`);
    });
  };
  setTimeout(check, FIRST_CHECK_MS).unref();
  setInterval(check, CHECK_EVERY_MS).unref();
}
