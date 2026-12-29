import {
  MEMORY_CATEGORY_LABELS,
  MEMORY_CONTENT_MAX_CHARS,
  type MemoryCategory,
  type MemoryItemInfo,
} from '@lumio/protocol';
import { Button, Input } from '@lumio/ui';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useStore } from 'zustand';
import { textareaCls } from '../agents/AgentsView';
import { useChat, useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { IconBrain, IconDownload, IconPlus, IconTrash } from '../shell/icons';
import {
  buildMemoryExport,
  parseMemoryFiles,
  type parseMemoryImport,
} from './memory-controller';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const CATEGORIES = Object.keys(MEMORY_CATEGORY_LABELS) as MemoryCategory[];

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
    : i.scope === 'agent'
      ? `Agent — ${i.scopeLabel || 'agent supprimé'}`
      : `${i.scopeId.startsWith('chat:') ? 'Projet du Chat' : 'Projet de code'} — ${i.scopeLabel || 'projet supprimé'}`;

function Switch({
  checked,
  label,
  testId,
  onToggle,
}: {
  checked: boolean;
  label: string;
  testId?: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      onClick={onToggle}
      className={`relative h-6 w-11 shrink-0 rounded-full border transition max-md:before:absolute max-md:before:-inset-2.5 max-md:before:content-[''] ${checked ? 'border-accent bg-accent-btn' : 'border-line bg-panel-3'}`}
    >
      <span
        className={`absolute top-0.5 size-4.5 rounded-full bg-fg transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`}
      />
    </button>
  );
}

function Row({
  item,
  selected,
  onToggleSelect,
}: {
  item: MemoryItemInfo;
  selected: boolean;
  onToggleSelect: () => void;
}) {
  const { memory } = useRuntime();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.content);
  const [cat, setCat] = useState<MemoryCategory>(item.category);
  const [tagsText, setTagsText] = useState(item.tags.join(', '));
  const [importance, setImportance] = useState(item.importance);

  const saveEdit = async (e: FormEvent) => {
    e.preventDefault();
    const content = draft.trim();
    if (!content) return;
    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await memory.update(item.id, { content, category: cat, tags, importance });
    setEditing(false);
  };

  if (editing) {
    return (
      <li className="border-b border-line px-1 py-3 last:border-0" data-testid="memory-row">
        <form onSubmit={(e) => void saveEdit(e)} className="space-y-2 rounded-xl border border-line-strong bg-panel p-3">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={MEMORY_CONTENT_MAX_CHARS}
            rows={3}
            className={textareaCls}
            autoFocus
          />
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={cat}
              onChange={(e) => setCat(e.target.value as MemoryCategory)}
              aria-label="Catégorie"
              className="rounded-lg border border-line bg-bg px-2 py-1 text-xs text-fg"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {MEMORY_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="Tags séparés par virgule…"
              className="min-w-[140px] flex-1 rounded-lg border border-line bg-bg px-2 py-1 text-xs text-fg"
            />
            <label className="flex items-center gap-1 text-fg-2">
              Importance
              <select
                value={importance}
                onChange={(e) => setImportance(Number(e.target.value))}
                className="rounded-lg border border-line bg-bg px-1.5 py-1 text-xs text-fg"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}/5
                  </option>
                ))}
              </select>
            </label>
            <div className="ml-auto flex gap-1.5">
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Annuler
              </Button>
              <Button type="submit" disabled={!draft.trim()}>
                Enregistrer
              </Button>
            </div>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li
      className="group flex items-start gap-2.5 border-b border-line/60 px-2.5 py-2.5 transition-colors last:border-0 hover:bg-panel/60"
      data-testid="memory-row"
    >
      <input
        type="checkbox"
        checked={selected}
        onChange={onToggleSelect}
        aria-label="Sélectionner ce fait"
        className="mt-1.5 size-3.5 max-md:size-5 shrink-0 cursor-pointer accent-[var(--accent)] opacity-40 transition group-hover:opacity-100 checked:opacity-100"
      />
      <button
        type="button"
        onClick={() => void memory.pin(item.id, !item.pinned)}
        aria-pressed={item.pinned}
        aria-label={item.pinned ? 'Désépingler' : 'Épingler (toujours injecté en priorité)'}
        title={item.pinned ? 'Épinglé dans le bloc Core' : 'Épingler'}
        className={`mt-0.5 flex size-6 max-md:size-10 shrink-0 items-center justify-center rounded-md text-xs transition hover:bg-panel-3 ${item.pinned ? 'text-accent' : 'text-fg-2 opacity-50 hover:opacity-100'}`}
      >
        ★
      </button>
      <div className="min-w-0 flex-1">
        <div className="whitespace-pre-wrap break-words text-sm">{item.content}</div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-2">
          <span className="rounded-md border border-line bg-panel-3 px-1.5 py-0.5 text-[10px] font-medium text-fg">
            {MEMORY_CATEGORY_LABELS[item.category]}
          </span>
          {item.tags.slice(0, 4).map((t) => (
            <span
              key={t}
              className="rounded-md bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent"
            >
              #{t}
            </span>
          ))}
          {item.entities.slice(0, 3).map((e) => (
            <span
              key={e}
              className="rounded-md border border-line/70 px-1.5 py-0.5 text-[10px] text-fg-2"
            >
              {e}
            </span>
          ))}
          <span>· {new Date(item.updatedAt).toLocaleDateString()}</span>
          {item.uses > 0 && <span>· retrouvé {item.uses}×</span>}
          {item.sourceType === 'auto_extract' && <span>· auto</span>}
          {item.hasEmbedding && <span title="Indexé sémantiquement">· vec</span>}
          {item.expiresAt && (
            <span>· expire le {new Date(item.expiresAt).toLocaleDateString()}</span>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100 pointer-coarse:opacity-100 max-md:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          onClick={() => {
            setDraft(item.content);
            setCat(item.category);
            setTagsText(item.tags.join(', '));
            setImportance(item.importance);
            setEditing(true);
          }}
          className="rounded-lg px-2 py-1 max-md:min-h-10 max-md:px-3 text-xs text-fg-2 hover:bg-panel-3 hover:text-fg"
        >
          Modifier
        </button>
        <button
          type="button"
          onClick={() => void memory.remove(item.id)}
          aria-label="Oublier ce fait"
          className="flex size-8 max-md:size-10 items-center justify-center rounded-lg text-fg-2 hover:bg-panel-3 hover:text-danger"
        >
          <IconTrash />
        </button>
      </div>
    </li>
  );
}

type MemoryTab = 'active' | 'simulator' | 'trash' | 'health';

/** Page « Mémoire » v2 : gestion structurée, simulateur d'injection, santé/consolidation, embeddings locaux, corbeille. */
export function MemoryView() {
  const { memory, app } = useRuntime();
  const { items, archivedItems, health, preview, embedding, graph, loaded, busy, error } = useStore(
    memory.store,
  );
  const link = useChat((s) => s.link);
  const settings = useChat((s) => s.settings);
  const projects = useChat((s) => s.projects);
  const projectList = useMemo(
    () => Object.values(projects).sort((a, b) => a.name.localeCompare(b.name)),
    [projects],
  );

  const [tab, setTab] = useState<MemoryTab>('active');
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState<MemoryCategory | 'all'>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState('');
  const [draftCat, setDraftCat] = useState<MemoryCategory>('fact');
  const [draftScope, setDraftScope] = useState<string>('global');
  const [pinNew, setPinNew] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [pending, setPending] = useState<ReturnType<typeof parseMemoryImport> | null>(null);
  const [asGlobal, setAsGlobal] = useState(false);
  const [simQuery, setSimQuery] = useState('');
  const [simProjectId, setSimProjectId] = useState<string>('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (link === 'open') {
      void memory.refresh(true);
      void memory.loadDiagnostics();
    }
  }, [memory, link]);

  useEffect(() => {
    if (tab === 'simulator' && link === 'open') {
      void memory.previewContext({
        query: simQuery,
        projectId: simProjectId || null,
      });
    }
  }, [tab, link, memory, simQuery, simProjectId]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, { title: string; items: MemoryItemInfo[] }>();
    for (const i of items) {
      if (catFilter !== 'all' && i.category !== catFilter) continue;
      if (
        q &&
        !i.content.toLowerCase().includes(q) &&
        !i.tags.some((t) => t.toLowerCase().includes(q)) &&
        !i.entities.some((e) => e.toLowerCase().includes(q))
      ) {
        continue;
      }
      const k = groupKey(i);
      const g = map.get(k) ?? { title: groupTitle(i), items: [] };
      g.items.push(i);
      map.set(k, g);
    }
    return [...map.entries()].sort(([a], [b]) =>
      a === '' ? -1 : b === '' ? 1 : a.localeCompare(b),
    );
  }, [items, query, catFilter]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    const isProject = draftScope.startsWith('code:');
    await memory.add(text, {
      scope: isProject ? 'project' : 'global',
      ...(isProject ? { scopeId: draftScope } : {}),
      category: draftCat,
      pinned: pinNew,
    });
    setDraft('');
    setPinNew(false);
  };

  const onFiles = async (fileList: FileList | null) => {
    setFileError(null);
    setNotice(null);
    if (!fileList || fileList.length === 0) return;
    try {
      const files = await Promise.all(
        Array.from(fileList).map(async (f) => ({ name: f.name, content: await f.text() })),
      );
      setPending(parseMemoryFiles(files));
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
    setNotice(`${n} fait${n > 1 ? 's' : ''} importé${n > 1 ? 's' : ''} proprement.`);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const deleteSelected = async () => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    const n = await memory.bulkRemove(ids);
    setSelectedIds(new Set());
    setNotice(`${n} fait${n > 1 ? 's' : ''} déplacé${n > 1 ? 's' : ''} dans la corbeille.`);
  };

  const runCleanup = async () => {
    const n = await memory.cleanup({ removeYaml: true, archiveExpired: true });
    setNotice(
      n
        ? `${n} élément${n > 1 ? 's' : ''} nettoyé${n > 1 ? 's' : ''} (déplacés dans la corbeille).`
        : 'Rien à nettoyer.',
    );
  };

  const runConsolidate = async () => {
    setNotice(null);
    const res = await memory.consolidate();
    if (res) setNotice(res.summary);
  };

  const runDownloadEmbeddings = async () => {
    setNotice('Téléchargement du modèle multilingue local (~75 Mo) et indexation…');
    const st = await memory.downloadEmbeddings();
    if (st?.state === 'ready') {
      setNotice(`Modèle prêt : ${st.embeddedCount}/${st.totalCount} faits indexés sémantiquement.`);
    }
  };

  const hasProjectFacts = pending?.some((i) => i.scope === 'project') ?? false;
  const issueCount =
    (health?.yamlArtifacts.length ?? 0) +
    (health?.expired.length ?? 0) +
    (health?.duplicates.length ?? 0);

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-bg" aria-label="Mémoire">
      <div className="mx-auto max-w-4xl p-8 max-md:p-4">
        <div className="flex items-start justify-between gap-6 max-md:flex-col">
          <div>
            <h1 className="text-lg font-semibold">Mémoire</h1>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-fg-2">
              Mémoire cognitive en 3 couches : profil Core, faits sémantiques dynamiquement adaptés
              à chaque conversation et mémoire épisodique des échanges passés.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button
              variant="ghost"
              disabled={busy || items.length === 0}
              onClick={() => void runConsolidate()}
              data-testid="memory-consolidate"
            >
              {busy ? 'Consolidation…' : 'Consolider'}
            </Button>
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
              multiple
              accept=".json,.txt,.md,application/json,text/plain"
              className="hidden"
              data-testid="memory-import-file"
              onChange={(e) => void onFiles(e.target.files)}
            />
          </div>
        </div>

        {/* Cartes de réglages rapides */}
        <div className="mt-5 grid grid-cols-3 gap-2.5 max-md:grid-cols-1">
          <section className="flex items-start justify-between gap-3 rounded-xl border border-line/80 bg-panel/80 p-3.5">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-fg">Mémoire active</div>
              <p className="mt-1 text-xs leading-relaxed text-fg-2">
                {settings.memoryEnabled
                  ? 'Injection dynamique + outils lumio_memory actifs.'
                  : 'Désactivée : rien n’est injecté ni enregistré.'}
              </p>
            </div>
            <Switch
              checked={settings.memoryEnabled}
              label="Mémoire active"
              testId="memory-enabled"
              onToggle={() => void app.updateSettings({ memoryEnabled: !settings.memoryEnabled })}
            />
          </section>

          <section className="flex items-start justify-between gap-3 rounded-xl border border-line/80 bg-panel/80 p-3.5">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-fg">Extraction auto</div>
              <p className="mt-1 text-xs leading-relaxed text-fg-2">
                Retient automatiquement les faits durables en fin de discussion (annulable en 1 clic).
              </p>
            </div>
            <Switch
              checked={settings.memoryAutoExtract}
              label="Extraction automatique"
              testId="memory-auto-extract"
              onToggle={() =>
                void app.updateSettings({ memoryAutoExtract: !settings.memoryAutoExtract })
              }
            />
          </section>

          <section className="flex flex-col justify-between gap-2 rounded-xl border border-line/80 bg-panel/80 p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-fg">Embeddings locaux FR/EN</div>
                <p className="mt-1 text-xs leading-relaxed text-fg-2">
                  {embedding?.state === 'ready'
                    ? `Actif (${embedding.embeddedCount}/${embedding.totalCount} indexés · ~55 Mo RAM)`
                    : embedding?.state === 'downloading'
                      ? `Téléchargement… ${embedding.progressPct ?? 0}%`
                      : embedding?.state === 'disabled'
                        ? 'Désactivé (FTS5 seul).'
                        : 'Non téléchargé (~75 Mo, ~55 Mo RAM, 100 % local).'}
                </p>
              </div>
              <Switch
                checked={settings.memoryLocalEmbeddings}
                label="Embeddings locaux"
                onToggle={() =>
                  void app.updateSettings({
                    memoryLocalEmbeddings: !settings.memoryLocalEmbeddings,
                  })
                }
              />
            </div>
            {settings.memoryLocalEmbeddings && embedding && embedding.state !== 'ready' && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void runDownloadEmbeddings()}
              >
                {embedding.state === 'downloading'
                  ? 'Téléchargement…'
                  : 'Télécharger & indexer'}
              </Button>
            )}
            {settings.memoryLocalEmbeddings &&
              embedding?.state === 'ready' &&
              embedding.embeddedCount < embedding.totalCount && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void runDownloadEmbeddings()}
                >
                  Indexer les {embedding.totalCount - embedding.embeddedCount} restants
                </Button>
              )}
          </section>
        </div>

        {/* Bandeau diagnostic santé */}
        {health && issueCount > 0 && (
          <section className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/40 bg-warn/10 px-4 py-3 text-xs">
            <div className="space-y-0.5 text-fg">
              <div className="font-medium">Entretien recommandé de la mémoire</div>
              <div className="text-fg-2">
                {[
                  health.yamlArtifacts.length > 0 &&
                    `${health.yamlArtifacts.length} artefact(s) YAML`,
                  health.truncated.length > 0 && `${health.truncated.length} fait(s) tronqué(s)`,
                  health.expired.length > 0 && `${health.expired.length} fait(s) expiré(s)`,
                  health.duplicates.length > 0 &&
                    `${health.duplicates.length} doublon(s) potentiel(s)`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
            <div className="flex gap-2">
              {(health.yamlArtifacts.length > 0 || health.expired.length > 0) && (
                <Button variant="ghost" onClick={() => void runCleanup()}>
                  Nettoyer automatiquement
                </Button>
              )}
              <Button disabled={busy} onClick={() => void runConsolidate()}>
                Consolider
              </Button>
            </div>
          </section>
        )}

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
              Importer {pending.length} fait{pending.length > 1 ? 's' : ''} (YAML & wikilinks
              nettoyés) ?
            </h2>
            <ul className="mt-3 max-h-48 list-disc overflow-y-auto pl-5 text-xs text-fg-2">
              {pending.slice(0, 20).map((i, n) => (
                <li key={n}>
                  <span className="font-medium text-fg">
                    [{MEMORY_CATEGORY_LABELS[i.category ?? 'fact']}]
                  </span>{' '}
                  {i.content}
                </li>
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
                Importer les faits de projet comme faits globaux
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

        {/* Onglets */}
        <div className="mt-6 inline-flex flex-wrap gap-0.5 rounded-lg border border-line/70 bg-panel-2/90 p-0.5 text-xs max-md:flex max-md:w-full max-md:flex-nowrap max-md:overflow-x-auto no-scrollbar">
          {(
            [
              ['active', `Souvenirs (${items.length})`],
              ['simulator', 'Simulateur (« Que voit l’IA ? »)'],
              ['trash', `Corbeille & historique (${archivedItems.length})`],
              ['health', 'Graphe & santé'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-md px-3 py-1.5 max-md:min-h-10 max-md:shrink-0 max-md:whitespace-nowrap font-medium transition-colors ${
                tab === id
                  ? 'bg-panel-3 text-fg shadow-xs'
                  : 'text-fg-2 hover:text-fg'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'active' && (
          <>
            <form onSubmit={(e) => void add(e)} className="mt-5 flex flex-col gap-2">
              <label className="text-sm font-medium" htmlFor="memory-new">
                Ajouter un fait
              </label>
              <textarea
                id="memory-new"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={MEMORY_CONTENT_MAX_CHARS}
                rows={2}
                placeholder="Ex. : Réponds toujours en français, je préfère pnpm à npm."
                className={textareaCls}
                data-testid="memory-new"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={draftCat}
                    onChange={(e) => setDraftCat(e.target.value as MemoryCategory)}
                    aria-label="Catégorie"
                    className="rounded-lg border border-line bg-panel px-2 py-1 text-xs text-fg"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {MEMORY_CATEGORY_LABELS[c]}
                      </option>
                    ))}
                  </select>
                  <select
                    value={draftScope}
                    onChange={(e) => setDraftScope(e.target.value)}
                    aria-label="Portée"
                    className="rounded-lg border border-line bg-panel px-2 py-1 text-xs text-fg"
                  >
                    <option value="global">Global</option>
                    {projectList.map((p) => (
                      <option key={p.id} value={`code:${p.id}`}>
                        Projet : {p.name}
                      </option>
                    ))}
                  </select>
                  <label className="flex cursor-pointer items-center gap-1.5 text-fg-2">
                    <input
                      type="checkbox"
                      checked={pinNew}
                      onChange={(e) => setPinNew(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    Épingler
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-fg-2">
                    {draft.length}/{MEMORY_CONTENT_MAX_CHARS}
                  </span>
                  <Button type="submit" disabled={!draft.trim()} data-testid="memory-add">
                    <IconPlus /> Ajouter
                  </Button>
                </div>
              </div>
            </form>

            {/* Recherche + filtres par catégorie + actions en masse */}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-[200px] flex-1">
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Rechercher par texte, tag ou entité…"
                  aria-label="Rechercher dans la mémoire"
                />
              </div>
              {selectedIds.size > 0 && (
                <Button variant="ghost" onClick={() => void deleteSelected()}>
                  Archiver la sélection ({selectedIds.size})
                </Button>
              )}
              <Button
                variant="ghost"
                disabled={items.length === 0}
                onClick={() => setClearing(true)}
                data-testid="memory-clear"
              >
                Tout effacer
              </Button>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5 text-xs max-md:flex-nowrap max-md:overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setCatFilter('all')}
                className={`rounded-full border px-2.5 py-0.5 max-md:min-h-9 max-md:shrink-0 max-md:px-3 transition ${catFilter === 'all' ? 'border-accent bg-accent/15 text-accent' : 'border-line text-fg-2 hover:text-fg'}`}
              >
                Toutes ({items.length})
              </button>
              {CATEGORIES.map((c) => {
                const count = items.filter((i) => i.category === c).length;
                if (!count) return null;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCatFilter(c)}
                    className={`rounded-full border px-2.5 py-0.5 max-md:min-h-9 max-md:shrink-0 max-md:px-3 transition ${catFilter === c ? 'border-accent bg-accent/15 text-accent' : 'border-line text-fg-2 hover:text-fg'}`}
                  >
                    {MEMORY_CATEGORY_LABELS[c]} ({count})
                  </button>
                );
              })}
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
                  Rien en mémoire pour l’instant. Parle normalement, ajoute un fait ici ou importe
                  des fichiers Markdown / Obsidian / JSON.
                </p>
              </div>
            ) : (
              groups.map(([key, g]) => {
                const codeProjId = key.startsWith('code:') ? key.slice(5) : null;
                return (
                  <section key={key} className="mt-6">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-medium">{g.title}</h2>
                      {codeProjId && (
                        <div className="flex gap-1.5 text-[11px]">
                          <button
                            type="button"
                            className="rounded-md border border-line px-2 py-0.5 text-fg-2 hover:text-fg"
                            onClick={() =>
                              void memory.syncProject(codeProjId, 'export').then((r) => {
                                if (r) setNotice(`Exporté ${r.synced} fait(s) vers ${r.path}`);
                              })
                            }
                          >
                            Exporter .lumio/memory.md
                          </button>
                          <button
                            type="button"
                            className="rounded-md border border-line px-2 py-0.5 text-fg-2 hover:text-fg"
                            onClick={() =>
                              void memory.syncProject(codeProjId, 'import').then((r) => {
                                if (r) setNotice(`Importé ${r.synced} fait(s) depuis ${r.path}`);
                              })
                            }
                          >
                            Importer .lumio/memory.md
                          </button>
                        </div>
                      )}
                    </div>
                    <ul className="mt-2" aria-label={g.title}>
                      {g.items.map((i) => (
                        <Row
                          key={i.id}
                          item={i}
                          selected={selectedIds.has(i.id)}
                          onToggleSelect={() => toggleSelect(i.id)}
                        />
                      ))}
                    </ul>
                  </section>
                );
              })
            )}
            {loaded && items.length > 0 && groups.length === 0 && (
              <p className="mt-6 text-sm text-fg-2">Aucun fait ne correspond.</p>
            )}
          </>
        )}

        {tab === 'simulator' && (
          <section className="mt-5 space-y-4">
            <div className="flex flex-wrap gap-2">
              <div className="min-w-[220px] flex-1">
                <Input
                  value={simQuery}
                  onChange={(e) => setSimQuery(e.target.value)}
                  placeholder="Teste un premier message (ex. : aide-moi pour mon PEA ou mon portfolio)…"
                  aria-label="Message test pour le simulateur mémoire"
                />
              </div>
              <select
                value={simProjectId}
                onChange={(e) => setSimProjectId(e.target.value)}
                aria-label="Projet simulé"
                className="rounded-xl border border-line bg-panel px-3 py-2 text-xs text-fg"
              >
                <option value="">Conversation globale</option>
                {projectList.map((p) => (
                  <option key={p.id} value={p.id}>
                    Projet : {p.name}
                  </option>
                ))}
              </select>
            </div>
            {preview ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3 text-xs text-fg-2">
                  <span>
                    Budget utilisé : <strong className="text-fg">{preview.chars}</strong> /{' '}
                    {settings.memoryContextBudgetChars} car. (≈ {preview.tokens} tokens)
                  </span>
                  <span>· Core : {preview.coreItems.length}</span>
                  <span>· Projet : {preview.projectItems.length}</span>
                  <span>· Dynamique : {preview.dynamicItems.length}</span>
                </div>
                <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-2xl border border-line bg-panel p-4 font-mono text-xs leading-relaxed text-fg">
                  {preview.block || '(rien ne serait injecté)'}
                </pre>
              </div>
            ) : (
              <p className="text-sm text-fg-2">Chargement de l’aperçu…</p>
            )}
          </section>
        )}

        {tab === 'trash' && (
          <section className="mt-5">
            {archivedItems.length === 0 ? (
              <p className="text-sm text-fg-2">
                La corbeille et l’historique des faits remplacés sont vides.
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {archivedItems.map((i) => (
                  <li key={i.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-fg-2 line-through">{i.content}</div>
                      <div className="mt-1 text-[11px] text-fg-2">
                        {i.status === 'superseded' ? 'Remplacé par une version plus récente' : 'Archivé'} ·{' '}
                        {new Date(i.updatedAt).toLocaleDateString()}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <Button variant="ghost" onClick={() => void memory.restore(i.id)}>
                        Restaurer
                      </Button>
                      <Button variant="ghost" onClick={() => void memory.purge(i.id)}>
                        Purger
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {tab === 'health' && (
          <section className="mt-5 space-y-5">
            {health?.coreSummary && (
              <div className="rounded-2xl border border-line bg-panel p-4">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-fg-2">
                  Profil synthétique Core (injecté en tête)
                </h2>
                <p className="mt-2 text-sm leading-relaxed">{health.coreSummary}</p>
              </div>
            )}
            {health && (
              <div className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
                {[
                  ['Actifs', String(health.active)],
                  ['Indexés (vec)', `${health.embedded}/${health.active}`],
                  ['Tokens totaux', `≈ ${health.estimatedTokens}`],
                  ['Liens graphe', String(graph?.links.length ?? 0)],
                ].map(([label, val]) => (
                  <div key={label} className="rounded-2xl border border-line bg-panel p-3">
                    <div className="text-[11px] text-fg-2">{label}</div>
                    <div className="mt-1 text-base font-semibold">{val}</div>
                  </div>
                ))}
              </div>
            )}
            {graph && graph.entities.length > 0 && (
              <div className="rounded-2xl border border-line bg-panel p-4">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-fg-2">
                  Entités & thèmes principaux ({graph.entities.length})
                </h2>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {graph.entities.map((e) => (
                    <button
                      key={e.name}
                      type="button"
                      onClick={() => {
                        setQuery(e.name);
                        setTab('active');
                      }}
                      className="rounded-full border border-line bg-bg px-2.5 py-1 text-xs text-fg transition hover:border-accent hover:text-accent"
                    >
                      {e.name} <span className="text-fg-2">({e.count})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      {clearing && (
        <ConfirmDialog
          title="Tout effacer ?"
          text="Tous les faits mémorisés (globaux, projets et agents) seront définitivement supprimés. Pense à exporter d’abord si besoin."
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
