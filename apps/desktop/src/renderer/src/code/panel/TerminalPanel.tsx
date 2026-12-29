import { useEffect, useRef } from 'react';
import '@xterm/xterm/css/xterm.css';
import { useChat, useRuntime } from '../../chat/runtime';
import { IconPlus } from '../../shell/icons';
import { touchKeyboard } from '../../shell/mobile';
import { xtermHost } from '../terminal-registry';

const MOBILE_KEYS: readonly { label: string; seq: string; ariaLabel?: string }[] = [
  { label: 'Esc', seq: '\x1b' },
  { label: 'Tab', seq: '\t' },
  { label: 'Ctrl+C', seq: '\x03' },
  { label: 'Ctrl+D', seq: '\x04' },
  { label: 'Ctrl+L', seq: '\x0c' },
  { label: '↑', seq: '\x1b[A', ariaLabel: 'Flèche haut' },
  { label: '↓', seq: '\x1b[B', ariaLabel: 'Flèche bas' },
  { label: '←', seq: '\x1b[D', ariaLabel: 'Flèche gauche' },
  { label: '→', seq: '\x1b[C', ariaLabel: 'Flèche droite' },
  { label: '/', seq: '/' },
  { label: '-', seq: '-' },
];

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
    if (!touchKeyboard()) xtermHost.focus(activeId);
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
        className="flex items-center gap-1 overflow-x-auto no-scrollbar border-b border-line px-2 py-1"
        role="tablist"
        aria-label="Terminaux"
      >
        {tabs.map((t) => (
          <div
            key={t.id}
            className={`flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs max-md:min-h-9 ${t.id === activeId ? 'bg-panel-3 text-fg' : 'text-fg-2 hover:bg-panel-3'}`}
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
              className="px-1 text-fg-2 hover:text-fg max-md:px-2.5 max-md:py-2"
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
          className="shrink-0 rounded p-1.5 text-fg-2 hover:bg-panel-3 hover:text-fg max-md:flex max-md:size-10 max-md:items-center max-md:justify-center"
          onClick={() => void panel.openTerminal(projectId)}
        >
          <IconPlus />
        </button>
      </div>
      <div className="min-h-0 flex-1 p-2" data-testid="terminal-area">
        <div ref={container} className="h-full w-full" />
      </div>
      {activeId && (
        <div
          data-testid="terminal-mobile-keys"
          className="flex shrink-0 items-center gap-1 overflow-x-auto no-scrollbar border-t border-line bg-panel-2 px-2 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] md:hidden"
        >
          {MOBILE_KEYS.map((k) => (
            <button
              key={k.label}
              type="button"
              aria-label={k.ariaLabel ?? k.label}
              className="min-h-9 shrink-0 rounded-lg border border-line bg-panel px-2.5 font-mono text-xs font-medium text-fg active:bg-panel-3"
              onClick={() => {
                if (activeId) xtermHost.sendInput(activeId, k.seq);
              }}
            >
              {k.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
