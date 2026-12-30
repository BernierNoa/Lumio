import { Button } from '@lumio/ui';
import type { MediaRef, MediaType } from '@lumio/protocol';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { IconAudioLines, IconMic, IconPaperclip, IconPlus, IconSend, IconStop } from '../shell/icons';
import { MEDIA_ACCEPT } from './media';
import { MediaTray, useMediaAttachments } from './MediaTray';
import { autoFocusField, touchKeyboard, useIsMobile } from '../shell/mobile';

export interface ComposerProps {
  disabled: boolean;
  disabledReason?: string;
  working: boolean;
  onSend: (text: string, mediaIds: string[]) => void;
  /** Pendant un tour : met le message en attente. Renvoie false s'il a été refusé (le brouillon est gardé). */
  onQueue?: (text: string, mediaIds: string[]) => Promise<boolean>;
  /** File des messages en attente, affichée au-dessus de la saisie. */
  queue?: ReactNode;
  onUploadMedia?: (file: File, name: string, mediaType: MediaType) => Promise<MediaRef>;
  onStop: () => void;
  /** Change pour redonner le focus (ex. nouvelle conversation). */
  focusKey?: string | null;
  /** Dictée micro dans le champ texte. */
  dictating?: boolean;
  onToggleDictation?: (appendText: (spoken: string) => void) => void;
  /** Ouvre le mode Chat vocal direct. */
  onOpenVoiceChat?: () => void;
  /** Contrôles compacts de modèle / effort / outils intégrés dans la barre basse du composer. */
  toolbar?: ReactNode;
  /** Mode Hero centré sur l'écran d'accueil (sans bandeau de bas de page). */
  hero?: boolean;
}

const rejectUpload = () => Promise.reject(new Error('Envoi de pièces jointes indisponible'));

/** Saisie : Entrée envoie, Maj+Entrée saute une ligne, Ctrl+V colle des images, trombone/glisser-déposer pour images et PDF. */
export function Composer({
  disabled,
  disabledReason,
  working,
  onSend,
  onQueue,
  queue,
  onUploadMedia,
  onStop,
  focusKey,
  dictating,
  onToggleDictation,
  onOpenVoiceChat,
  toolbar,
  hero = false,
}: ComposerProps) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const media = useMediaAttachments(onUploadMedia ?? rejectUpload, focusKey);
  const mobile = useIsMobile();

  useEffect(() => {
    // Sur écran tactile, le focus ouvrirait le clavier virtuel à chaque conversation affichée.
    autoFocusField(ref.current);
  }, [focusKey]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const [queueing, setQueueing] = useState(false);
  const canSend =
    !disabled &&
    (!working || Boolean(onQueue)) &&
    !queueing &&
    !media.uploading &&
    (Boolean(text.trim()) || media.hasReady);

  function submit() {
    if (!canSend) return;
    const t = text.trim();
    if (working) {
      setQueueing(true);
      void onQueue?.(t, media.readyIds).then((queued) => {
        setQueueing(false);
        if (!queued) return;
        setText((current) => (current.trim() === t ? '' : current));
        media.clear();
      });
      return;
    }
    onSend(t, media.readyIds);
    setText('');
    media.clear();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !touchKeyboard()) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div
      className={
        hero
          ? 'w-full'
          : 'bg-gradient-to-t from-bg via-bg/95 to-transparent px-4 pt-3 pb-4 max-md:px-2 max-md:pt-2 max-md:pb-2'
      }
    >
      {queue}
      <div
        onDragOver={media.onDragOver}
        onDragLeave={media.onDragLeave}
        onDrop={media.onDrop}
        className={`mx-auto flex flex-col gap-2 rounded-2xl border bg-panel px-4 pt-3.5 pb-2.5 transition focus-within:border-accent/60 focus-within:ring-1 focus-within:ring-accent/20 ${
          hero ? 'w-full max-w-[720px] shadow-[var(--shadow-pop)]' : 'max-w-3xl shadow-[var(--shadow-card)]'
        } ${media.dragging ? 'border-accent ring-2 ring-accent/30' : 'border-line-strong/85'}`}
      >
        <MediaTray items={media.items} notice={media.notice} onRemove={media.remove} />
        <textarea
          ref={ref}
          value={text}
          rows={hero ? 2 : 1}
          onChange={(e) => setText(e.target.value)}
          onPaste={onUploadMedia ? media.onPaste : undefined}
          onKeyDown={onKeyDown}
          disabled={disabled}
          placeholder={
            disabled
              ? (disabledReason ?? 'Indisponible')
              : mobile
                ? 'Écris ton message…'
                : working && onQueue
                  ? 'Écris la suite : elle partira à la fin de la réponse…'
                : hero
                  ? 'Pose une question, colle un extrait ou lance une tâche…'
                  : 'Écris ton message… (Entrée pour envoyer, Maj+Entrée pour nouvelle ligne)'
          }
          aria-label="Message"
          enterKeyHint={touchKeyboard() ? 'enter' : 'send'}
          className={`max-h-[200px] w-full resize-none bg-transparent px-0.5 py-1 text-[14.5px] leading-relaxed text-fg outline-none placeholder:text-fg-muted disabled:opacity-60 max-md:max-h-[40dvh] max-md:text-base ${hero ? 'min-h-14' : 'min-h-9'}`}
        />
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 max-md:flex-wrap max-md:gap-1.5 max-md:overflow-x-auto max-md:[scrollbar-width:none] max-md:[&>*]:shrink-0">
            {onUploadMedia && (
              <>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => fileRef.current?.click()}
                  aria-label="Joindre une image ou un PDF"
                  title="Joindre une image ou un PDF (ou colle une image avec Ctrl+V)"
                  data-testid="chat-attach-media"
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
                  data-testid="chat-media-input"
                  onChange={(e) => {
                    const files = [...(e.target.files ?? [])];
                    e.target.value = '';
                    media.addFiles(files);
                  }}
                />
              </>
            )}
            {toolbar}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {onToggleDictation && (
              <button
                type="button"
                disabled={disabled || working}
                onClick={() =>
                  onToggleDictation((spoken) =>
                    setText((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken)),
                  )
                }
                aria-label={dictating ? 'Arrêter la dictée' : 'Dicter un message'}
                title={
                  dictating ? 'Arrêter la dictée et transcrire' : 'Dicter au micro (Whisper local)'
                }
                data-testid="chat-dictate"
                className={`flex size-8 shrink-0 items-center justify-center rounded-lg transition disabled:opacity-50 max-md:size-11 ${
                  dictating
                    ? 'animate-pulse bg-danger/20 text-danger ring-1 ring-danger/50'
                    : 'text-fg-2 hover:bg-panel-3 hover:text-fg'
                }`}
              >
                <IconMic />
              </button>
            )}
            {onOpenVoiceChat && (
              <button
                type="button"
                disabled={disabled}
                onClick={onOpenVoiceChat}
                aria-label="Ouvrir le Chat vocal"
                title="Parler directement en Chat vocal (100 % local)"
                data-testid="chat-voice-open"
                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-accent transition hover:bg-accent/15 disabled:opacity-50 max-md:size-11"
              >
                <IconAudioLines />
              </button>
            )}
            {working ? (
              <div className="flex shrink-0 items-center gap-1">
                {onQueue && (Boolean(text.trim()) || media.items.length > 0) && (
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
                  onClick={onStop}
                  aria-label="Arrêter la réponse"
                  className="h-8 rounded-lg px-2.5 max-md:min-h-11 max-md:min-w-11"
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
                className="size-8 rounded-lg p-0 max-md:size-11"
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
