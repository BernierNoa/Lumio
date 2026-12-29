import type { DesktopCapturerSource, MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { pickSource } from '../src/main/screen-picker';

const source = (id: string, name: string) =>
  ({ id, name, thumbnail: { isEmpty: () => true } }) as unknown as DesktopCapturerSource;
const sources = [source('screen:0:0', 'Entire screen'), source('window:1:0', 'Essai & co')];

describe('Choix de la fenêtre à montrer', () => {
  it('propose les fenêtres puis l’écran, et renvoie celle qui est cliquée', async () => {
    let items: MenuItemConstructorOptions[] = [];
    const picked = pickSource(sources, (i) => void (items = i));
    expect(items.map((i) => i.label ?? '—')).toEqual([
      'Montrer à Lumy…',
      'Essai && co',
      '—',
      'Tout l’écran',
      '—',
      'Annuler',
    ]);
    items[1]!.click!({} as never, undefined, {} as never);
    expect(await picked).toBe(sources[1]);
  });

  it('menu fermé sans choix : rien n’est partagé, mais un clic tardif compte', async () => {
    vi.useFakeTimers();
    const closed = pickSource(sources, (_, onClose) => onClose());
    const late = pickSource(sources, (items, onClose) => {
      onClose();
      items[3]!.click!({} as never, undefined, {} as never);
    });
    await vi.advanceTimersByTimeAsync(500);
    expect(await closed).toBeNull();
    expect(await late).toBe(sources[0]);
    vi.useRealTimers();
  });

  it('aucune source : refus sans menu', async () => {
    const popup = vi.fn();
    expect(await pickSource([], popup)).toBeNull();
    expect(popup).not.toHaveBeenCalled();
  });
});
