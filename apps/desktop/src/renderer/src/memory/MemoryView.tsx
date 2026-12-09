import type { MemoryItemInfo } from '@lumio/protocol';
import { Button, Input } from '@lumio/ui';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useStore } from 'zustand';
import { textareaCls } from '../agents/AgentsView';
import { useChat, useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { IconBrain, IconDownload, IconPlus, IconTrash } from '../shell/icons';
import { buildMemoryExport, parseMemoryImport } from './memory-controller';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Télécharge un fichier texte (Electron et interface web). */
function download(name: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const groupKey = (i: MemoryItemInfo) => (i.scope === 'global' ? '' : i.scopeId);
const groupTitle = (i: MemoryItemInfo) =>
  i.scope === 'global'
    ? 'Global — toutes les conversations'
    : `${i.scopeId.startsWith('chat:') ? 'Projet du Chat' : 'Projet de code'} — ${i.scopeLabel || 'projet supprimé'}`;

function Row({ item }: { item: MemoryItemInfo }) {
  const { memory } = useRuntime();
  return (
    <li
      className="group flex items-start gap-3 border-b border-line px-1 py-3 last:border-0"
      data-testid="memory-row"
    >
      <button
        type="button"
        onClick={() => void memory.pin(item.id, !item.pinned)}
        aria-pressed={item.pinned}
        aria-label={item.pinned ? 'Désépingler' : 'Épingler (toujours injecté en priorité)'}
        title={item.pinned ? 'Épinglé' : 'Épingler'}
        className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-xs transition hover:bg-panel-3 ${item.pinned ? 'text-accent' : 'text-fg-2 opacity-50 hover:opacity-100'}`}
      >
        ★
      </button>
      <div className="min-w-0 flex-1">
        <div className="whitespace-pre-wrap break-words text-sm">{item.content}</div>
        <div className="mt-0.5 text-[11px] text-fg-2">
          {new Date(item.updatedAt).toLocaleDateString()}
          {item.uses > 0 && ` · retrouvé ${item.uses} fois`}
        </div>
      </div>
      <button
        type="button"
        onClick={() => void memory.remove(item.id)}
        aria-label="Oublier ce fait"
        className="flex size-8 items-center justify-center rounded-lg text-fg-2 opacity-0 pointer-coarse:opacity-100 transition group-hover:opacity-100 hover:bg-panel-3 hover:text-danger focus-visible:opacity-100"
      >
        <IconTrash />
      </button>
    </li>
  );
}

/** Page « Mémoire » : ce que Lumio retient d'une conversation à l'autre ; voir, ajouter, exporter, importer. */
export function MemoryView() {
  const { memory, app } = useRuntime();
  const { items, loaded, error } = useStore(memory.store);
  const link = useChat((s) => s.link);
  const enabled = useChat((s) => s.settings.memoryEnabled);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [pinNew, setPinNew] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [pending, setPending] = useState<ReturnType<typeof parseMemoryImport> | null>(null);
  const [asGlobal, setAsGlobal] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (link === 'open') void memory.refresh();
  }, [memory, link]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, { title: string; items: MemoryItemInfo[] }>();
    for (const i of items) {
      if (q && !i.content.toLowerCase().includes(q)) continue;
      const k = groupKey(i);
      const g = map.get(k) ?? { title: groupTitle(i), items: [] };
      g.items.push(i);
      map.set(k, g);
    }
    return [...map.entries()].sort(([a], [b]) =>
      a === '' ? -1 : b === '' ? 1 : a.localeCompare(b),
    );
  }, [items, query]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    await memory.add(text);
    if (pinNew) {
      const added = memory.store
        .getState()
        .items.find(
          (i) => i.scope === 'global' && i.content === text.replace(/\s+/g, ' ').slice(0, 280),
        );
      if (added && !added.pinned) await memory.pin(added.id, true);
    }
    setDraft('');
    setPinNew(false);
  };

  const onFile = async (file: File | undefined) => {
    setFileError(null);
    setNotice(null);
    if (!file) return;
    try {
      setPending(parseMemoryImport(await file.text()));
    } catch (e) {
      setPending(null);
      setFileError(errText(e));
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const confirmImport = async () => {
    if (!pending) return;
    const n = await memory.import(
      asGlobal ? pending.map((i) => ({ ...i, scope: 'global' as const, scopeId: '' })) : pending,
    );
    setPending(null);
    setNotice(`${n} fait${n > 1 ? 's' : ''} importé${n > 1 ? 's' : ''}.`);
  };

  const hasProjectFacts = pending?.some((i) => i.scope === 'project') ?? false;

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-bg" aria-label="Mémoire">
      <div className="mx-auto max-w-3xl p-8 max-md:p-4">
        <div className="flex items-start justify-between gap-6 max-md:flex-col">
          <div>
            <h1 className="text-lg font-semibold">Mémoire</h1>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-fg-2">
              Les faits durables que Lumio retient d’une conversation à l’autre (préférences,
              décisions, conventions). Un petit résumé (≈ 400 tokens max) est ajouté au démarrage de
              chaque session ; l’IA peut aussi en ajouter ou en oublier elle-même.
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              variant="ghost"
              disabled={items.length === 0}
              onClick={() =>
                download(
                  `lumio-memoire-${new Date().toISOString().slice(0, 10)}.json`,
                  buildMemoryExport(items),
                )
              }
              data-testid="memory-export"
            >
              <IconDownload /> Exporter
            </Button>
            <Button
              variant="ghost"
              onClick={() => fileRef.current?.click()}
              data-testid="memory-import-open"
            >
              Importer
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,.txt,.md,application/json,text/plain"
              className="hidden"
              data-testid="memory-import-file"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
          </div>
        </div>

        <section className="mt-6 flex items-start gap-4 rounded-2xl border border-line bg-panel p-4">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">Mémoire active</div>
            <p className="mt-1 text-xs leading-relaxed text-fg-2">
              {enabled
                ? 'Les faits sont ajoutés aux nouvelles sessions et l’IA dispose des outils remember / recall / forget.'
                : 'Désactivée : rien n’est injecté et l’IA n’a pas accès à la mémoire. Les faits restent enregistrés.'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Mémoire active"
            data-testid="memory-enabled"
            onClick={() => void app.updateSettings({ memoryEnabled: !enabled })}
            className={`relative h-6 w-11 shrink-0 rounded-full border transition ${enabled ? 'border-accent bg-accent-btn' : 'border-line bg-panel-3'}`}
          >
            <span
              className={`absolute top-0.5 size-4.5 rounded-full bg-fg transition-all ${enabled ? 'left-[22px]' : 'left-0.5'}`}
            />
          </button>
        </section>

        {(error || fileError) && (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger"
          >
            {error ?? fileError}
          </p>
        )}
        {notice && (
          <p role="status" className="mt-4 text-sm text-fg-2" data-testid="memory-notice">
            {notice}
          </p>
        )}

        {pending && (
          <section
            className="mt-6 rounded-2xl border border-line-strong bg-panel p-5 lumio-pop"
            data-testid="memory-import-preview"
          >
            <h2 className="text-sm font-semibold">
              Importer {pending.length} fait{pending.length > 1 ? 's' : ''} ?
            </h2>
            <ul className="mt-3 max-h-48 list-disc overflow-y-auto pl-5 text-xs text-fg-2">
              {pending.slice(0, 20).map((i, n) => (
                <li key={n}>{i.content}</li>
              ))}
              {pending.length > 20 && <li>… et {pending.length - 20} autres</li>}
            </ul>
            {hasProjectFacts && (
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={asGlobal}
                  onChange={(e) => setAsGlobal(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Importer les faits de projet comme faits globaux (les projets d’une autre machine
                n’existent pas ici)
              </label>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPending(null)}>
                Annuler
              </Button>
              <Button onClick={() => void confirmImport()} data-testid="memory-import-confirm">
                Importer
              </Button>
            </div>
          </section>
        )}

        <form onSubmit={(e) => void add(e)} className="mt-6 flex flex-col gap-2">
          <label className="text-sm font-medium" htmlFor="memory-new">
            Ajouter un fait
          </label>
          <textarea
            id="memory-new"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={280}
            rows={2}
            placeholder="Ex. : Réponds toujours en français, je préfère pnpm à npm."
            className={textareaCls}
            data-testid="memory-new"
          />
          <div className="flex items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-fg-2">
              <input
                type="checkbox"
                checked={pinNew}
                onChange={(e) => setPinNew(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              Épingler
            </label>
            <span className="text-[11px] text-fg-2">{draft.length}/280</span>
            <Button type="submit" disabled={!draft.trim()} data-testid="memory-add">
              <IconPlus /> Ajouter
            </Button>
          </div>
        </form>

        <div className="mt-8 flex items-center justify-between gap-3">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher dans la mémoire…"
            aria-label="Rechercher dans la mémoire"
          />
          <Button
            variant="ghost"
            disabled={items.length === 0}
            onClick={() => setClearing(true)}
            data-testid="memory-clear"
          >
            Tout effacer
          </Button>
        </div>

        {loaded && items.length === 0 ? (
          <div
            className="mt-6 flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line px-6 py-10 text-center"
            data-testid="memory-empty"
          >
            <span className="flex size-11 items-center justify-center rounded-2xl border border-line-strong bg-panel text-accent [&_svg]:size-5">
              <IconBrain />
            </span>
            <p className="max-w-sm text-sm leading-relaxed text-fg-2">
              Rien en mémoire pour l’instant. Demande à l’IA de retenir quelque chose, ajoute un
              fait ici ou importe un fichier.
            </p>
          </div>
        ) : (
          groups.map(([key, g]) => (
            <section key={key} className="mt-6">
              <h2 className="text-sm font-medium">{g.title}</h2>
              <ul className="mt-2" aria-label={g.title}>
                {g.items.map((i) => (
                  <Row key={i.id} item={i} />
                ))}
              </ul>
            </section>
          ))
        )}
        {loaded && items.length > 0 && groups.length === 0 && (
          <p className="mt-6 text-sm text-fg-2">Aucun fait ne correspond.</p>
        )}
      </div>
      {clearing && (
        <ConfirmDialog
          title="Tout effacer ?"
          text="Tous les faits mémorisés (globaux et de projets) seront supprimés. Pense à exporter d’abord si besoin."
          confirmLabel="Tout effacer"
          onCancel={() => setClearing(false)}
          onConfirm={() => {
            setClearing(false);
            void memory.clear();
          }}
        />
      )}
    </main>
  );
}
