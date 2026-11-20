import { latestTodos } from './tools';
import type { AgentEvent } from '@lumio/protocol';

const MARK = { completed: '✓', in_progress: '●', pending: '○' } as const;
const LABEL = { completed: 'Terminée', in_progress: 'En cours', pending: 'À faire' } as const;

/** Liste de tâches de l'agent (TodoWrite → plan.update), mise à jour en direct. */
export function TodoPanel({ events }: { events: readonly AgentEvent[] | undefined }) {
  const todos = latestTodos(events ?? []);
  const done = todos.filter((t) => t.status === 'completed').length;
  return (
    <section aria-label="Tâches de l’agent" data-testid="todo-panel">
      <div className="flex items-center justify-between px-4 py-3">
        <h2 className="text-sm font-medium">Tâches</h2>
        {todos.length > 0 && (
          <span className="font-mono text-xs text-fg-2">
            {done}/{todos.length}
          </span>
        )}
      </div>
      {todos.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-fg-2">
          Claude affichera ici son plan de travail dès qu’il en établit un.
        </p>
      ) : (
        <ul className="space-y-1 px-2 pb-3">
          {todos.map((t, i) => (
            <li
              key={`${i}-${t.content}`}
              className="flex gap-2.5 rounded-lg px-2 py-1.5 text-sm"
              data-status={t.status}
            >
              <span
                aria-label={LABEL[t.status]}
                className={`mt-0.5 w-4 shrink-0 text-center font-mono ${
                  t.status === 'completed'
                    ? 'text-code'
                    : t.status === 'in_progress'
                      ? 'text-accent'
                      : 'text-fg-2'
                }`}
              >
                {MARK[t.status]}
              </span>
              <span className={t.status === 'completed' ? 'text-fg-2 line-through' : 'text-fg'}>
                {t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
