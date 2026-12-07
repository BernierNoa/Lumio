import type { CSSProperties } from 'react';
import { useRuntime } from '../chat/runtime';
import { CodeConversation } from './CodeConversation';
import { CodeTabBar } from './CodeTabBar';
import type { CodePane as CodePaneModel } from './workspace-logic';

export interface CodePaneProps {
  pane: CodePaneModel;
  paneIndex: number;
  paneCount: number;
  isActive: boolean;
  canSplit: boolean;
  projectsCollapsed?: boolean;
  onToggleProjects?: () => void;
  style?: CSSProperties;
  className?: string | undefined;
}

/** Volet individuel de l'espace Code : barre d'onglets + conversation isolée. */
export function CodePane({
  pane,
  paneIndex,
  paneCount,
  isActive,
  canSplit,
  projectsCollapsed,
  onToggleProjects,
  style,
  className,
}: CodePaneProps) {
  const { store } = useRuntime();

  function activate() {
    if (!isActive) store.actions.focusCodePane(pane.id);
  }

  return (
    <div
      data-testid="code-pane"
      data-pane-id={pane.id}
      data-active={isActive || undefined}
      style={style}
      onMouseDown={activate}
      onFocusCapture={activate}
      className={`flex min-h-0 min-w-0 flex-col bg-bg ${className ?? ''}`}
    >
      {paneCount > 1 && (
        <div
          aria-hidden
          className={`h-[2px] shrink-0 transition-colors ${
            isActive ? 'bg-accent' : 'bg-transparent'
          }`}
        />
      )}
      <CodeTabBar
        pane={pane}
        paneIndex={paneIndex}
        paneCount={paneCount}
        isActivePane={isActive}
        canSplit={canSplit}
        {...(projectsCollapsed !== undefined ? { projectsCollapsed } : {})}
        {...(onToggleProjects ? { onToggleProjects } : {})}
      />
      <CodeConversation
        sessionId={pane.activeSessionId}
        paneId={pane.id}
        isActive={isActive}
        compact={paneCount > 1}
      />
    </div>
  );
}
