import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { useStore } from 'zustand';
import { useChat, useRuntime } from '../../chat/runtime';
import { IconChevron } from '../../shell/icons';
import { PANEL_MIN } from '../panel-logic';
import { DiffPanel } from './DiffPanel';
import { GitBanners, GitToolbar } from './GitToolbar';
import { HistoryPanel } from './HistoryPanel';
import { TerminalPanel } from './TerminalPanel';
import { BrowserSurface } from '../../browser/BrowserSurface';
import { useIsMobile } from '../../shell/mobile';

const tabClass = (on: boolean) =>
  `h-7 rounded-[8px] px-2.5 text-xs font-medium transition max-md:h-11 max-md:px-3 ${
    on
      ? 'bg-panel-3 text-fg shadow-xs ring-1 ring-inset ring-line-strong/70'
      : 'text-fg-2 hover:bg-panel-3/50 hover:text-fg'
  }`;

/** Panneau du bas de l'onglet Code : Diff / Terminal / Aperçu, redimensionnable, Ctrl+J pour le masquer. */
export function BottomPanel({
  projectId,
  projectName,
}: {
  projectId: string | null;
  /** Affiché en badge lorsque plusieurs projets sont ouverts côte à côte. */
  projectName?: string;
}) {
  const { panel, browser } = useRuntime();
  const agentBrowsing = useStore(browser.store, (s) => s.agentActive);
  const { open, height, tab, viewMode: savedViewMode } = useChat((s) => s.panel);
  // Mobile : pas de place pour le côte à côte.
  const mobile = useIsMobile();
  const viewMode = mobile ? 'unified' : savedViewMode;
  const count = useChat((s) => (projectId ? s.git[projectId]?.status?.files.length : undefined));
  const loading = useChat((s) => (projectId ? Boolean(s.git[projectId]?.loading) : false));
  const state = useChat((s) => (projectId ? s.git[projectId]?.status?.state : undefined));

  // Statut chargé dès qu'un projet est affiché (badge de l'onglet Diff) ; terminaux restaurés au rechargement.
  useEffect(() => {
    if (!projectId) return;
    void panel.ensureLoaded(projectId);
    void panel.loadTerminals(projectId);
  }, [panel, projectId]);

  // Ctrl+J masque / affiche le panneau (aussi depuis le terminal : xterm laisse remonter cet événement).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        panel.toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel]);

  const drag = useRef<{ y: number; h: number } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { y: e.clientY, h: height };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) panel.resize(drag.current.h + (drag.current.y - e.clientY));
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  const onHandleKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp') panel.resize(height + 24);
    else if (e.key === 'ArrowDown') panel.resize(height - 24);
    else return;
    e.preventDefault();
  };

  if (!open) {
    return (
      <div className="studio-sidebar flex h-9.5 shrink-0 items-center gap-2 px-3 text-xs text-fg-2 max-md:h-11 max-md:border-t max-md:border-line/75 max-md:text-sm">
        <button
          type="button"
          data-testid="panel-show"
          className="flex items-center gap-1.5 rounded-lg px-2 py-1 font-medium transition hover:bg-panel-3 hover:text-fg max-md:min-h-11 max-md:flex-1 [&_svg]:size-3.5"
          onClick={() => panel.toggle()}
          title="Afficher le panneau (Ctrl+J)"
        >
          <span className="-rotate-90">
            <IconChevron />
          </span>
          Diff · Historique · Terminal
        </button>
        <div className="hidden items-center gap-1 md:flex">
          <button
            type="button"
            onClick={() => panel.show('diff')}
            className="rounded-lg px-2 py-0.5 text-[11px] text-fg-2 transition hover:bg-panel-3 hover:text-fg tabular-nums"
          >
            Diff{count ? ` (${count})` : ''}
          </button>
          <button
            type="button"
            onClick={() => panel.show('terminal')}
            className="rounded-lg px-2 py-0.5 text-[11px] text-fg-2 transition hover:bg-panel-3 hover:text-fg"
          >
            Terminal
          </button>
          <button
            type="button"
            onClick={() => panel.show('preview')}
            className="rounded-lg px-2 py-0.5 text-[11px] text-fg-2 transition hover:bg-panel-3 hover:text-fg"
          >
            Aperçu
          </button>
        </div>
        {projectName && (
          <span
            className="truncate rounded-md border border-line/80 bg-panel-2 px-1.5 py-0.5 text-[11px] text-fg-2"
            data-testid="panel-project-name"
          >
            {projectName}
          </span>
        )}
        {count ? (
          <span className="ml-auto rounded-full bg-accent/14 px-2 py-0.5 font-mono text-[10px] font-medium text-accent tabular-nums">
            {count} modif.
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <section
      aria-label="Panneau Diff et Terminal"
      data-testid="bottom-panel"
      className="studio-pane flex shrink-0 flex-col overflow-hidden bg-panel max-md:h-auto! max-md:min-h-0 max-md:flex-1 max-md:border-t-0 max-md:pt-2"
      style={{ height }}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Redimensionner le panneau"
        aria-valuemin={PANEL_MIN}
        aria-valuenow={height}
        tabIndex={0}
        data-testid="panel-resize"
        className="-mt-1 h-2 shrink-0 cursor-row-resize hover:bg-accent/30 focus-visible:bg-accent/40 max-md:hidden"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onKeyDown={onHandleKey}
      />
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 pb-1">
        <div
          role="tablist"
          aria-label="Panneau"
          className="flex gap-1 max-md:-mx-3 max-md:w-[calc(100%+1.5rem)] max-md:overflow-x-auto max-md:px-3 max-md:[scrollbar-width:none] max-md:[&>*]:shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={false}
            data-testid="panel-conversation"
            className={`${tabClass(false)} md:hidden`}
            onClick={() => panel.toggle()}
          >
            Conversation
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'diff'}
            data-testid="tab-diff"
            className={tabClass(tab === 'diff')}
            onClick={() => panel.show('diff')}
          >
            Diff
            {count ? (
              <span className="ml-1.5 font-mono text-xs" data-testid="diff-count">
                {count}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            data-testid="tab-history"
            className={tabClass(tab === 'history')}
            onClick={() => panel.show('history')}
          >
            Historique
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'terminal'}
            data-testid="tab-terminal"
            className={tabClass(tab === 'terminal')}
            onClick={() => panel.show('terminal')}
          >
            Terminal
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'preview'}
            data-testid="tab-preview"
            className={tabClass(tab === 'preview')}
            onClick={() => panel.show('preview')}
          >
            Aperçu
            {agentBrowsing && tab !== 'preview' ? (
              <span
                aria-label="l’agent utilise le navigateur"
                className="ml-1.5 inline-block size-1.5 rounded-full bg-accent align-middle"
              />
            ) : null}
          </button>
        </div>
        {projectName && (
          <span
            className="truncate rounded border border-line bg-panel-2 px-1.5 py-0.5 text-[11px] text-fg-2"
            data-testid="panel-project-name"
          >
            {projectName}
          </span>
        )}
        {(tab === 'diff' || tab === 'history') && projectId && state === 'repo' && (
          <GitToolbar projectId={projectId} />
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2 text-xs">
          {(tab === 'diff' || tab === 'history') && projectId && state === 'repo' && (
            <>
              <div
                role="group"
                aria-label="Vue du diff"
                className="flex overflow-hidden rounded border border-line max-md:hidden"
              >
                {(['unified', 'split'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    data-testid={`view-${m}`}
                    aria-pressed={viewMode === m}
                    className={`px-2 py-1 ${viewMode === m ? 'bg-panel-3 text-accent' : 'text-fg-2 hover:text-fg'}`}
                    onClick={() => panel.setViewMode(m)}
                  >
                    {m === 'unified' ? 'Unifié' : 'Côte à côte'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                data-testid="diff-refresh"
                disabled={loading}
                className="rounded border border-line px-2 py-1 text-fg-2 hover:text-fg disabled:opacity-40 max-md:min-h-10 max-md:px-3"
                onClick={() =>
                  void (tab === 'history'
                    ? Promise.all([panel.refresh(projectId), panel.loadLog(projectId)])
                    : panel.refresh(projectId))
                }
              >
                {loading ? 'Actualisation…' : 'Actualiser'}
              </button>
            </>
          )}
          <button
            type="button"
            aria-label="Masquer le panneau"
            data-testid="panel-hide"
            title="Masquer (Ctrl+J)"
            className="rounded px-2 py-1 text-fg-2 hover:text-fg max-md:hidden"
            onClick={() => panel.toggle()}
          >
            ×
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 border-t border-line">
        {tab === 'preview' ? (
          <BrowserSurface compact />
        ) : !projectId ? (
          <p className="p-6 text-sm text-fg-2">
            Choisis une session d’un projet pour voir son diff et ouvrir un terminal.
          </p>
        ) : (
          <>
            {(tab === 'diff' || tab === 'history') && (
              <div className="flex h-full min-h-0 flex-col">
                <GitBanners projectId={projectId} />
                <div className="min-h-0 flex-1" hidden={tab !== 'diff'}>
                  <DiffPanel projectId={projectId} />
                </div>
                <div className="min-h-0 flex-1" hidden={tab !== 'history'}>
                  <HistoryPanel projectId={projectId} visible={tab === 'history'} />
                </div>
              </div>
            )}
            <div className="h-full" hidden={tab !== 'terminal'}>
              <TerminalPanel projectId={projectId} visible={tab === 'terminal'} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}
