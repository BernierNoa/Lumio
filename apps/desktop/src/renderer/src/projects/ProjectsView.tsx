import { Button, Input, Select } from '@lumio/ui';
import {
  CHAT_PROJECT_CAPACITY_TOKENS,
  type ChatProjectDocInfo,
  type ChatProjectInfo,
} from '@lumio/protocol';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { navigate } from '../router';
import { useChat, useRuntime } from '../chat/runtime';
import { formatWhen } from '../chat/groups';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import {
  IconArchive,
  IconArrowLeft,
  IconClose,
  IconFolder,
  IconPaperclip,
  IconPencil,
  IconPlus,
  IconSearch,
  IconSend,
  IconTrash,
} from '../shell/icons';
import { MEDIA_ACCEPT } from '../chat/media';
import { MediaTray, useMediaAttachments } from '../chat/MediaTray';
import { KNOWLEDGE_EXTENSIONS, type ProjectsUiState } from './projects-controller';

function useProjects<T>(selector: (s: ProjectsUiState) => T): T {
  return useStore(useRuntime().projects.store, selector);
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Fenêtre modale simple (Échap ferme, clic hors du cadre ferme). */
function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`flex max-h-[85vh] w-full flex-col rounded-2xl border border-line-strong bg-panel p-5 shadow-[var(--shadow-pop)] lumio-pop ${wide ? 'max-w-3xl' : 'max-w-lg'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="truncate text-base font-semibold">{title}</h2>
          <button
            type="button"
            aria-label="Fermer"
            onClick={onClose}
            className="rounded-md p-1.5 text-fg-2 hover:text-fg"
          >
            <IconClose />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const textareaCls =
  'w-full resize-none rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-fg placeholder:text-fg-2 focus:border-accent focus:outline-none';

function ProjectForm({
  initial,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  initial?: { name: string; description: string };
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (name: string, description: string) => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        setBusy(true);
        onSubmit(name.trim(), description.trim())
          .catch((err: unknown) => setError(errText(err)))
          .finally(() => setBusy(false));
      }}
    >
      <label className="block space-y-1.5">
        <span className="text-sm text-fg-2">Sur quoi travailles-tu ?</span>
        <Input
          autoFocus
          value={name}
          maxLength={120}
          placeholder="Nomme ton projet"
          data-testid="project-name"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm text-fg-2">Que cherches-tu à accomplir ?</span>
        <textarea
          rows={4}
          value={description}
          maxLength={2000}
          placeholder="Décris ton projet, tes objectifs, le sujet…"
          className={textareaCls}
          data-testid="project-description"
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Annuler
        </Button>
        <Button type="submit" disabled={!name.trim() || busy} data-testid="project-submit">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

type Sort = 'recent' | 'name' | 'created';

function ProjectCard({ p, now }: { p: ChatProjectInfo; now: number }) {
  const { projects } = useRuntime();
  return (
    <div className="group relative">
      <button
        type="button"
        data-testid="project-card"
        onClick={() => void projects.open(p.id)}
        className="flex h-full w-full flex-col gap-2 rounded-xl border border-line/80 bg-panel/80 p-4 text-left transition hover:border-line-strong hover:bg-panel hover:shadow-[var(--shadow-card)]"
      >
        <span className="flex items-center gap-2 pr-7">
          <span className="truncate text-sm font-semibold text-fg">{p.name}</span>
          {p.archivedAt && (
            <span className="shrink-0 rounded bg-panel-3 px-1.5 py-0.5 text-[10px] text-fg-2">
              Archivé
            </span>
          )}
        </span>
        <span className="line-clamp-2 min-h-[2.5em] text-xs text-fg-2">
          {p.description || 'Aucune description'}
        </span>
        <span className="mt-auto text-[11px] text-fg-2">
          Mis à jour {formatWhen(p.updatedAt, now)}
        </span>
      </button>
      <button
        type="button"
        aria-label={
          p.starred ? `Retirer « ${p.name} » des favoris` : `Mettre « ${p.name} » en favori`
        }
        aria-pressed={p.starred}
        onClick={() => void projects.update(p.id, { starred: !p.starred }).catch(() => undefined)}
        className={`absolute top-3 right-3 rounded-md p-1 text-sm ${p.starred ? 'text-warn' : 'text-fg-2 opacity-0 pointer-coarse:opacity-100 group-hover:opacity-100 focus:opacity-100'}`}
      >
        {p.starred ? '★' : '☆'}
      </button>
    </div>
  );
}

function ProjectList() {
  const { projects } = useRuntime();
  const all = useProjects((s) => s.projects);
  const loaded = useProjects((s) => s.loaded);
  const now = useChat((s) => s.now);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const items = Object.values(all).filter(
      (p) =>
        (archived ? p.archivedAt !== null : p.archivedAt === null) &&
        (!q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)),
    );
    const by: Record<Sort, (a: ChatProjectInfo, b: ChatProjectInfo) => number> = {
      recent: (a, b) => b.updatedAt - a.updatedAt,
      name: (a, b) => a.name.localeCompare(b.name, 'fr'),
      created: (a, b) => b.createdAt - a.createdAt,
    };
    return items.sort((a, b) => Number(b.starred) - Number(a.starred) || by[sort](a, b));
  }, [all, query, sort, archived]);

  return (
    <div className="mx-auto w-full max-w-5xl px-8 py-8 max-md:px-4 max-md:py-5">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold">Projets</h1>
        <Button onClick={() => setCreating(true)} data-testid="new-project">
          <IconPlus />
          Nouveau projet
        </Button>
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <span className="pointer-events-none absolute top-2.5 left-3 text-fg-2">
            <IconSearch />
          </span>
          <Input
            className="pl-8"
            placeholder="Rechercher un projet…"
            aria-label="Rechercher un projet"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="w-48">
          <Select
            ariaLabel="Trier"
            value={sort}
            onChange={(v: string) => setSort(v as Sort)}
            options={[
              { value: 'recent', label: 'Activité récente' },
              { value: 'name', label: 'Nom' },
              { value: 'created', label: 'Date de création' },
            ]}
          />
        </div>
        <Button variant="ghost" size="sm" onClick={() => setArchived((a) => !a)}>
          <IconArchive />
          {archived ? 'Projets actifs' : 'Archivés'}
        </Button>
      </div>
      {!loaded ? (
        <p className="mt-10 text-center text-sm text-fg-2">Chargement…</p>
      ) : list.length === 0 ? (
        <div
          className="mt-16 flex flex-col items-center gap-3 text-center"
          data-testid="projects-empty"
        >
          <span className="text-accent">
            <IconFolder />
          </span>
          <p className="max-w-sm text-sm text-fg-2">
            {query
              ? `Aucun projet pour « ${query} ».`
              : archived
                ? 'Aucun projet archivé.'
                : 'Regroupe tes conversations, donne des instructions à Claude et ajoute des documents qu’il consultera dans chaque chat du projet.'}
          </p>
          {!query && !archived && (
            <Button variant="ghost" onClick={() => setCreating(true)}>
              <IconPlus />
              Créer un projet
            </Button>
          )}
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
          {list.map((p) => (
            <ProjectCard key={p.id} p={p} now={now} />
          ))}
        </div>
      )}
      {creating && (
        <Modal title="Créer un projet" onClose={() => setCreating(false)}>
          <ProjectForm
            submitLabel="Créer le projet"
            onCancel={() => setCreating(false)}
            onSubmit={async (name, description) => {
              const p = await projects.create(name, description);
              setCreating(false);
              await projects.open(p.id);
            }}
          />
        </Modal>
      )}
    </div>
  );
}

function InstructionsModal({
  project,
  onClose,
}: {
  project: ChatProjectInfo;
  onClose: () => void;
}) {
  const { projects } = useRuntime();
  const [text, setText] = useState(project.instructions);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Instructions du projet" onClose={onClose} wide>
      <p className="mb-3 text-sm text-fg-2">
        Dis à Claude comment répondre dans les conversations de « {project.name} » : ton, rôle,
        format, contraintes…
      </p>
      <textarea
        autoFocus
        rows={14}
        value={text}
        maxLength={40_000}
        className={textareaCls}
        placeholder="Ex. : Tu es mon relecteur. Réponds en français, de façon concise, et propose toujours une version corrigée."
        data-testid="instructions-input"
        onChange={(e) => setText(e.target.value)}
      />
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Annuler
        </Button>
        <Button
          data-testid="instructions-save"
          onClick={() =>
            void projects
              .update(project.id, { instructions: text })
              .then(onClose, (e: unknown) => setError(errText(e)))
          }
        >
          Enregistrer les instructions
        </Button>
      </div>
    </Modal>
  );
}

function TextDocModal({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { projects } = useRuntime();
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title="Ajouter du contenu texte" onClose={onClose} wide>
      <div className="space-y-3">
        <Input
          autoFocus
          placeholder="Titre"
          aria-label="Titre du contenu"
          value={name}
          maxLength={200}
          data-testid="doc-title"
          onChange={(e) => setName(e.target.value)}
        />
        <textarea
          rows={14}
          value={content}
          className={textareaCls}
          placeholder="Colle ici le texte que Claude doit connaître…"
          aria-label="Contenu"
          data-testid="doc-content"
          onChange={(e) => setContent(e.target.value)}
        />
      </div>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Annuler
        </Button>
        <Button
          disabled={!name.trim() || !content}
          data-testid="doc-save"
          onClick={() =>
            void projects
              .addText(projectId, name, content)
              .then(onClose, (e: unknown) => setError(errText(e)))
          }
        >
          Ajouter
        </Button>
      </div>
    </Modal>
  );
}

function DocPreview({ doc, onClose }: { doc: ChatProjectDocInfo; onClose: () => void }) {
  const { projects } = useRuntime();
  const [content, setContent] = useState<string | null>(null);
  useEffect(() => {
    void projects.readDoc(doc.id).then(setContent, (e: unknown) => setContent(errText(e)));
  }, [projects, doc.id]);
  return (
    <Modal title={doc.name} onClose={onClose} wide>
      <p className="mb-2 text-xs text-fg-2">
        {doc.lines} lignes · ~{doc.tokens.toLocaleString('fr-FR')} tokens
      </p>
      <pre className="min-h-0 flex-1 overflow-auto rounded-lg border border-line bg-panel-2 p-3 font-mono text-xs whitespace-pre-wrap text-fg">
        {content ?? 'Chargement…'}
      </pre>
    </Modal>
  );
}

function Knowledge({ project }: { project: ChatProjectInfo }) {
  const { projects } = useRuntime();
  const docs = useProjects((s) => s.docs);
  const fileRef = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const [preview, setPreview] = useState<ChatProjectDocInfo | null>(null);
  const [removing, setRemoving] = useState<ChatProjectDocInfo | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);

  function importFiles(files: readonly File[]) {
    if (files.length === 0) return;
    setMessage(null);
    setImporting(true);
    void projects
      .addFiles(project.id, files)
      .then((refused) => {
        if (refused.length) setMessage(`Non ajoutés : ${refused.join(' ; ')}`);
      })
      .finally(() => setImporting(false));
  }
  const pct = Math.min(
    100,
    Math.round((project.knowledgeTokens / CHAT_PROJECT_CAPACITY_TOKENS) * 100),
  );

  return (
    <section
      className={`rounded-xl border bg-panel p-4 transition ${
        dragging ? 'border-accent ring-2 ring-accent/25' : 'border-line'
      }`}
      aria-label="Connaissances du projet"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        const files = [...(e.dataTransfer?.files ?? [])];
        if (files.length === 0) return;
        e.preventDefault();
        importFiles(files);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Connaissances du projet</h2>
        <div className="relative">
          <button
            type="button"
            aria-label="Ajouter des connaissances"
            aria-expanded={menu}
            data-testid="knowledge-add"
            disabled={importing}
            onClick={() => setMenu((m) => !m)}
            className="rounded-md p-1.5 text-fg-2 hover:bg-panel-3 hover:text-fg disabled:opacity-50"
          >
            <IconPlus />
          </button>
          {menu && (
            <div
              role="menu"
              className="absolute right-0 z-20 mt-1 w-56 rounded-lg border border-line-strong bg-panel-2 p-1 shadow-[var(--shadow-pop)]"
            >
              <button
                role="menuitem"
                type="button"
                data-testid="knowledge-add-files"
                className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-panel-3"
                onClick={() => {
                  setMenu(false);
                  fileRef.current?.click();
                }}
              >
                Importer des fichiers (texte, PDF)
              </button>
              <button
                role="menuitem"
                type="button"
                data-testid="knowledge-add-text"
                className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-panel-3"
                onClick={() => {
                  setMenu(false);
                  setTextOpen(true);
                }}
              >
                Ajouter du contenu texte
              </button>
            </div>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          data-testid="knowledge-file-input"
          accept={[...KNOWLEDGE_EXTENSIONS, 'application/pdf'].join(',')}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            importFiles(files);
          }}
        />
      </div>
      <div className="mt-3">
        <div
          className="h-1.5 overflow-hidden rounded-full bg-panel-3"
          role="meter"
          aria-label="Capacité utilisée"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full rounded-full ${pct >= 90 ? 'bg-danger' : 'bg-accent'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="mt-1.5 text-xs text-fg-2" data-testid="knowledge-capacity">
          {importing ? 'Importation en cours…' : `${pct} % de la capacité du projet utilisée`}
        </p>
      </div>
      {message && <p className="mt-2 text-xs text-warn">{message}</p>}
      {docs.length === 0 ? (
        <p className="mt-4 text-xs text-fg-2">
          Ajoute ou glisse des documents (texte, code, PDF) ou des notes : le modèle s’en servira
          dans chaque conversation du projet.
        </p>
      ) : (
        <ul className="mt-3 grid grid-cols-2 gap-2 max-md:grid-cols-1" data-testid="knowledge-list">
          {docs.map((d) => (
            <li key={d.id} className="group relative">
              <button
                type="button"
                onClick={() => setPreview(d)}
                className="flex h-24 w-full flex-col justify-between rounded-lg border border-line bg-panel-2 p-2.5 text-left hover:border-line-strong"
              >
                <span className="line-clamp-2 text-xs font-medium break-all text-fg">{d.name}</span>
                <span className="text-[11px] text-fg-2">{d.lines} lignes</span>
              </button>
              <button
                type="button"
                aria-label={`Retirer « ${d.name} »`}
                onClick={() => setRemoving(d)}
                className="absolute top-1.5 right-1.5 hidden pointer-coarse:block rounded-md bg-panel-3 p-1 text-fg-2 group-hover:block hover:text-danger focus:block"
              >
                <IconTrash />
              </button>
            </li>
          ))}
        </ul>
      )}
      {textOpen && <TextDocModal projectId={project.id} onClose={() => setTextOpen(false)} />}
      {preview && <DocPreview doc={preview} onClose={() => setPreview(null)} />}
      {removing && (
        <ConfirmDialog
          title="Retirer ce document ?"
          text={`« ${removing.name} » ne sera plus fourni à Claude dans ce projet.`}
          confirmLabel="Retirer"
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            const id = removing.id;
            setRemoving(null);
            void projects.removeDoc(id).catch(() => undefined);
          }}
        />
      )}
    </section>
  );
}

function ProjectPage({ project }: { project: ChatProjectInfo }) {
  const { projects, controller } = useRuntime();
  const sessions = useChat((s) => s.sessions);
  const now = useChat((s) => s.now);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const mediaFileRef = useRef<HTMLInputElement>(null);
  const media = useMediaAttachments(
    (file, name, mediaType) => controller.uploadMedia(file, name, mediaType),
    project.id,
  );
  const chats = useMemo(
    () =>
      Object.values(sessions)
        .filter((s) => s.kind === 'chat' && s.chatProjectId === project.id)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions, project.id],
  );

  const canSend = !sending && !media.uploading && (Boolean(text.trim()) || media.hasReady);

  async function send() {
    if (!canSend) return;
    setSending(true);
    setError(null);
    try {
      await projects.startChat(project.id, text.trim(), media.readyIds);
      setText('');
      media.clear();
      navigate('chat');
    } catch (e) {
      setError(errText(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)_320px] gap-8 px-8 py-6 max-md:grid-cols-1 max-md:gap-6 max-md:px-4 max-md:py-4">
      <div className="min-w-0">
        <button
          type="button"
          onClick={() => void projects.open(null)}
          className="flex items-center gap-1.5 text-sm text-fg-2 hover:text-fg"
          data-testid="projects-back"
        >
          <IconArrowLeft />
          Tous les projets
        </button>
        <div className="mt-4 flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold" data-testid="project-title">
              {project.name}
            </h1>
            {project.description && (
              <p className="mt-1 text-sm whitespace-pre-wrap text-fg-2">{project.description}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              aria-label={project.starred ? 'Retirer des favoris' : 'Mettre en favori'}
              aria-pressed={project.starred}
              onClick={() =>
                void projects
                  .update(project.id, { starred: !project.starred })
                  .catch(() => undefined)
              }
              className={`rounded-md p-1.5 ${project.starred ? 'text-warn' : 'text-fg-2 hover:text-fg'}`}
            >
              {project.starred ? '★' : '☆'}
            </button>
            <button
              type="button"
              aria-label="Modifier les détails"
              onClick={() => setEditing(true)}
              className="rounded-md p-1.5 text-fg-2 hover:text-fg"
            >
              <IconPencil />
            </button>
            <button
              type="button"
              aria-label={project.archivedAt ? 'Désarchiver' : 'Archiver'}
              onClick={() =>
                void projects
                  .update(project.id, { archived: !project.archivedAt })
                  .catch(() => undefined)
              }
              className="rounded-md p-1.5 text-fg-2 hover:text-fg"
            >
              <IconArchive />
            </button>
            <button
              type="button"
              aria-label="Supprimer le projet"
              onClick={() => setConfirmRemove(true)}
              className="rounded-md p-1.5 text-fg-2 hover:text-danger"
            >
              <IconTrash />
            </button>
          </div>
        </div>

        <div
          onDragOver={media.onDragOver}
          onDragLeave={media.onDragLeave}
          onDrop={media.onDrop}
          className={`mt-6 rounded-2xl border bg-panel p-3 focus-within:border-accent ${
            media.dragging ? 'border-accent ring-2 ring-accent/25' : 'border-line-strong'
          }`}
        >
          <MediaTray items={media.items} notice={media.notice} onRemove={media.remove} />
          <textarea
            rows={3}
            value={text}
            placeholder="Comment puis-je t’aider ? (Ctrl+V pour coller une image, ou glisse un PDF)"
            aria-label="Nouveau message dans le projet"
            data-testid="project-composer"
            className="w-full resize-none bg-transparent px-1 text-sm text-fg placeholder:text-fg-2 focus:outline-none"
            onChange={(e) => setText(e.target.value)}
            onPaste={media.onPaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => mediaFileRef.current?.click()}
              aria-label="Joindre une image ou un PDF"
              title="Joindre une image ou un PDF"
              className="flex size-8 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg"
            >
              <IconPaperclip />
            </button>
            <input
              ref={mediaFileRef}
              type="file"
              multiple
              hidden
              accept={MEDIA_ACCEPT}
              onChange={(e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                media.addFiles(files);
              }}
            />
            <Button
              size="sm"
              aria-label="Démarrer la conversation"
              disabled={!canSend}
              onClick={() => void send()}
              data-testid="project-send"
            >
              <IconSend />
            </Button>
          </div>
        </div>
        {error && <p className="mt-2 text-sm text-danger">{error}</p>}

        <h2 className="mt-8 mb-2 text-sm font-semibold">Conversations</h2>
        {chats.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-fg-2">
            Démarre une conversation pour l’enregistrer dans ce projet.
          </p>
        ) : (
          <ul
            className="divide-y divide-line rounded-xl border border-line"
            data-testid="project-chats"
          >
            {chats.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  className="flex w-full flex-col gap-0.5 px-4 py-3 text-left hover:bg-panel-3"
                  onClick={() => {
                    navigate('chat');
                    void controller.select(s.id);
                  }}
                >
                  <span className="truncate text-sm font-medium text-fg">{s.title}</span>
                  <span className="text-xs text-fg-2">
                    Dernier message {formatWhen(s.updatedAt, now)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <aside className="space-y-4">
        <section
          className="rounded-xl border border-line bg-panel p-4"
          aria-label="Instructions du projet"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Instructions du projet</h2>
            <button
              type="button"
              data-testid="instructions-edit"
              onClick={() => setInstructionsOpen(true)}
              className="rounded-md px-2 py-1 text-xs text-fg-2 hover:bg-panel-3 hover:text-fg"
            >
              {project.instructions ? 'Modifier' : 'Définir'}
            </button>
          </div>
          <p
            className="mt-2 line-clamp-4 text-xs whitespace-pre-wrap text-fg-2"
            data-testid="instructions-preview"
          >
            {project.instructions ||
              'Ajoute des instructions pour adapter les réponses de Claude dans ce projet.'}
          </p>
        </section>
        <Knowledge project={project} />
      </aside>

      {editing && (
        <Modal title="Modifier les détails" onClose={() => setEditing(false)}>
          <ProjectForm
            initial={project}
            submitLabel="Enregistrer"
            onCancel={() => setEditing(false)}
            onSubmit={async (name, description) => {
              await projects.update(project.id, { name, description });
              setEditing(false);
            }}
          />
        </Modal>
      )}
      {instructionsOpen && (
        <InstructionsModal project={project} onClose={() => setInstructionsOpen(false)} />
      )}
      {confirmRemove && (
        <ConfirmDialog
          title="Supprimer ce projet ?"
          text={`« ${project.name} », ses documents et ses ${chats.length} conversation(s) seront supprimés définitivement.`}
          confirmLabel="Supprimer"
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => {
            setConfirmRemove(false);
            void projects.remove(project.id).catch(() => undefined);
          }}
        />
      )}
    </div>
  );
}

/** Onglet Projets : liste (recherche, tri, favoris, archives) et page d'un projet. */
export function ProjectsView() {
  const openId = useProjects((s) => s.openId);
  const project = useProjects((s) => (s.openId ? s.projects[s.openId] : undefined));
  return (
    <main className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-bg" aria-label="Projets">
      {openId && project ? <ProjectPage project={project} /> : <ProjectList />}
    </main>
  );
}
