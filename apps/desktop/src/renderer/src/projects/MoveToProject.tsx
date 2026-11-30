import type { SessionInfo } from '@lumio/protocol';
import { useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { navigate } from '../router';
import { useRuntime } from '../chat/runtime';
import { IconFolder } from '../shell/icons';

/** Nom du projet d'une conversation (pastille cliquable : ouvre la page du projet). */
export function ProjectChip({ session }: { session: SessionInfo }) {
  const { projects } = useRuntime();
  const name = useStore(projects.store, (s) =>
    session.chatProjectId ? s.projects[session.chatProjectId]?.name : undefined,
  );
  if (!name || !session.chatProjectId) return null;
  const id = session.chatProjectId;
  return (
    <span
      role="link"
      tabIndex={0}
      data-testid="chat-project-chip"
      title={`Projet « ${name} »`}
      onClick={(e) => {
        e.stopPropagation();
        navigate('projects');
        void projects.open(id);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.stopPropagation();
        navigate('projects');
        void projects.open(id);
      }}
      className="max-w-[45%] shrink-0 truncate rounded bg-accent/15 px-1.5 text-[10px] leading-4 text-accent"
    >
      {name}
    </span>
  );
}

/** Bouton « Déplacer vers un projet » d'une conversation (menu des projets actifs). */
export function MoveToProject({ session }: { session: SessionInfo }) {
  const { projects } = useRuntime();
  const all = useStore(projects.store, (s) => s.projects);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const choices = Object.values(all)
    .filter((p) => p.archivedAt === null)
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const move = (id: string | null) => {
    setOpen(false);
    void projects.moveChat(session.id, id);
  };
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={`Déplacer « ${session.title} » vers un projet`}
        aria-expanded={open}
        data-testid="move-to-project"
        onClick={() => setOpen((o) => !o)}
        className="rounded-md p-1.5 text-fg-2 hover:text-fg"
      >
        <IconFolder />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-30 mt-1 max-h-64 w-52 overflow-y-auto rounded-lg border border-line-strong bg-panel-2 p-1 shadow-[var(--shadow-pop)]"
        >
          {choices.length === 0 && (
            <p className="px-3 py-2 text-xs text-fg-2">
              Aucun projet : crée-en un dans l’onglet Projets.
            </p>
          )}
          {choices.map((p) => (
            <button
              key={p.id}
              role="menuitemradio"
              aria-checked={p.id === session.chatProjectId}
              type="button"
              disabled={p.id === session.chatProjectId}
              onClick={() => move(p.id)}
              className="w-full truncate rounded-md px-3 py-1.5 text-left text-sm hover:bg-panel-3 disabled:text-accent"
            >
              {p.name}
            </button>
          ))}
          {session.chatProjectId && (
            <button
              role="menuitem"
              type="button"
              onClick={() => move(null)}
              className="mt-1 w-full rounded-md border-t border-line px-3 py-1.5 text-left text-sm text-fg-2 hover:bg-panel-3"
            >
              Retirer du projet
            </button>
          )}
        </div>
      )}
    </div>
  );
}
