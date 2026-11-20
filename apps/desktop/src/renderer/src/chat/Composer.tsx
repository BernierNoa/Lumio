import { Button } from '@lumio/ui';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { IconSend, IconStop } from '../shell/icons';

export interface ComposerProps {
  disabled: boolean;
  disabledReason?: string;
  working: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  /** Change pour redonner le focus (ex. nouvelle conversation). */
  focusKey?: string | null;
}

/** Saisie : Entrée envoie, Maj+Entrée saute une ligne. Bouton d'envoi en dégradé ; Stop pendant un tour. */
export function Composer({
  disabled,
  disabledReason,
  working,
  onSend,
  onStop,
  focusKey,
}: ComposerProps) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, [focusKey]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  function submit() {
    const t = text.trim();
    if (!t || disabled || working) return;
    onSend(t);
    setText('');
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div className="border-t border-line bg-panel-2 p-4">
      <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-xl border border-line bg-panel p-2 focus-within:border-accent">
        <textarea
          ref={ref}
          value={text}
          rows={1}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={disabled}
          placeholder={disabled ? (disabledReason ?? 'Indisponible') : 'Écris ton message…'}
          aria-label="Message"
          className="max-h-[200px] min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-fg outline-none placeholder:text-fg-2 disabled:opacity-60"
        />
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
          <Button
            variant="send"
            onClick={submit}
            disabled={disabled || !text.trim()}
            aria-label="Envoyer"
          >
            <IconSend />
          </Button>
        )}
      </div>
      <p className="mt-2 text-center text-xs text-fg-2">
        Entrée pour envoyer · Maj+Entrée pour une nouvelle ligne
      </p>
    </div>
  );
}
