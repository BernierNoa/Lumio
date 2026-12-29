import type { DirListing } from '@lumio/protocol';
import { Button, Input } from '@lumio/ui';
import { useCallback, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { useRuntime } from '../chat/runtime';
import { IconArrowLeft, IconFolder } from '../shell/icons';

/** Choix d'un dossier de projet sur le serveur distant (le sélecteur natif ne voit que ce PC). */
export function RemoteFolderPicker() {
  const { remote } = useRuntime();
  const open = useStore(remote.store, (s) => s.picker);
  const [listing, setListing] = useState<DirListing | null>(null);
  const [path, setPath] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    (p?: string) =>
      remote.listDirs(p).then(
        (l) => {
          setListing(l);
          setPath(l.path);
          setError(null);
        },
        (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
      ),
    [remote],
  );

  useEffect(() => {
    if (!open) return;
    void load();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && remote.finishPick(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, load, remote]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={() => remote.finishPick(null)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rfp-title"
        className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-2xl border border-line-strong bg-panel p-5 shadow-[var(--shadow-pop)] lumio-pop max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:lumy-sheet"
        onClick={(e) => e.stopPropagation()}
        data-testid="remote-folder-picker"
      >
        <h2 id="rfp-title" className="text-base font-semibold">
          Choisir un dossier sur le serveur
        </h2>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void load(path);
          }}
        >
          <button
            type="button"
            aria-label="Dossier parent"
            disabled={!listing?.parent}
            onClick={() => listing?.parent && void load(listing.parent)}
            className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-line text-fg-2 transition hover:bg-panel-3 hover:text-fg disabled:opacity-30 max-md:size-11"
          >
            <IconArrowLeft />
          </button>
          <Input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            aria-label="Chemin"
            spellCheck={false}
            className="font-mono text-xs"
            data-testid="remote-folder-path"
          />
        </form>
        {error && (
          <p role="alert" className="mt-2 text-xs text-danger">
            {error}
          </p>
        )}
        <ul
          className="mt-3 min-h-40 flex-1 overflow-y-auto rounded-xl border border-line bg-panel-2 p-1"
          aria-label="Dossiers"
        >
          {listing?.dirs.length === 0 && (
            <li className="px-3 py-6 text-center text-xs text-fg-2">Aucun sous-dossier</li>
          )}
          {listing?.dirs.map((d) => (
            <li key={d}>
              <button
                type="button"
                onClick={() => void load(`${listing.path.replace(/\/$/, '')}/${d}`)}
                className="flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm text-fg transition hover:bg-panel-3 max-md:min-h-11 [&_svg]:text-fg-2"
                data-testid="remote-folder-item"
              >
                <IconFolder />
                <span className="truncate">{d}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" size="sm" onClick={() => listing && void load(listing.home)}>
            Dossier personnel
          </Button>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => remote.finishPick(null)}>
              Annuler
            </Button>
            <Button
              disabled={!listing}
              onClick={() => listing && remote.finishPick(listing.path)}
              data-testid="remote-folder-choose"
            >
              Choisir ce dossier
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
