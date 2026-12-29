import type { DesktopCapturerSource, MenuItemConstructorOptions } from 'electron';

/** Le clic peut arriver juste après la fermeture du menu. */
const CLOSE_GRACE_MS = 200;
const MAX_WINDOWS = 30;

const label = (name: string) => {
  const s = name.replace(/\s+/g, ' ').trim() || 'Sans titre';
  // « & » marque un raccourci clavier dans un menu Windows.
  return (s.length > 70 ? `${s.slice(0, 69)}…` : s).replaceAll('&', '&&');
};

/** Fait choisir un écran ou une fenêtre ; null si le menu est fermé sans choix. */
export function pickSource(
  sources: DesktopCapturerSource[],
  popup: (items: MenuItemConstructorOptions[], onClose: () => void) => void,
): Promise<DesktopCapturerSource | null> {
  const screens = sources.filter((s) => s.id.startsWith('screen:'));
  const windows = sources.filter((s) => !s.id.startsWith('screen:')).slice(0, MAX_WINDOWS);
  if (!sources.length) return Promise.resolve(null);
  return new Promise((resolve) => {
    const item = (s: DesktopCapturerSource, name: string): MenuItemConstructorOptions => ({
      label: label(name),
      ...(s.thumbnail.isEmpty() ? {} : { icon: s.thumbnail }),
      click: () => resolve(s),
    });
    popup(
      [
        { label: 'Montrer à Lumy…', enabled: false },
        ...windows.map((s) => item(s, s.name)),
        ...(windows.length && screens.length ? [{ type: 'separator' as const }] : []),
        ...screens.map((s, i) =>
          item(s, screens.length > 1 ? `Écran ${i + 1} en entier` : 'Tout l’écran'),
        ),
        { type: 'separator' },
        { label: 'Annuler', click: () => resolve(null) },
      ],
      () => setTimeout(() => resolve(null), CLOSE_GRACE_MS),
    );
  });
}
