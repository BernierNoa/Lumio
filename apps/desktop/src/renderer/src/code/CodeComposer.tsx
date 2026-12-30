import { Button, Select } from '@lumio/ui';
import type { MediaRef, MediaType, PermissionMode } from '@lumio/protocol';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { MEDIA_ACCEPT } from '../chat/media';
import { MediaTray, useMediaAttachments } from '../chat/MediaTray';
import { IconPaperclip, IconPlus, IconSend, IconStop } from '../shell/icons';
import { MODES, applyMention, extractMentions, mentionAt, nextMode } from './permissions';
import { autoFocusField, touchKeyboard, useIsMobile } from '../shell/mobile';

export interface CodeComposerProps {
  projectId: string | null;
  mode: PermissionMode;
  disabled: boolean;
  disabledReason?: string;
  working: boolean;
  focusKey: string | null;
  /** Brouillon contrôlé (conservé par session lors des changements d'onglet). */
  value?: string;
  onChange?: (text: string) => void;
  /** Évite de voler le focus depuis un autre volet en vue côte à côte. */
  autoFocus?: boolean;
  listFiles: (projectId: string, query: string) => Promise<string[]>;
  onMode: (mode: PermissionMode) => void;
  onSend: (text: string, attachments: string[], mediaIds: string[]) => void;
  /** Pendant un tour : met le message en attente. Renvoie false s'il a été refusé (le brouillon est gardé). */
  onQueue?: (text: string, attachments: string[], mediaIds: string[]) => Promise<boolean>;
  /** File des messages en attente, affichée au-dessus de la saisie. */
  queue?: ReactNode;
  onUploadMedia?: (file: File, name: string, mediaType: MediaType) => Promise<MediaRef>;
  onStop: () => void;
  /** Contrôles compacts de modèle / effort / outils intégrés dans la barre basse du composer. */
  toolbar?: ReactNode;
}

/** Couleur du repère de mode : le niveau d'autonomie se lit d'un coup d'œil. */
const MODE_DOT: Record<PermissionMode, string> = {
  default: 'bg-fg-2',
  acceptEdits: 'bg-ok',
  auto: 'bg-warn',
  plan: 'bg-accent',
};

const rejectUpload = () => Promise.reject(new Error('Envoi de pièces jointes indisponible'));

/**
 * Saisie du code : Entrée envoie, Maj+Entrée saute une ligne, Maj+Tab change de mode, Échap interrompt,
 * `@` ouvre l'auto-complétion des fichiers du projet (listés par le core). Le mode est toujours affiché.
 */
export function CodeComposer(p: CodeComposerProps) {
  const [localText, setLocalText] = useState('');
  const text = p.value ?? localText;
  const setText = (next: string) => {
    if (p.onChange) p.onChange(next);
    else setLocalText(next);
  };
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const known = useRef(new Set<string>());
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastFocusKey = useRef<string | null | undefined>(undefined);
  const media = useMediaAttachments(p.onUploadMedia ?? rejectUpload, p.focusKey);
  const mobile = useIsMobile();

  useEffect(() => {
    if (lastFocusKey.current === p.focusKey) return;
    lastFocusKey.current = p.focusKey;
    if (p.autoFocus !== false) autoFocusField(ref.current);
  }, [p.focusKey, p.autoFocus]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  // Auto-complétion : requête au core (légèrement différée) tant qu'une mention `@…` est en cours.
  useEffect(() => {
    const projectId = p.projectId;
    if (!mention || !projectId) return;
    let cancelled = false;
    const t = setTimeout(() => {
      void p.listFiles(projectId, mention.query).then((files) => {
        if (cancelled) return;
        for (const f of files) known.current.add(f);
        setSuggestions(files);
        setActive(0);
      });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `p.listFiles` est stable (méthode du contrôleur)
  }, [mention, p.projectId]);

  const popupOpen = Boolean(mention) && suggestions.length > 0;

  function track(el: HTMLTextAreaElement) {
    const m = mentionAt(el.value, el.selectionStart);
    setMention(m);
    if (!m) setSuggestions([]);
  }

  function pick(file: string) {
    const el = ref.current;
    if (!el) return;
    const next = applyMention(text, el.selectionStart, file);
    setText(next.text);
    setMention(null);
    setSuggestions([]);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
  }

  const [queueing, setQueueing] = useState(false);
  const canSend =
    !p.disabled &&
    (!p.working || Boolean(p.onQueue)) &&
    !queueing &&
    !media.uploading &&
    (Boolean(text.trim()) || media.hasReady);

  function submit() {
    if (!canSend) return;
    const t = text.trim();
    const mentions = extractMentions(t, known.current);
    if (p.working) {
      setQueueing(true);
      void p.onQueue?.(t, mentions, media.readyIds).then((queued) => {
        setQueueing(false);
        if (!queued) return;
        if (ref.current?.value.trim() === t) setText('');
        media.clear();
      });
      setMention(null);
      setSuggestions([]);
      return;
    }
    p.onSend(t, mentions, media.readyIds);
    setText('');
    setMention(null);
    setSuggestions([]);
    media.clear();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (popupOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setActive(
          (a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length,
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(suggestions[active] ?? suggestions[0]!);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation(); // ferme la liste sans interrompre le tour
        setMention(null);
        setSuggestions([]);
        return;
      }
    }
    if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      p.onMode(nextMode(p.mode));
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !touchKeyboard()) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div className="bg-gradient-to-t from-bg via-bg/95 to-transparent px-4 pt-3 pb-4 max-md:px-2 max-md:pt-2 max-md:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      {p.queue}
      <div className="relative mx-auto max-w-3xl">
        {popupOpen && (
          <ul
            role="listbox"
            aria-label="Fichiers du projet"
            data-testid="mention-list"
            className="absolute bottom-full z-20 mb-2 max-h-56 w-full overflow-auto rounded-xl border border-line-strong bg-panel p-1 shadow-[var(--shadow-pop)]"
          >
            {suggestions.map((f, i) => (
              <li key={f} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(f);
                  }}
                  className={`block w-full truncate rounded-lg px-3 py-1.5 text-left font-mono text-xs ${
                    i === active ? 'bg-accent/14 text-accent' : 'text-fg-2 hover:bg-panel-3'
                  }`}
                >
                  {f}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div
          onDragOver={media.onDragOver}
          onDragLeave={media.onDragLeave}
          onDrop={media.onDrop}
          className={`flex flex-col gap-1.5 rounded-2xl border bg-panel px-3.5 pt-3 pb-2.5 shadow-[var(--shadow-card)] transition focus-within:border-accent/55 focus-within:ring-1 focus-within:ring-accent/20 ${
            media.dragging
              ? 'border-accent ring-2 ring-accent/30'
              : p.working
                ? 'border-accent/55'
                : 'border-line-strong/85'
          }`}
        >
          {p.working && (
            <div
              className="flex items-center gap-2 px-1 text-[11px] text-fg-2"
              data-testid="composer-working"
            >
              <span aria-hidden className="thinking-dot size-1.5 rounded-full bg-accent" />
              <span>Lumio travaille…</span>
              <span className="text-fg-muted">Échap pour interrompre</span>
            </div>
          )}
          <MediaTray items={media.items} notice={media.notice} onRemove={media.remove} />
          <textarea
            ref={ref}
            value={text}
            rows={1}
            onChange={(e) => {
              setText(e.target.value);
              track(e.target);
            }}
            onPaste={p.onUploadMedia ? media.onPaste : undefined}
            onKeyUp={(e) => {
              if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key))
                track(e.currentTarget);
            }}
            onClick={(e) => track(e.currentTarget)}
            onKeyDown={onKeyDown}
            disabled={p.disabled}
            placeholder={
              p.disabled
                ? (p.disabledReason ?? 'Indisponible')
                : mobile
                  ? 'Décris la tâche… (@ fichier)'
                  : p.working
                    ? 'Écris la suite : elle partira à la fin du tour…'
                    : 'Décris la tâche… (@ fichier · Maj+Tab mode · Échap interrompre)'
            }
            enterKeyHint={mobile ? 'enter' : 'send'}
            aria-label="Message"
            aria-autocomplete="list"
            aria-expanded={popupOpen}
            className="max-h-[200px] min-h-9 flex-1 resize-none bg-transparent px-1 py-1 text-sm leading-relaxed text-fg outline-none placeholder:text-fg-2/75 disabled:opacity-60 max-md:max-h-[40dvh]"
          />
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 max-md:gap-1.5 max-md:flex-wrap max-md:[&>*]:shrink-0">
              {p.onUploadMedia && (
                <>
                  <button
                    type="button"
                    disabled={p.disabled}
                    onClick={() => fileRef.current?.click()}
                    aria-label="Joindre une image ou un PDF"
                    title="Joindre une image ou un PDF (ou colle une image avec Ctrl+V)"
                    data-testid="code-attach-media"
                    className="flex size-7 shrink-0 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg disabled:opacity-50 max-md:size-11"
                  >
                    <IconPaperclip />
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    multiple
                    hidden
                    accept={MEDIA_ACCEPT}
                    data-testid="code-media-input"
                    onChange={(e) => {
                      const files = [...(e.target.files ?? [])];
                      e.target.value = '';
                      media.addFiles(files);
                    }}
                  />
                </>
              )}
              <Select
                variant="ghost"
                value={p.mode}
                ariaLabel="Mode de permission"
                testId="mode-select"
                leading={<span aria-hidden className={`size-2 rounded-full ${MODE_DOT[p.mode]}`} />}
                placement="top"
                title="Maj+Tab change de mode · Échap interrompt · @ joint un fichier"
                options={MODES.map((m) => ({ value: m.id, label: m.label }))}
                onChange={(v) => p.onMode(v as PermissionMode)}
              />
              {p.toolbar}
            </div>

            {p.working ? (
              <div className="flex shrink-0 items-center gap-1">
                {p.onQueue && (Boolean(text.trim()) || media.items.length > 0) && (
                  <Button
                    variant="send"
                    size="sm"
                    onClick={submit}
                    disabled={!canSend}
                    aria-label="Mettre en attente"
                    title="Mettre en attente : envoi à la fin du tour"
                    className="size-8 shrink-0 rounded-lg p-0 max-md:size-11"
                  >
                    <IconPlus />
                  </Button>
                )}
                <Button
                  variant="danger"
                  size="sm"
                  onClick={p.onStop}
                  aria-label="Arrêter la réponse"
                  className="h-8 shrink-0 rounded-lg px-2.5 max-md:min-h-10"
                >
                  <IconStop />
                  Stop
                </Button>
              </div>
            ) : (
              <Button
                variant="send"
                size="sm"
                onClick={submit}
                disabled={!canSend}
                aria-label="Envoyer"
                className="size-8 shrink-0 rounded-lg p-0 max-md:size-11"
              >
                <IconSend />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
