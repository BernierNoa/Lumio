import { Button } from '@lumio/ui';
import type { WorktreeMergePrompt, WorktreeMergeResult } from '@lumio/protocol';
import { useState } from 'react';
import { useChat, useRuntime } from '../chat/runtime';

function WorktreeMergeDialog({
  prompt,
  onClose,
}: {
  prompt: WorktreeMergePrompt;
  onClose: () => void;
}) {
  const { controller, panel } = useRuntime();
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const b of prompt.branches) init[b.sessionId] = true;
    return init;
  });
  const [deleteAfter, setDeleteAfter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<WorktreeMergeResult | null>(null);

  const chosen = prompt.branches
    .filter((b) => selectedIds[b.sessionId])
    .map((b) => b.sessionId);

  async function onMerge() {
    if (chosen.length === 0) return;
    setBusy(true);
    try {
      const res = await controller.mergeWorktreeBranches(prompt.projectId, chosen, deleteAfter);
      if (res) {
        setResult(res);
        void panel.refresh(prompt.projectId);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 max-md:items-end max-md:p-0"
      role="dialog"
      aria-modal="true"
      aria-labelledby="worktree-merge-title"
      data-testid="worktree-merge-modal"
    >
      <div className="w-full max-w-lg rounded-xl border border-line bg-panel p-5 shadow-2xl max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:[animation:lumy-sheet-in_0.26s_var(--ease-out)_both]">
        <div aria-hidden className="mx-auto -mt-2 mb-3 h-1 w-10 rounded-full bg-line-strong md:hidden" />
        <h2 id="worktree-merge-title" className="text-base font-semibold text-fg">
          Fusionner les branches d’agents sur « {prompt.targetBranch} »
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-fg-2">
          Tous les agents ont terminé sur <strong>{prompt.projectName}</strong>. Les modifications
          non commitées dans chaque worktree seront sauvegardées puis fusionnées proprement sur{' '}
          <code className="rounded bg-bg px-1 py-0.5 text-fg">{prompt.targetBranch}</code>.
        </p>

        <ul className="mt-4 max-h-56 space-y-2 overflow-y-auto pr-1">
          {prompt.branches.map((b) => (
            <li
              key={b.sessionId}
              className="flex items-start gap-2.5 rounded-lg border border-line bg-bg px-3 py-2 text-xs"
            >
              <input
                type="checkbox"
                className="mt-0.5 accent-accent"
                checked={Boolean(selectedIds[b.sessionId])}
                disabled={busy}
                onChange={(e) =>
                  setSelectedIds((prev) => ({ ...prev, [b.sessionId]: e.target.checked }))
                }
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-fg">{b.sessionTitle}</span>
                  <code className="shrink-0 rounded bg-panel px-1.5 py-0.5 text-[11px] text-accent">
                    {b.branch}
                  </code>
                </div>
                <div className="mt-1 flex gap-3 text-[11px] text-fg-2">
                  <span>
                    {b.aheadCount} commit{b.aheadCount > 1 ? 's' : ''} d’avance
                  </span>
                  {b.dirtyCount > 0 && (
                    <span className="text-warn">
                      {b.dirtyCount} fichier{b.dirtyCount > 1 ? 's' : ''} non commité
                      {b.dirtyCount > 1 ? 's' : ''} (auto-commité)
                    </span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>

        <label className="mt-3 flex items-center gap-2 text-xs text-fg-2">
          <input
            type="checkbox"
            className="accent-accent"
            checked={deleteAfter}
            disabled={busy}
            onChange={(e) => setDeleteAfter(e.target.checked)}
          />
          Supprimer les worktrees et branches temporaires après fusion réussie
        </label>

        {result && result.conflicts.length > 0 && (
          <div className="mt-3 rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
            <p className="font-medium">Conflits détectés (worktrees conservés) :</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {result.conflicts.map((c) => (
                <li key={c.sessionId}>
                  <strong>{c.branch}</strong> : {c.message}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            Plus tard
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void onMerge()}
            disabled={busy || chosen.length === 0}
            data-testid="worktree-merge-confirm"
          >
            {busy
              ? 'Fusion en cours…'
              : `Tout fusionner sur ${prompt.targetBranch} (${chosen.length})`}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Fenêtre de fusion groupée : s'ouvre automatiquement quand le dernier agent actif d'un projet
 * en worktree termine son tour, pour proposer de fusionner toutes les branches d'agents sur main.
 */
export function WorktreeMergeModal() {
  const { store } = useRuntime();
  const prompt = useChat((s) => s.worktreeMergePrompt);
  if (!prompt) return null;
  const key = `${prompt.projectId}:${prompt.branches.map((b) => b.sessionId).join(',')}`;
  return (
    <WorktreeMergeDialog
      key={key}
      prompt={prompt}
      onClose={() => store.actions.setWorktreeMergePrompt(null)}
    />
  );
}
