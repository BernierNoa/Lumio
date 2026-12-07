import {
  MEDIA_MAX_PER_MESSAGE,
  isImageMediaType,
  type MediaRef,
  type MediaType,
} from '@lumio/protocol';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from 'react';
import { IconClose, IconFileText } from '../shell/icons';
import { formatTokens } from './context';
import {
  estimateMediaTokens,
  extractMediaFiles,
  formatBytes,
  normalizeMediaName,
  optimizeImageFile,
  validateMediaFile,
} from './media';
import { useRuntime } from './runtime';

export interface PendingMedia {
  localId: string;
  name: string;
  mediaType: MediaType;
  size: number;
  originalSize?: number;
  width?: number;
  height?: number;
  previewUrl?: string;
  status: 'uploading' | 'ready' | 'error';
  ref?: MediaRef;
  error?: string;
}

/**
 * Gère les pièces jointes (images collées/importées et PDF) dans un composer :
 * validation, aperçu local, dépôt vers `@lumio/core` (`media.upload`), collage `Ctrl+V` et glisser-déposer.
 */
export function useMediaAttachments(
  upload: (file: File, name: string, mediaType: MediaType) => Promise<MediaRef>,
  resetKey?: string | null,
) {
  const [items, setItems] = useState<PendingMedia[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [lastResetKey, setLastResetKey] = useState(resetKey);
  const counter = useRef(0);
  const previewUrls = useRef(new Set<string>());

  const revokeAll = useCallback(() => {
    for (const url of previewUrls.current) URL.revokeObjectURL(url);
    previewUrls.current.clear();
  }, []);

  if (lastResetKey !== resetKey) {
    setLastResetKey(resetKey);
    setItems([]);
    setNotice(null);
  }

  useEffect(() => {
    return () => revokeAll();
  }, [resetKey, revokeAll]);

  const clear = useCallback(() => {
    revokeAll();
    setItems([]);
    setNotice(null);
  }, [revokeAll]);

  const addFiles = useCallback(
    (files: readonly File[]) => {
      if (files.length === 0) return;
      setNotice(null);
      const remaining = MEDIA_MAX_PER_MESSAGE - items.length;
      if (remaining <= 0) {
        setNotice(`Maximum ${MEDIA_MAX_PER_MESSAGE} pièces jointes par message.`);
        return;
      }
      const accepted = files.slice(0, remaining);
      if (files.length > remaining) {
        setNotice(`Limite de ${MEDIA_MAX_PER_MESSAGE} pièces jointes atteinte.`);
      }
      for (const file of accepted) {
        const v = validateMediaFile(file);
        if (!v.ok) {
          setNotice(v.reason);
          continue;
        }
        const localId = `m-${++counter.current}`;
        const name = normalizeMediaName(file.name, v.mediaType);
        const previewUrl = isImageMediaType(v.mediaType) ? URL.createObjectURL(file) : undefined;
        if (previewUrl) previewUrls.current.add(previewUrl);
        const entry: PendingMedia = {
          localId,
          name,
          mediaType: v.mediaType,
          size: file.size,
          ...(previewUrl ? { previewUrl } : {}),
          status: 'uploading',
        };
        setItems((prev) => [...prev, entry]);
        void optimizeImageFile(file, v.mediaType)
          .then((opt) => {
            const finalName =
              opt.mediaType === v.mediaType
                ? name
                : normalizeMediaName(opt.file.name, opt.mediaType);
            setItems((prev) =>
              prev.map((it) =>
                it.localId === localId
                  ? {
                      ...it,
                      name: finalName,
                      mediaType: opt.mediaType,
                      size: opt.file.size,
                      originalSize: opt.originalSize,
                      ...(opt.width !== undefined ? { width: opt.width } : {}),
                      ...(opt.height !== undefined ? { height: opt.height } : {}),
                    }
                  : it,
              ),
            );
            return upload(opt.file, finalName, opt.mediaType);
          })
          .then((ref) => {
            setItems((prev) =>
              prev.map((it) =>
                it.localId === localId
                  ? { ...it, status: 'ready', ref, name: ref.name, size: ref.size }
                  : it,
              ),
            );
          })
          .catch((e: unknown) => {
            const msg = e instanceof Error ? e.message : String(e);
            setItems((prev) =>
              prev.map((it) =>
                it.localId === localId ? { ...it, status: 'error', error: msg } : it,
              ),
            );
          });
      }
    },
    [upload, items.length],
  );

  const remove = useCallback((localId: string) => {
    setItems((prev) => {
      const target = prev.find((it) => it.localId === localId);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
        previewUrls.current.delete(target.previewUrl);
      }
      return prev.filter((it) => it.localId !== localId);
    });
  }, []);

  const onPaste = useCallback(
    (e: ClipboardEvent) => {
      const files = extractMediaFiles(e.clipboardData);
      if (files.length === 0) return;
      e.preventDefault();
      addFiles(files);
    },
    [addFiles],
  );

  const onDragOver = useCallback((e: DragEvent) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    }
  }, []);

  const onDragLeave = useCallback((e: DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragging(false);
  }, []);

  const onDrop = useCallback(
    (e: DragEvent) => {
      setDragging(false);
      const files = extractMediaFiles(e.dataTransfer);
      if (files.length === 0) return;
      e.preventDefault();
      addFiles(files);
    },
    [addFiles],
  );

  const readyIds = items
    .filter(
      (it): it is PendingMedia & { ref: MediaRef } => it.status === 'ready' && Boolean(it.ref),
    )
    .map((it) => it.ref.id);
  const uploading = items.some((it) => it.status === 'uploading');

  return {
    items,
    notice,
    dragging,
    readyIds,
    uploading,
    hasReady: readyIds.length > 0,
    addFiles,
    remove,
    clear,
    onPaste,
    onDragOver,
    onDragLeave,
    onDrop,
  };
}

/** Bandeau d'aperçu des images et PDF en attente d'envoi dans un composer. */
export function MediaTray({
  items,
  notice,
  onRemove,
}: {
  items: readonly PendingMedia[];
  notice: string | null;
  onRemove: (localId: string) => void;
}) {
  if (items.length === 0 && !notice) return null;
  const readyTokens = items.reduce((sum, it) => {
    if (it.status !== 'ready') return sum;
    return (
      sum +
      estimateMediaTokens({
        kind: isImageMediaType(it.mediaType) ? 'image' : 'pdf',
        size: it.size,
        pages: it.ref?.pages,
        estimatedTokens: it.ref?.estimatedTokens,
        width: it.width,
        height: it.height,
      })
    );
  }, 0);
  const readyCount = items.filter((it) => it.status === 'ready').length;
  return (
    <div className="flex flex-col gap-1.5 px-1 pt-1" data-testid="media-tray">
      {items.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {items.map((it) => {
            const isImg = isImageMediaType(it.mediaType);
            const est =
              it.status === 'ready'
                ? estimateMediaTokens({
                    kind: isImg ? 'image' : 'pdf',
                    size: it.size,
                    pages: it.ref?.pages,
                    estimatedTokens: it.ref?.estimatedTokens,
                    width: it.width,
                    height: it.height,
                  })
                : null;
            const savedPct =
              it.originalSize && it.originalSize > it.size
                ? Math.round((1 - it.size / it.originalSize) * 100)
                : 0;
            return (
              <div
                key={it.localId}
                data-testid="media-chip"
                data-status={it.status}
                className={`group relative flex items-center gap-2 rounded-xl border px-2 py-1.5 text-xs ${
                  it.status === 'error'
                    ? 'border-danger/60 bg-danger/10 text-danger'
                    : 'border-line-strong bg-panel-2 text-fg'
                }`}
                title={
                  it.error ??
                  `${it.name} (${formatBytes(it.size)}${savedPct >= 10 ? `, −${savedPct} % optimisé` : ''}${est ? `, ~${formatTokens(est)} tok.` : ''})`
                }
              >
                {isImg && it.previewUrl ? (
                  <img
                    src={it.previewUrl}
                    alt={it.name}
                    className={`size-11 rounded-lg object-cover ${
                      it.status === 'uploading' ? 'opacity-50' : ''
                    }`}
                  />
                ) : (
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
                    <IconFileText />
                  </span>
                )}
                <div className="flex max-w-[180px] flex-col">
                  <span className="truncate font-medium">{it.name}</span>
                  <span className="text-[11px] text-fg-2">
                    {it.status === 'uploading'
                      ? 'Envoi…'
                      : it.status === 'error'
                        ? (it.error ?? 'Échec')
                        : `${
                            it.ref?.pages
                              ? `${it.ref.pages} page${it.ref.pages > 1 ? 's' : ''} · `
                              : ''
                          }${formatBytes(it.size)}${est ? ` · ~${formatTokens(est)} tok.` : ''}`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(it.localId)}
                  aria-label={`Retirer ${it.name}`}
                  className="ml-0.5 rounded-full p-1 text-fg-2 hover:bg-panel-3 hover:text-fg"
                >
                  <IconClose />
                </button>
              </div>
            );
          })}
        </div>
      )}
      {readyCount > 0 && readyTokens > 0 && (
        <p
          data-testid="media-tokens-estimate"
          className={`text-[11px] tabular-nums ${readyTokens >= 15_000 ? 'text-warn' : 'text-fg-2'}`}
        >
          ≈ {formatTokens(readyTokens)} tokens estimés pour{' '}
          {readyCount > 1 ? `${readyCount} pièces jointes` : 'cette pièce jointe'}
          {readyTokens >= 15_000 ? ' (volumineux)' : ''}
        </p>
      )}
      {notice && (
        <p className="text-xs text-warn" role="status" data-testid="media-notice">
          {notice}
        </p>
      )}
    </div>
  );
}

/** Affiche les images et PDF joints dans une bulle de message utilisateur (avec aperçu agrandi au clic). */
export function MessageMedia({ media }: { media: readonly MediaRef[] }) {
  const { client } = useRuntime();
  const [zoom, setZoom] = useState<MediaRef | null>(null);

  useEffect(() => {
    if (!zoom) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoom(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]);

  if (media.length === 0) return null;

  return (
    <>
      <div className="mb-2 flex flex-wrap gap-2" data-testid="msg-media">
        {media.map((m) => {
          const src = client.httpBase ? `${client.httpBase}${m.url}` : m.url;
          if (m.kind === 'image') {
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setZoom(m)}
                aria-label={`Agrandir ${m.name}`}
                className="overflow-hidden rounded-xl border border-line-strong/80 bg-panel-2 transition hover:border-accent"
              >
                <img
                  src={src}
                  alt={m.name}
                  loading="lazy"
                  className="max-h-44 max-w-[240px] object-contain"
                />
              </button>
            );
          }
          return (
            <div
              key={m.id}
              data-testid="msg-media-pdf"
              className="flex items-center gap-2 rounded-xl border border-line-strong/80 bg-panel-2/80 px-2.5 py-1.5 text-left text-xs text-fg"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent">
                <IconFileText />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="max-w-[200px] truncate font-medium">{m.name}</span>
                <span className="text-[11px] text-fg-2">
                  PDF
                  {m.pages ? ` · ${m.pages} page${m.pages > 1 ? 's' : ''}` : ''} ·{' '}
                  {formatBytes(m.size)}
                </span>
              </span>
            </div>
          );
        })}
      </div>
      {zoom && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={zoom.name}
          onClick={() => setZoom(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-bg/85 p-6 backdrop-blur-sm"
        >
          <div className="relative max-h-[90vh] max-w-[90vw]" onClick={(e) => e.stopPropagation()}>
            <img
              src={client.httpBase ? `${client.httpBase}${zoom.url}` : zoom.url}
              alt={zoom.name}
              className="max-h-[85vh] max-w-[85vw] rounded-xl border border-line-strong object-contain shadow-2xl"
            />
            <button
              type="button"
              onClick={() => setZoom(null)}
              aria-label="Fermer l’aperçu"
              className="absolute -top-3 -right-3 rounded-full border border-line-strong bg-panel p-1.5 text-fg shadow-lg hover:bg-panel-3"
            >
              <IconClose />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
