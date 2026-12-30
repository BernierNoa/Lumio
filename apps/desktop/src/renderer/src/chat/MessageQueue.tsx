import { Button } from '@lumio/ui';
import type { QueuedMessage } from '@lumio/protocol';
import { useEffect, useRef, useState } from 'react';
import { IconClose, IconPaperclip, IconPencil, IconPlay } from '../shell/icons';

export interface MessageQueueProps {
  items: readonly QueuedMessage[];
  /** Un tour est en cours : la file partira à sa fin. Sinon elle est en pause. */
  working: boolean;
  disabled?: boolean;
  onRun: () => void;
  onRemove: (messageId: string) => void;
  /** Renvoie false si la modification a été refusée (message déjà parti). */
  onUpdate: (messageId: string, text: string) => Promise<boolean>;
  /** Retient le message pendant qu'on le modifie. */
  onHold: (messageId: string, held: boolean) => void;
}

const ACTION =
  'flex size-6 shrink-0 items-center justify-center rounded-md text-fg-2 transition hover:bg-panel-3 hover:text-fg disabled:opacity-40 max-md:size-11 [&_svg]:size-3.5';

function Editor({
  item,
  onHold,
  onUpdate,
  onClose,
}: {
  item: QueuedMessage;
  onHold: MessageQueueProps['onHold'];
  onUpdate: MessageQueueProps['onUpdate'];
  onClose: () => void;
}) {
  const [text, setText] = useState(item.text);
  const ref = useRef<HTMLTextAreaElement>(null);
  const hold = useRef(onHold);
  useEffect(() => {
    hold.current = onHold;
  });
  useEffect(() => {
    const el = ref.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    hold.current(item.id, true);
    return () => hold.current(item.id, false);
  }, [item.id]);

  const canSave = Boolean(text.trim()) || item.media.length > 0;
  const save = async () => {
    if (canSave && (await onUpdate(item.id, text.trim()))) onClose();
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <textarea
        ref={ref}
        value={text}
        rows={Math.min(6, Math.max(2, text.split('\n').length))}
        aria-label="Modifier le message en attente"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation(); // ferme l'édition sans interrompre le tour
            onClose();
          } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void save();
          }
        }}
        className="w-full resize-none rounded-lg border border-line-strong bg-bg px-2 py-1.5 text-[13px] leading-relaxed text-fg outline-none focus:border-accent/60 max-md:text-base"
      />
      <div className="flex justify-end gap-1.5">
        <Button variant="ghost" size="sm" onClick={onClose}>
          Annuler
        </Button>
        <Button size="sm" disabled={!canSave} onClick={() => void save()}>
          Enregistrer
        </Button>
      </div>
    </div>
  );
}

/** Messages en attente, affichés au-dessus de la saisie, dans l'ordre d'envoi. */
export function MessageQueue({
  items,
  working,
  disabled = false,
  onRun,
  onRemove,
  onUpdate,
  onHold,
}: MessageQueueProps) {
  const [editing, setEditing] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <section
      aria-label="Messages en attente"
      data-testid="message-queue"
      className="mx-auto mb-2 w-full max-w-3xl rounded-xl border border-line/80 bg-panel-2/90 px-2.5 py-2"
    >
      <div className="flex min-h-6 items-center gap-2 px-1 text-[11px] text-fg-2">
        <span className="font-medium text-fg">En attente · {items.length}</span>
        <span className="min-w-0 flex-1 truncate" data-testid="queue-state">
          {working ? 'envoi à la fin du tour' : 'en pause'}
        </span>
        {!working && (
          <button
            type="button"
            disabled={disabled}
            onClick={onRun}
            data-testid="queue-run"
            className="inline-flex h-6 items-center gap-1 rounded-md px-2 font-medium text-accent transition hover:bg-accent/15 disabled:opacity-40 max-md:h-11 [&_svg]:size-3"
          >
            <IconPlay />
            Reprendre
          </button>
        )}
      </div>
      <ol className="flex max-h-48 flex-col gap-0.5 overflow-y-auto max-md:max-h-[30dvh]">
        {items.map((m, i) => (
          <li
            key={m.id}
            data-testid="queued-message"
            className="flex items-start gap-1.5 rounded-lg px-1 py-1"
          >
            <span className="w-4 shrink-0 pt-0.5 text-right font-mono text-[11px] text-fg-muted">
              {i + 1}
            </span>
            {editing === m.id ? (
              <Editor
                item={m}
                onHold={onHold}
                onUpdate={onUpdate}
                onClose={() => setEditing(null)}
              />
            ) : (
              <>
                <div className="min-w-0 flex-1">
                  {m.text && (
                    <p className="line-clamp-2 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-fg">
                      {m.text}
                    </p>
                  )}
                  {m.media.length > 0 && (
                    <p className="flex items-center gap-1 text-[11px] text-fg-2 [&_svg]:size-3 [&_svg]:shrink-0">
                      <IconPaperclip />
                      <span className="truncate">{m.media.map((x) => x.name).join(', ')}</span>
                    </p>
                  )}
                  {m.error && (
                    <p role="alert" className="text-[11px] text-danger">
                      Non envoyé : {m.error}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setEditing(m.id)}
                  aria-label={`Modifier le message ${i + 1}`}
                  title="Modifier"
                  className={ACTION}
                >
                  <IconPencil />
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onRemove(m.id)}
                  aria-label={`Retirer le message ${i + 1}`}
                  title="Retirer de la file"
                  className={ACTION}
                >
                  <IconClose />
                </button>
              </>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
