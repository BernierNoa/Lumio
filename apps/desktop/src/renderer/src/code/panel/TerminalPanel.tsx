import { useEffect, useRef } from 'react';
import '@xterm/xterm/css/xterm.css';
import { useChat, useRuntime } from '../../chat/runtime';
import { IconPlus } from '../../shell/icons';
import { xtermHost } from '../terminal-registry';

/** Onglet Terminal : un onglet par terminal du projet ; le cœur impose le dossier du projet. */
export function TerminalPanel({ projectId, visible }: { projectId: string; visible: boolean }) {
  const { panel } = useRuntime();
  const tabs = useChat((s) => s.terminals[projectId]) ?? [];
  const activeId = useChat((s) => s.activeTerminal[projectId]);
  const height = useChat((s) => s.panel.height);
  const container = useRef<HTMLDivElement>(null);

  // Montre le terminal actif ; l'historique vit dans xterm, pas dans le DOM.
  useEffect(() => {
    const el = container.current;
    if (!el || !activeId || !visible) return;
    xtermHost.mount(activeId, el);
    xtermHost.focus(activeId);
    const ro = new ResizeObserver(() => xtermHost.fit(activeId));
    ro.observe(el);
    return () => {
      ro.disconnect();
      xtermHost.unmount(activeId);
    };
  }, [activeId, visible]);
  useEffect(() => {
    if (activeId && visible) xtermHost.fit(activeId);
  }, [height, activeId, visible]);

  // Premier affichage : ouvre un terminal s'il n'y en a pas.
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (visible && tabs.length === 0 && asked.current !== projectId) {
      asked.current = projectId;
      void panel.openTerminal(projectId);
    }
  }, [visible, tabs.length, projectId, panel]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        className="flex items-center gap-1 border-b border-line px-2 py-1"
        role="tablist"
        aria-label="Terminaux"
      >
        {tabs.map((t) => (
          <div
            key={t.id}
            className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${t.id === activeId ? 'bg-panel-3 text-fg' : 'text-fg-2 hover:bg-panel-3'}`}
          >
            <button
              type="button"
              role="tab"
              aria-selected={t.id === activeId}
              data-testid="terminal-tab"
              onClick={() => panel.selectTerminal(projectId, t.id)}
            >
              {t.title}
              {t.exited ? ' (terminé)' : ''}
            </button>
            <button
              type="button"
              aria-label={`Fermer ${t.title}`}
              data-testid="terminal-close"
              className="px-1 text-fg-2 hover:text-fg"
              onClick={() => void panel.closeTerminal(projectId, t.id)}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          aria-label="Nouveau terminal"
          data-testid="terminal-new"
          title="Nouveau terminal"
          className="rounded p-1.5 text-fg-2 hover:bg-panel-3 hover:text-fg"
          onClick={() => void panel.openTerminal(projectId)}
        >
          <IconPlus />
        </button>
      </div>
      <div className="min-h-0 flex-1 p-2" data-testid="terminal-area">
        <div ref={container} className="h-full w-full" />
      </div>
    </div>
  );
}
