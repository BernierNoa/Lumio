import { useChat } from '../chat/runtime';
import { BottomPanel } from './panel/BottomPanel';
import { CodeConversation } from './CodeConversation';
import { ProjectList } from './ProjectList';
import { TodoPanel } from './TodoPanel';

/** Onglet Code : projets et sessions à gauche, conversation au centre, tâches de l'agent à droite. */
export function CodeView() {
  const selectedId = useChat((s) => s.selectedCodeId);
  const events = useChat((s) => (s.selectedCodeId ? s.events[s.selectedCodeId] : undefined));
  const projectId = useChat((s) =>
    s.selectedCodeId ? (s.sessions[s.selectedCodeId]?.projectId ?? null) : null,
  );
  return (
    <>
      <ProjectList />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1">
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
          </aside>
        </div>
        {/* Le panneau occupe toute la largeur de la zone : le diff côte à côte et le terminal ont besoin de place. */}
        <BottomPanel projectId={projectId} />
      </div>
    </>
  );
}
