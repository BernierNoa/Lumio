import { Button, Input, Select } from '@lumio/ui';
import type { LumySpace, LumySpaceItem } from '@lumio/protocol';
import { useMemo, useState, type ReactNode } from 'react';
import { Field, Modal, textareaCls } from '../agents/AgentsView';
import { Markdown } from '../chat/Markdown';
import { useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import {
  IconBrain,
  IconFileText,
  IconFolder,
  IconGlobe,
  IconKanban,
  IconPencil,
  IconPlus,
  IconSparkles,
  IconTrash,
} from '../shell/icons';
import { useLumy } from './hooks';
import { DOT_CLS, EmptyState, errText, fmtRelative } from './lumy-shared';

const ICONS: Record<string, () => ReactNode> = {
  sparkles: IconSparkles,
  brain: IconBrain,
  folder: IconFolder,
  globe: IconGlobe,
  kanban: IconKanban,
  file: IconFileText,
};

const STATUS_OPTIONS: Array<{ value: LumySpaceItem['status']; label: string }> = [
  { value: 'neutral', label: 'Neutre' },
  { value: 'ok', label: 'OK' },
  { value: 'warn', label: 'Attention' },
  { value: 'danger', label: 'Critique' },
];

function SpaceIcon({ icon }: { icon: string }) {
  const Known = ICONS[icon];
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
      {Known ? (
        <Known />
      ) : icon.trim() ? (
        <span className="text-base leading-none">{icon}</span>
      ) : (
        <IconSparkles />
      )}
    </span>
  );
}

function draftOf(space: LumySpace, patch: Partial<LumySpace> = {}) {
  return {
    id: space.id,
    slug: space.slug,
    title: space.title,
    icon: space.icon,
    description: space.description,
    content: space.content,
    items: space.items,
    pinned: space.pinned,
    ...patch,
  };
}

function SpaceEditor({ space, onClose }: { space: LumySpace | null; onClose: () => void }) {
  const { lumy } = useRuntime();
  const [title, setTitle] = useState(space?.title ?? '');
  const [icon, setIcon] = useState(space?.icon ?? 'sparkles');
  const [description, setDescription] = useState(space?.description ?? '');
  const [content, setContent] = useState(space?.content ?? '');
  const [pinned, setPinned] = useState(space?.pinned ?? false);
  const [items, setItems] = useState<LumySpaceItem[]>(space?.items ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setItem = (id: string, patch: Partial<LumySpaceItem>) =>
    setItems((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await lumy.upsertSpace({
        ...(space ? { id: space.id, slug: space.slug } : {}),
        title: title.trim(),
        icon: icon.trim() || 'sparkles',
        description,
        content,
        pinned,
        items: items.filter((i) => i.label.trim() !== ''),
      });
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={space ? 'Modifier l’espace' : 'Nouvel espace'} onClose={onClose}>
      <form
        className="space-y-4"
        data-testid="lumy-space-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) void submit();
        }}
      >
        <div className="grid grid-cols-[1fr_8rem] gap-3">
          <Field label="Titre">
            <Input
              autoFocus
              value={title}
              maxLength={80}
              placeholder="ex. Suivi du budget"
              data-testid="lumy-space-title"
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field label="Icône" hint="nom ou emoji">
            <Input value={icon} maxLength={16} onChange={(e) => setIcon(e.target.value)} />
          </Field>
        </div>
        <Field label="Description" hint="facultative">
          <Input
            value={description}
            maxLength={400}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-fg">Éléments suivis</h3>
            <Button
              variant="ghost"
              size="sm"
              disabled={items.length >= 50}
              onClick={() =>
                setItems((l) => [
                  ...l,
                  { id: crypto.randomUUID(), label: '', value: '', status: 'neutral', detail: '' },
                ])
              }
            >
              <IconPlus />
              Ajouter
            </Button>
          </div>
          {items.length === 0 && (
            <p className="text-xs text-fg-2">
              Des lignes « libellé — valeur » avec un statut, pour suivre un état d’un coup d’œil.
            </p>
          )}
          {items.map((item) => (
            <div
              key={item.id}
              className="space-y-1.5 rounded-lg border border-line bg-panel-2 p-2.5"
            >
              <div className="grid grid-cols-[1fr_1fr_auto] items-center gap-2 max-sm:grid-cols-1">
                <Input
                  value={item.label}
                  maxLength={120}
                  placeholder="Libellé"
                  aria-label="Libellé de l’élément"
                  onChange={(e) => setItem(item.id, { label: e.target.value })}
                />
                <Input
                  value={item.value}
                  maxLength={300}
                  placeholder="Valeur"
                  aria-label="Valeur de l’élément"
                  onChange={(e) => setItem(item.id, { value: e.target.value })}
                />
                <button
                  type="button"
                  aria-label="Retirer l’élément"
                  onClick={() => setItems((l) => l.filter((i) => i.id !== item.id))}
                  className="justify-self-end rounded-md p-1.5 text-fg-2 hover:text-danger"
                >
                  <IconTrash />
                </button>
              </div>
              <div className="grid grid-cols-[9rem_1fr] gap-2 max-sm:grid-cols-1">
                <Select
                  ariaLabel="Statut de l’élément"
                  value={item.status}
                  options={STATUS_OPTIONS}
                  className="w-full justify-between"
                  leading={<span className={`size-2 rounded-full ${DOT_CLS[item.status]}`} />}
                  onChange={(v) => setItem(item.id, { status: v as LumySpaceItem['status'] })}
                />
                <Input
                  value={item.detail}
                  maxLength={500}
                  placeholder="Détail (facultatif)"
                  aria-label="Détail de l’élément"
                  onChange={(e) => setItem(item.id, { detail: e.target.value })}
                />
              </div>
            </div>
          ))}
        </section>

        <Field label="Contenu" hint="Markdown">
          <textarea
            rows={8}
            className={`${textareaCls} font-mono text-xs`}
            value={content}
            data-testid="lumy-space-content"
            placeholder="# Notes&#10;- Point important…"
            onChange={(e) => setContent(e.target.value)}
          />
        </Field>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-fg">
          <input
            type="checkbox"
            className="accent-[var(--color-accent)]"
            checked={pinned}
            onChange={(e) => setPinned(e.target.checked)}
          />
          Épingler cet espace
        </label>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" disabled={!title.trim() || busy} data-testid="lumy-space-save">
            {space ? 'Enregistrer' : 'Créer l’espace'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function SpaceCard({ space, onEdit }: { space: LumySpace; onEdit: (s: LumySpace) => void }) {
  const { lumy } = useRuntime();
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const act = (fn: () => Promise<unknown>) => {
    setError(null);
    return fn().catch((e: unknown) => setError(errText(e)));
  };
  return (
    <article
      data-testid="lumy-space"
      className={`flex flex-col rounded-xl border bg-panel p-4 ${space.pinned ? 'border-accent/50' : 'border-line'}`}
    >
      <header className="flex items-start gap-3">
        <SpaceIcon icon={space.icon} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold text-fg">{space.title}</h3>
          {space.description && (
            <p className="line-clamp-2 text-xs text-fg-2">{space.description}</p>
          )}
        </div>
        <button
          type="button"
          aria-pressed={space.pinned}
          aria-label={space.pinned ? 'Désépingler l’espace' : 'Épingler l’espace'}
          title={space.pinned ? 'Désépingler' : 'Épingler'}
          onClick={() =>
            void act(() => lumy.upsertSpace(draftOf(space, { pinned: !space.pinned })))
          }
          className={`rounded-md px-1.5 py-1 text-xs font-medium ${space.pinned ? 'bg-accent/15 text-accent' : 'text-fg-2 hover:text-fg'}`}
        >
          {space.pinned ? 'Épinglé' : 'Épingler'}
        </button>
      </header>

      {space.items.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-panel-2">
          {space.items.map((item) => (
            <li key={item.id} className="flex items-start gap-2.5 px-3 py-2">
              <span
                className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT_CLS[item.status]}`}
                role="img"
                aria-label={STATUS_OPTIONS.find((o) => o.value === item.status)?.label}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-sm text-fg-2">{item.label}</span>
                  <span className="shrink-0 text-sm font-medium text-fg">{item.value}</span>
                </div>
                {item.detail && <p className="text-xs text-fg-muted">{item.detail}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {space.content && (
        <div className="mt-3 max-h-72 overflow-y-auto text-sm">
          <Markdown text={space.content} />
        </div>
      )}
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      <footer className="mt-auto flex items-center gap-2 pt-3">
        <span className="mr-auto text-xs text-fg-muted">
          Mis à jour {fmtRelative(space.updatedAt)}
        </span>
        <Button variant="ghost" size="sm" onClick={() => onEdit(space)}>
          <IconPencil />
          Modifier
        </Button>
        <button
          type="button"
          aria-label={`Supprimer l’espace ${space.title}`}
          onClick={() => setRemoving(true)}
          className="rounded-md p-1.5 text-fg-2 hover:text-danger"
        >
          <IconTrash />
        </button>
      </footer>
      {removing && (
        <ConfirmDialog
          title="Supprimer cet espace ?"
          text={`« ${space.title} » et tout son contenu seront supprimés définitivement.`}
          confirmLabel="Supprimer"
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false);
            void act(() => lumy.removeSpace(space.id));
          }}
        />
      )}
    </article>
  );
}

/** Onglet Espaces : pages vivantes (suivis, tableaux de bord) tenues par Lumy ou par toi. */
export function LumySpacesTab() {
  const spaces = useLumy((s) => s.snapshot?.spaces);
  const [editing, setEditing] = useState<LumySpace | null | 'new'>(null);
  const list = useMemo(
    () =>
      [...(spaces ?? [])].sort(
        (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt,
      ),
    [spaces],
  );
  return (
    <div
      className="mx-auto w-full max-w-5xl space-y-4 px-6 py-6 max-md:px-4"
      data-testid="lumy-spaces"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-fg">Espaces vivants</h2>
          <p className="mt-0.5 text-xs text-fg-2">
            Des pages persistantes que Lumy met à jour pour toi : suivis, tableaux de bord, notes.
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          data-testid="lumy-space-new"
          onClick={() => setEditing('new')}
        >
          <IconPlus />
          Nouvel espace
        </Button>
      </div>
      {list.length === 0 ? (
        <EmptyState>
          Aucun espace pour l’instant. Demande à Lumy d’en créer un, ou crée le tien.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-2 items-start gap-4 max-lg:grid-cols-1">
          {list.map((s) => (
            <SpaceCard key={s.id} space={s} onEdit={setEditing} />
          ))}
        </div>
      )}
      {editing !== null && (
        <SpaceEditor
          key={editing === 'new' ? 'new' : editing.id}
          space={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
