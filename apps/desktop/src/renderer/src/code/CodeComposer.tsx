import { Button } from '@lumio/ui';
import type { PermissionMode } from '@lumio/protocol';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { IconSend, IconStop } from '../shell/icons';
import { MODES, applyMention, extractMentions, mentionAt, nextMode } from './permissions';

export interface CodeComposerProps {
  projectId: string | null;
  mode: PermissionMode;
  disabled: boolean;
  disabledReason?: string;
  working: boolean;
  focusKey: string | null;
  listFiles: (projectId: string, query: string) => Promise<string[]>;
  onMode: (mode: PermissionMode) => void;
  onSend: (text: string, attachments: string[]) => void;
  onStop: () => void;
}

/**
 * Saisie du code : Entrée envoie, Maj+Entrée saute une ligne, Maj+Tab change de mode, Échap interrompt,
 * `@` ouvre l'auto-complétion des fichiers du projet (listés par le core). Le mode est toujours affiché.
 */
export function CodeComposer(p: CodeComposerProps) {
  const [text, setText] = useState('');
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const known = useRef(new Set<string>());
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, [p.focusKey]);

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

  function submit() {
    const t = text.trim();
    if (!t || p.disabled || p.working) return;
    p.onSend(t, extractMentions(t, known.current));
    setText('');
    setMention(null);
    setSuggestions([]);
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
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div className="border-t border-line bg-panel-2 p-4">
      <div className="relative mx-auto max-w-3xl">
        {popupOpen && (
          <ul
            role="listbox"
            aria-label="Fichiers du projet"
            data-testid="mention-list"
            className="absolute bottom-full z-20 mb-2 max-h-56 w-full overflow-auto rounded-xl border border-line bg-panel p-1 shadow-halo"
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
                    i === active ? 'bg-panel-3 text-accent' : 'text-fg-2 hover:bg-panel-3'
                  }`}
                >
                  {f}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-end gap-2 rounded-xl border border-line bg-panel p-2 focus-within:border-accent">
          <textarea
            ref={ref}
            value={text}
            rows={1}
            onChange={(e) => {
              setText(e.target.value);
              track(e.target);
            }}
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
                : 'Décris ce que Claude doit faire… (@ pour joindre un fichier)'
            }
            aria-label="Message"
            aria-autocomplete="list"
            aria-expanded={popupOpen}
            className="max-h-[200px] min-h-9 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-fg outline-none placeholder:text-fg-2 disabled:opacity-60"
          />
          {p.working ? (
            <Button
              variant="ghost"
              onClick={p.onStop}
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
              disabled={p.disabled || !text.trim()}
              aria-label="Envoyer"
            >
              <IconSend />
            </Button>
          )}
        </div>
        <div className="mt-2 flex items-center justify-between gap-3 text-xs text-fg-2">
          <label className="flex items-center gap-2">
            Mode
            <select
              value={p.mode}
              aria-label="Mode de permission"
              data-testid="mode-select"
              onChange={(e) => p.onMode(e.target.value as PermissionMode)}
              className="h-7 rounded-lg border border-line bg-panel px-2 text-xs text-fg focus-visible:border-accent"
            >
              {MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
            <kbd className="rounded border border-line bg-panel-3 px-1.5 py-0.5 font-mono text-[10px]">
              Maj+Tab
            </kbd>
          </label>
          <span>
            <kbd className="rounded border border-line bg-panel-3 px-1.5 py-0.5 font-mono text-[10px]">
              Échap
            </kbd>{' '}
            interrompt ·{' '}
            <kbd className="rounded border border-line bg-panel-3 px-1.5 py-0.5 font-mono text-[10px]">
              @
            </kbd>{' '}
            joint un fichier
          </span>
        </div>
      </div>
    </div>
  );
}
