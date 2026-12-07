import { Button } from '@lumio/ui';
import type { MediaRef, MediaType } from '@lumio/protocol';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { IconAudioLines, IconMic, IconPaperclip, IconSend, IconStop } from '../shell/icons';
import { MEDIA_ACCEPT } from './media';
import { MediaTray, useMediaAttachments } from './MediaTray';
import { touchKeyboard, useIsMobile } from '../shell/mobile';

export interface ComposerProps {
  disabled: boolean;
  disabledReason?: string;
  working: boolean;
  onSend: (text: string, mediaIds: string[]) => void;
  onUploadMedia?: (file: File, name: string, mediaType: MediaType) => Promise<MediaRef>;
  onStop: () => void;
  /** Change pour redonner le focus (ex. nouvelle conversation). */
  focusKey?: string | null;
  /** Dictée micro dans le champ texte. */
  dictating?: boolean;
  onToggleDictation?: (appendText: (spoken: string) => void) => void;
  /** Ouvre le mode Chat vocal direct. */
  onOpenVoiceChat?: () => void;
}

const rejectUpload = () => Promise.reject(new Error('Envoi de pièces jointes indisponible'));

/** Saisie : Entrée envoie, Maj+Entrée saute une ligne, Ctrl+V colle des images, trombone/glisser-déposer pour images et PDF. */
export function Composer({
  disabled,
  disabledReason,
  working,
  onSend,
  onUploadMedia,
  onStop,
  focusKey,
  dictating,
  onToggleDictation,
  onOpenVoiceChat,
}: ComposerProps) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const media = useMediaAttachments(onUploadMedia ?? rejectUpload, focusKey);
  const mobile = useIsMobile();

  useEffect(() => {
    // Sur écran tactile, le focus ouvrirait le clavier virtuel à chaque conversation affichée.
    if (!touchKeyboard()) ref.current?.focus();
  }, [focusKey]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const canSend =
    !disabled && !working && !media.uploading && (Boolean(text.trim()) || media.hasReady);

  function submit() {
    if (!canSend) return;
    onSend(text.trim(), media.readyIds);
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
    <div className="bg-bg px-4 pt-2 pb-4 max-md:px-2 max-md:pb-2">
      <div
        onDragOver={media.onDragOver}
        onDragLeave={media.onDragLeave}
        onDrop={media.onDrop}
        className={`mx-auto flex max-w-3xl flex-col gap-1.5 rounded-2xl border bg-panel p-2.5 shadow-[0_8px_24px_-12px_rgb(0_0_0/0.7)] transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20 ${
          media.dragging ? 'border-accent ring-2 ring-accent/30' : 'border-line-strong'
        }`}
      >
        <MediaTray items={media.items} notice={media.notice} onRemove={media.remove} />
        <div className="flex items-end gap-2 max-md:flex-wrap max-md:gap-1">
          {onUploadMedia && (
            <>
              <button
                type="button"
                disabled={disabled}
                onClick={() => fileRef.current?.click()}
                aria-label="Joindre une image ou un PDF"
                title="Joindre une image ou un PDF (ou colle une image avec Ctrl+V)"
                data-testid="chat-attach-media"
                className="flex size-9 shrink-0 items-center justify-center rounded-xl text-fg-2 transition hover:bg-panel-3 hover:text-fg disabled:opacity-50"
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
          <textarea
            ref={ref}
            value={text}
            rows={1}
            onChange={(e) => setText(e.target.value)}
            onPaste={onUploadMedia ? media.onPaste : undefined}
            onKeyDown={onKeyDown}
            disabled={disabled}
            placeholder={
              disabled
                ? (disabledReason ?? 'Indisponible')
                : mobile
                  ? 'Écris ton message…'
                  : 'Écris ton message… (Ctrl+V pour coller une image, ou glisse un PDF)'
            }
            aria-label="Message"
            enterKeyHint={mobile ? 'enter' : 'send'}
            className="max-h-[200px] min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-fg outline-none placeholder:text-fg-2 disabled:opacity-60 max-md:order-first max-md:max-h-[40dvh] max-md:basis-full"
          />
          <span aria-hidden className="hidden flex-1 max-md:block" />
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
              className={`flex size-9 shrink-0 items-center justify-center rounded-xl transition disabled:opacity-50 ${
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
              className="flex size-9 shrink-0 items-center justify-center rounded-xl text-accent transition hover:bg-accent/15 disabled:opacity-50"
            >
              <IconAudioLines />
            </button>
          )}
          {working ? (
            <Button
              variant="ghost"
              onClick={onStop}
              aria-label="Arrêter la réponse"
              className="border-danger/60 text-danger"
            >
              <IconStop />
              Stop
            </Button>
          ) : (
            <Button variant="send" onClick={submit} disabled={!canSend} aria-label="Envoyer">
              <IconSend />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
