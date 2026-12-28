import { Menu, nativeImage, Tray } from 'electron';
import { existsSync } from 'node:fs';

/** Référence module indispensable : sans elle, le ramasse-miettes détruit l'icône silencieusement. */
let tray: Tray | null = null;

export interface TrayHandlers {
  iconPath: string;
  onShow: () => void;
  onNewWindow: () => void;
  onQuit: () => void;
}

/** Crée l'icône de zone de notification (system tray) avec menu contextuel natif. */
export function createAppTray(handlers: TrayHandlers): void {
  if (tray || !existsSync(handlers.iconPath)) return;
  try {
    const raw = nativeImage.createFromPath(handlers.iconPath);
    if (raw.isEmpty()) return;
    const icon = raw.resize({ width: 16, height: 16 });
    if (process.platform === 'darwin') icon.setTemplateImage(true);

    tray = new Tray(icon);
    tray.setToolTip('Lumio');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Afficher Lumio', click: () => handlers.onShow() },
        { label: 'Nouvelle fenêtre', click: () => handlers.onNewWindow() },
        { type: 'separator' },
        { label: 'Quitter Lumio', click: () => handlers.onQuit() },
      ]),
    );
    tray.on('click', () => handlers.onShow());
  } catch {
    tray = null;
  }
}

export function destroyAppTray(): void {
  try {
    tray?.destroy();
  } catch {
    /* déjà détruit */
  }
  tray = null;
}
