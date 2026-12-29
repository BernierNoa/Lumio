import { Button } from '@lumio/ui';
import { useChat, useRuntime } from '../../chat/runtime';
import { commitBlocker } from '../panel-logic';

/** Message de commit (saisi ou proposé par Lumio, toujours modifiable) et bouton Commit. */
export function CommitBox({ projectId }: { projectId: string }) {
  const { panel } = useRuntime();
  const git = useChat((s) => s.git[projectId]);
  const blocker = commitBlocker(git);
  const hasStaged = (git?.status?.files.some((f) => f.staged) ?? false) && !git?.suggesting;
  return (
    <section
      aria-label="Commit"
      className="flex flex-col gap-2 border-t border-line p-3"
      data-testid="commit-box"
    >
      <textarea
        aria-label="Message de commit"
        data-testid="commit-message"
        value={git?.commitMessage ?? ''}
        onChange={(e) => panel.setCommitMessage(projectId, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !blocker) {
            e.preventDefault();
            void panel.commit(projectId);
          }
        }}
        rows={2}
        placeholder="Message de commit"
        className="w-full resize-none rounded-lg border border-line bg-panel-2 px-3 py-2 font-mono text-xs text-fg outline-none placeholder:text-fg-2 focus:border-accent max-md:text-base"
      />
      {git?.commitError && (
        <p
          role="alert"
          data-testid="commit-error"
          className="whitespace-pre-wrap break-words rounded-lg border border-danger/50 px-3 py-2 text-xs text-danger"
        >
          {git.commitError}
        </p>
      )}
      {git?.lastCommit && !git.commitError && (
        <p role="status" data-testid="commit-done" className="text-xs text-ok">
          Commit <span className="font-mono">{git.lastCommit}</span> créé.
        </p>
      )}
      <label
        className="flex items-center gap-2 text-[11px] text-fg-2"
        title="Remplace le dernier commit (message et fichiers indexés)"
      >
        <input
          type="checkbox"
          checked={git?.amend ?? false}
          onChange={(e) => panel.setAmend(projectId, e.target.checked)}
          data-testid="commit-amend"
        />
        Modifier le dernier commit
      </label>
      <div className="flex gap-2">
        <Button
          variant="ghost"
          className="h-8 flex-1 px-2 text-xs max-md:min-h-10"
          disabled={!hasStaged || git?.suggesting === true}
          onClick={() => void panel.suggest(projectId)}
          data-testid="commit-suggest"
          title="Lumio rédige un message à partir du diff indexé (sans outils)"
        >
          {git?.suggesting ? 'Rédaction…' : 'Proposer un message'}
        </Button>
        <Button
          className="h-8 flex-1 px-2 text-xs max-md:min-h-10"
          disabled={blocker !== null}
          title={blocker ?? 'Créer le commit (Ctrl+Entrée)'}
          onClick={() => void panel.commit(projectId)}
          data-testid="commit-button"
        >
          {git?.amend ? 'Modifier' : 'Commit'}
        </Button>
      </div>
    </section>
  );
}
