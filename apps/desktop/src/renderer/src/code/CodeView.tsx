import { useChat } from '../chat/runtime';
import { CodeConversation } from './CodeConversation';
import { ProjectList } from './ProjectList';
import { TodoPanel } from './TodoPanel';

/** Onglet Code : projets et sessions à gauche, conversation au centre, tâches de l'agent à droite. */
export function CodeView() {
  const selectedId = useChat((s) => s.selectedCodeId);
  const events = useChat((s) => (s.selectedCodeId ? s.events[s.selectedCodeId] : undefined));
  return (
    <>
      <ProjectList />
      <CodeConversation />
      <aside
        aria-label="Panneau latéral"
        className="flex w-[300px] shrink-0 flex-col border-l border-line bg-panel"
      >
        {selectedId ? (
          <TodoPanel events={events} />
        ) : (
          <p className="p-6 text-center text-sm text-fg-2">
            Les tâches de l’agent apparaîtront ici.
          </p>
        )}
        <p className="mt-auto border-t border-line p-4 text-xs leading-relaxed text-fg-2">
          Diff, terminal et commit arrivent en Phase 5.
        </p>
      </aside>
    </>
  );
}
