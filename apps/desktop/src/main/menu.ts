import { app, Menu, type MenuItemConstructorOptions } from 'electron';

export interface AppMenuHandlers {
  onNewWindow: () => void;
  onOpenDataDir: () => void;
  onCheckUpdate: () => void;
}

/**
 * Menu natif de l'application (Apple HIG + Electron) : expose les raccourcis système standard
 * (Édition, Affichage, Fenêtre) et les actions fenêtre sans ajouter d'IPC métier.
 */
export function installApplicationMenu(handlers: AppMenuHandlers): void {
  const isMac = process.platform === 'darwin';

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const, label: 'À propos de Lumio' },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const, label: 'Masquer Lumio' },
              { role: 'hideOthers' as const, label: 'Masquer les autres' },
              { role: 'unhide' as const, label: 'Tout afficher' },
              { type: 'separator' as const },
              { role: 'quit' as const, label: 'Quitter Lumio' },
            ],
          },
        ]
      : []),
    {
      label: 'Fichier',
      submenu: [
        {
          label: 'Nouvelle fenêtre',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => handlers.onNewWindow(),
        },
        {
          label: 'Ouvrir le dossier de données',
          click: () => handlers.onOpenDataDir(),
        },
        { type: 'separator' },
        isMac
          ? { role: 'close', label: 'Fermer la fenêtre' }
          : { role: 'quit', label: 'Quitter Lumio' },
      ],
    },
    {
      label: 'Édition',
      submenu: [
        { role: 'undo', label: 'Annuler' },
        { role: 'redo', label: 'Rétablir' },
        { type: 'separator' },
        { role: 'cut', label: 'Couper' },
        { role: 'copy', label: 'Copier' },
        { role: 'paste', label: 'Coller' },
        { role: 'selectAll', label: 'Tout sélectionner' },
      ],
    },
    {
      label: 'Affichage',
      submenu: [
        { role: 'reload', label: 'Actualiser' },
        { role: 'forceReload', label: 'Forcer l’actualisation' },
        { role: 'toggleDevTools', label: 'Outils de développement' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Taille réelle' },
        { role: 'zoomIn', label: 'Zoom avant' },
        { role: 'zoomOut', label: 'Zoom arrière' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Plein écran' },
      ],
    },
    {
      label: 'Fenêtre',
      submenu: [
        { role: 'minimize', label: 'Réduire' },
        ...(isMac
          ? [
              { role: 'zoom' as const, label: 'Agrandir' },
              { type: 'separator' as const },
              { role: 'front' as const, label: 'Tout ramener au premier plan' },
            ]
          : [{ role: 'close' as const, label: 'Fermer' }]),
      ],
    },
    {
      label: 'Aide',
      submenu: [
        {
          label: 'Rechercher des mises à jour',
          click: () => handlers.onCheckUpdate(),
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
