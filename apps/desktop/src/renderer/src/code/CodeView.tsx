import { useChat } from '../chat/runtime';
import { BottomPanel } from './panel/BottomPanel';
import { CodeConversation } from './CodeConversation';
import { ProjectList } from './ProjectList';
import { TodoPanel } from './TodoPanel';
import { latestTodos } from './tools';

/** Onglet Code : projets et sessions à gauche, conversation au centre, tâches de l'agent à droite. */
export function CodeView() {
  const events = useChat((s) => (s.selectedCodeId ? s.events[s.selectedCodeId] : undefined));
  const projectId = useChat((s) =>
    s.selectedCodeId ? (s.sessions[s.selectedCodeId]?.projectId ?? null) : null,
  );
  // Le panneau des tâches n'occupe de la place que si l'agent a établi un plan.
  const hasTodos = latestTodos(events ?? []).length > 0;
  return (
    <>
      <ProjectList />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1">
          <CodeConversation />
          {hasTodos && (
            <aside
              aria-label="Panneau latéral"
              className="flex w-[280px] shrink-0 flex-col overflow-y-auto border-l border-line bg-panel"
            >
              <TodoPanel events={events} />
            </aside>
          )}
        </div>
        {/* Le panneau occupe toute la largeur de la zone : le diff côte à côte et le terminal ont besoin de place. */}
        <BottomPanel projectId={projectId} />
      </div>
    </>
  );
}
