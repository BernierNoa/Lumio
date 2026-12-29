import type { ArtifactInfo, ArtifactKind } from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useEffect, useMemo, useState } from 'react';
import { ArtifactBlock } from '../chat/ArtifactBlock';
import { formatWhen } from '../chat/groups';
import { useChat, useRuntime } from '../chat/runtime';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { IconCheck, IconCopy, IconFileText, IconTrash } from '../shell/icons';
import {
  openMobileDetail,
  paneClasses,
  setMobilePane,
  useMobilePane,
  useOpenDetailOn,
} from '../shell/mobile';
import { useArtifacts } from './hooks';

const KIND_LABEL: Record<ArtifactKind, string> = {
  html: 'Page HTML',
  svg: 'Image SVG',
  markdown: 'Document Markdown',
};

const KIND_BADGE: Record<ArtifactKind, string> = {
  html: 'HTML',
  svg: 'SVG',
  markdown: 'MD',
};

function languageOf(kind: ArtifactKind): string {
  return kind === 'html' ? 'html' : kind === 'svg' ? 'svg' : 'markdown';
}

function ArtifactItem({
  artifact,
  active,
  now,
}: {
  artifact: ArtifactInfo;
  active: boolean;
  now: number;
}) {
  const { artifacts } = useRuntime();
  return (
    <li>
      <button
        type="button"
        aria-current={active ? 'true' : undefined}
        data-testid={`artifact-item-${artifact.id}`}
        onClick={() => {
          openMobileDetail('artifacts');
          void artifacts.open(artifact.id);
        }}
        className={`flex w-full items-start gap-2.5 rounded-[10px] px-2.5 py-2 text-left transition-all max-md:min-h-12 ${active ? 'bg-accent/12 text-fg ring-1 ring-inset ring-accent/25' : 'hover:bg-panel-3/65'}`}
      >
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-accent/12 text-accent [&_svg]:size-3.5">
          <IconFileText />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-fg">{artifact.title}</span>
          <span className="block truncate text-xs text-fg-2">
            {KIND_BADGE[artifact.kind]} · v{artifact.version} ·{' '}
            {formatWhen(artifact.updatedAt, now)}
            {artifact.shared ? ' · partagé' : ''}
          </span>
        </span>
      </button>
    </li>
  );
}

function ArtifactDetailView({ id }: { id: string }) {
  const { artifacts } = useRuntime();
  const { artifacts: list, detail, detailLoading, busy, error } = useArtifacts((s) => s);
  const info = list[id];
  const now = useChat((s) => s.now);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const shown = detail && detail.id === id ? detail : null;
  const url = artifacts.shareUrl(shown ?? info);
  const copied = copiedUrl !== null && copiedUrl === url;

  async function copyLink() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      setTimeout(() => setCopiedUrl((v) => (v === url ? null : v)), 1500);
    } catch {
      /* presse-papiers indisponible : le champ reste sélectionnable */
    }
  }

  if (!shown) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        {detailLoading ? (
          <p className="text-sm text-fg-2">Chargement de l’artéfact…</p>
        ) : (
          <>
            <div className="grid size-12 place-items-center rounded-2xl bg-danger/15 text-danger">
              <IconFileText />
            </div>
            <p className="text-sm text-fg-2">{error ?? 'Artéfact introuvable.'}</p>
          </>
        )}
      </div>
    );
  }

  const kind = shown.kind;
  const title = shown.title;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-start gap-3 border-b border-line px-6 py-4 max-md:flex-wrap max-md:px-4">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
          <IconFileText />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold" data-testid="artifact-title">
            {title}
          </h1>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-fg-2">
            <span>{KIND_LABEL[kind]}</span>
            <span>·</span>
            <span>version {shown.version}</span>
            <span>·</span>
            <span>{shown.shared ? 'partagé par lien public' : 'privé'}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {shown.shared ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              data-testid="artifact-unshare"
              onClick={() => void artifacts.unshare(shown.id).catch(() => undefined)}
            >
              Dépublier
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={busy}
              data-testid="artifact-share"
              onClick={() => void artifacts.share(shown.id).catch(() => undefined)}
            >
              Partager
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="text-danger"
            data-testid="artifact-delete"
            onClick={() => setRemoving(true)}
          >
            <IconTrash />
            Supprimer
          </Button>
        </div>
      </header>

      {error && (
        <p
          role="alert"
          className="border-b border-danger/30 bg-danger/10 px-6 py-2 text-xs text-danger"
        >
          {error}
        </p>
      )}

      {shown.shared && url && (
        <div
          className="flex flex-wrap items-center gap-2 border-b border-line bg-panel/60 px-6 py-2.5 max-md:px-4"
          data-testid="artifact-share-row"
        >
          <input
            readOnly
            aria-label="Lien de partage"
            data-testid="artifact-share-url"
            value={url}
            onFocus={(e) => e.currentTarget.select()}
            className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 py-1.5 font-mono text-xs text-fg-2"
          />
          <Button variant="ghost" size="sm" onClick={() => void copyLink()}>
            {copied ? <IconCheck /> : <IconCopy />}
            {copied ? 'Copié' : 'Copier'}
          </Button>
          <span className="w-full text-[11px] text-fg-2">
            Toute personne avec ce lien peut voir la dernière version, sans compte Lumio. «
            Dépublier » le rend immédiatement inaccessible.
          </span>
        </div>
      )}

      <div
        className="min-h-0 flex-1 overflow-y-auto px-6 py-4 max-md:px-3"
        data-testid="artifact-detail"
      >
        <ArtifactBlock
          key={`${shown.id}-${shown.version}`}
          code={shown.content}
          language={languageOf(kind)}
          kind={kind === 'markdown' ? 'markdown' : 'html'}
        />
        <p className="px-1 pt-1 text-xs text-fg-2">
          Mis à jour {formatWhen(shown.updatedAt, now)}. Demande à l’IA de modifier cet artéfact
          dans sa conversation d’origine : la nouvelle version s’affiche ici et le lien de partage
          reste le même.
        </p>
      </div>

      {removing && (
        <ConfirmDialog
          title="Supprimer cet artéfact ?"
          text={`« ${title} » sera supprimé définitivement, ainsi que son lien de partage éventuel.`}
          confirmLabel="Supprimer"
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false);
            void artifacts.remove(shown.id).catch(() => undefined);
            setMobilePane('artifacts', 'list');
          }}
        />
      )}
    </div>
  );
}

export function ArtifactsView() {
  const { artifacts } = useRuntime();
  const all = useArtifacts((s) => s.artifacts);
  const loaded = useArtifacts((s) => s.loaded);
  const selectedId = useArtifacts((s) => s.selectedId);
  const link = useChat((s) => s.link);
  const now = useChat((s) => s.now);
  const list = useMemo(() => Object.values(all).sort((a, b) => b.updatedAt - a.updatedAt), [all]);
  useOpenDetailOn('artifacts', selectedId);
  const cls = paneClasses(useMobilePane('artifacts'));

  useEffect(() => {
    if (link === 'open' && !loaded) void artifacts.refresh();
  }, [link, loaded, artifacts]);

  useEffect(() => {
    if (selectedId) void artifacts.open(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <nav
        className={`studio-sidebar flex w-[276px] shrink-0 flex-col overflow-hidden max-md:border-r max-md:border-line/75 ${cls.list}`}
        aria-label="Liste des artéfacts"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line/70 px-3.5">
          <h2 className="font-display text-sm font-bold tracking-tight text-fg">Artéfacts</h2>
          <span
            className="rounded-full bg-panel-3 px-2 py-0.5 font-mono text-[10px] font-medium text-fg-2 tabular-nums"
            data-testid="artifact-count"
          >
            {list.length}
          </span>
        </div>
        {list.length > 0 ? (
          <ul
            className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2"
            data-testid="artifact-list"
          >
            {list.map((a) => (
              <ArtifactItem key={a.id} artifact={a} active={a.id === selectedId} now={now} />
            ))}
          </ul>
        ) : (
          <p
            className="px-4 py-6 text-xs leading-relaxed text-fg-2"
            data-testid="artifact-list-empty"
          >
            {loaded
              ? 'Aucun artéfact pour l’instant. Demande à l’IA une page, un document ou un diagramme : il crée l’artéfact ici.'
              : 'Chargement…'}
          </p>
        )}
      </nav>
      <main
        className={`studio-pane flex min-w-0 flex-1 flex-col overflow-hidden ${cls.detail}`}
        aria-label="Artéfact"
      >
        {selectedId ? (
          <ArtifactDetailView key={selectedId} id={selectedId} />
        ) : (
          <div className="m-auto max-w-md px-6 text-center">
            <div className="mx-auto mb-4 grid size-12 place-items-center rounded-2xl bg-accent/15 text-accent">
              <IconFileText />
            </div>
            <h1 className="text-lg font-semibold">
              {loaded && list.length === 0 ? 'Crée ton premier artéfact' : 'Choisis un artéfact'}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-fg-2">
              Une page web interactive, un document Markdown ou une image SVG demandé dans une
              conversation devient un artéfact persistant : aperçu, code, téléchargement et partage
              par lien public. L’IA le crée et l’améliore avec l’outil{' '}
              <code className="rounded bg-panel-3 px-1 py-0.5 font-mono text-[11px]">
                lumio_artifacts
              </code>
              .
            </p>
          </div>
        )}
      </main>
    </>
  );
}
