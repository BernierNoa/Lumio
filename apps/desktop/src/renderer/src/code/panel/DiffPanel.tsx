import { Button } from '@lumio/ui';
import { useState } from 'react';
import { useChat, useRuntime } from '../../chat/runtime';
import { ConfirmDialog } from '../../shell/ConfirmDialog';
import { IconReload } from '../../shell/icons';
import { checkState, STATUS_LABEL } from '../panel-logic';
import { CommitBox } from './CommitBox';
import { DiffView } from './DiffView';
import { useIsMobile } from '../../shell/mobile';

const STATUS_TONE: Record<string, string> = {
  modified: 'text-warn',
  added: 'text-ok',
  untracked: 'text-ok',
  deleted: 'text-danger',
  renamed: 'text-accent',
  conflicted: 'text-danger',
};

/** Onglet Diff : fichiers modifiés (case = indexé), diff du fichier choisi, zone de commit. */
export function DiffPanel({ projectId }: { projectId: string }) {
  const { panel, controller } = useRuntime();
  const git = useChat((s) => s.git[projectId]);
  const selectedCodeId = useChat((s) => s.selectedCodeId);
  const savedViewMode = useChat((s) => s.panel.viewMode);
  const viewMode = useIsMobile() ? 'unified' : savedViewMode;
  const status = git?.status;
  const [discard, setDiscard] = useState<string[] | null>(null);

  if (!status) {
    return (
      <p className="p-6 text-sm text-fg-2" data-testid="git-loading">
        {git?.error ? `Git : ${git.error}` : 'Lecture de l’état Git…'}
      </p>
    );
  }

  if (status.state === 'not_repo') {
    return (
      <div className="flex items-start justify-between gap-6 p-5" data-testid="not-a-repo">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">Ce dossier n’est pas un dépôt Git</h3>
          <p className="mt-1 max-w-lg text-[13px] leading-relaxed text-fg-2">
            Sans dépôt, impossible de suivre et de valider les modifications de l’agent. Rien n’est
            créé automatiquement.
          </p>
          {git?.error && <p className="mt-2 text-xs text-danger">{git.error}</p>}
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void panel.init(projectId)}
          data-testid="git-init"
        >
          Initialiser le dépôt
        </Button>
      </div>
    );
  }

  if (status.state === 'nested') {
    return (
      <p className="p-6 text-sm text-fg-2" data-testid="git-nested">
        Ce dossier est un sous-dossier d’un dépôt Git. Ajoute la racine du dépôt comme projet pour
        utiliser le diff et le commit.
      </p>
    );
  }

  const files = status.files;
  const unstaged = files.filter((f) => f.unstaged).map((f) => f.path);
  const allStaged = files.length > 0 && unstaged.length === 0;
  return (
    <div className="flex h-full min-h-0 max-md:flex-col max-md:overflow-y-auto">
      <div className="flex w-64 shrink-0 flex-col overflow-y-auto border-r border-line max-md:w-full max-md:overflow-visible max-md:border-r-0 max-md:border-b">
        <div className="flex items-center justify-between px-3 py-2 text-xs text-fg-2">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              aria-label="Tout indexer"
              data-testid="stage-all"
              checked={allStaged}
              disabled={files.length === 0}
              onChange={() =>
                allStaged
                  ? void panel.unstage(
                      projectId,
                      files.map((f) => f.path),
                    )
                  : void panel.stage(projectId, unstaged)
              }
            />
            {files.length} fichier{files.length > 1 ? 's' : ''}
          </label>
          {files.length > 1 && (
            <button
              type="button"
              className="text-[11px] text-fg-2 hover:text-danger disabled:opacity-40"
              disabled={git?.busy != null}
              onClick={() => setDiscard(files.map((f) => f.path))}
              data-testid="git-discard-all"
              title="Abandonner toutes les modifications (retour au dernier commit)"
            >
              Tout abandonner…
            </button>
          )}
        </div>
        <ul className="min-h-[4.5rem] flex-1 overflow-y-auto max-md:max-h-[32dvh]" data-testid="git-files">
          {files.length === 0 && (
            <li className="px-3 py-4 text-sm text-fg-2" data-testid="git-clean">
              Aucune modification.
            </li>
          )}
          {files.map((f) => {
            const state = checkState(f);
            return (
              <li
                key={f.path}
                data-testid="git-file"
                data-path={f.path}
                data-staged={state}
                className={`group flex items-center gap-2 px-3 py-1 text-sm max-md:min-h-10 max-md:py-2 ${git?.selected === f.path ? 'bg-panel-3' : 'hover:bg-panel-3'}`}
              >
                <input
                  type="checkbox"
                  aria-label={`Indexer ${f.path}`}
                  checked={state === 'checked'}
                  ref={(el) => {
                    if (el) el.indeterminate = state === 'partial';
                  }}
                  onChange={() =>
                    state === 'checked'
                      ? void panel.unstage(projectId, [f.path])
                      : void panel.stage(projectId, [f.path])
                  }
                />
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => void panel.selectFile(projectId, f.path)}
                >
                  <span
                    className={`w-3 shrink-0 font-mono text-xs ${STATUS_TONE[f.status] ?? ''}`}
                    title={f.status}
                  >
                    {STATUS_LABEL[f.status]}
                  </span>
                  <span className="min-w-0 flex-1 truncate" title={f.path}>
                    {f.path}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] group-hover:hidden">
                    {f.binary ? (
                      <span className="text-fg-2">bin</span>
                    ) : (
                      <>
                        <span className="text-ok" data-testid="additions">
                          +{f.additions}
                        </span>{' '}
                        <span className="text-danger" data-testid="deletions">
                          −{f.deletions}
                        </span>
                      </>
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Abandonner les modifications de ${f.path}`}
                  title="Abandonner les modifications (retour au dernier commit)"
                  data-testid="git-discard"
                  disabled={git?.busy != null}
                  onClick={() => setDiscard([f.path])}
                  className="hidden shrink-0 rounded p-0.5 text-fg-2 group-hover:block hover:text-danger focus-visible:block pointer-coarse:block pointer-coarse:p-2 [&_svg]:size-3.5"
                >
                  <IconReload />
                </button>
              </li>
            );
          })}
          {status.truncated && (
            <li className="px-3 py-2 text-xs text-fg-2">Liste tronquée (trop de fichiers).</li>
          )}
        </ul>
        <CommitBox projectId={projectId} />
        {discard && (
          <ConfirmDialog
            title={
              discard.length > 1
                ? `Abandonner ${discard.length} fichiers ?`
                : 'Abandonner les modifications ?'
            }
            text={`${discard.length > 1 ? 'Ces fichiers reviennent' : `« ${discard[0]} » revient`} à l’état du dernier commit ; un fichier nouveau est supprimé. Impossible d’annuler (remise-les plutôt si tu hésites).`}
            confirmLabel="Abandonner"
            onCancel={() => setDiscard(null)}
            onConfirm={() => {
              void panel.discard(projectId, discard);
              setDiscard(null);
            }}
          />
        )}
      </div>
      <div
        className="min-w-0 flex-1 overflow-auto max-md:min-h-64 max-md:flex-none max-md:overflow-y-visible"
        data-testid="diff-pane"
      >
        {git?.diffError ? (
          <p role="alert" className="p-6 text-sm text-danger">
            {git.diffError}
          </p>
        ) : git?.selected && git.diff ? (
          <DiffView
            diff={git.diff}
            path={git.selected}
            viewMode={viewMode}
            onComment={
              selectedCodeId
                ? ({ path: filePath, line, code, instruction, mode }) => {
                    const header =
                      mode === 'explain'
                        ? `Explique ce passage dans \`${filePath}\` (ligne ${line}) :`
                        : `Modifie \`${filePath}\` (ligne ${line}) :`;
                    const body =
                      instruction || (mode === 'explain' ? '' : 'Améliore ce passage.');
                    const prompt = `${header}\n\`\`\`\n${code}\n\`\`\`${body ? `\n\n${body}` : ''}`;
                    void controller.sendCode(selectedCodeId, prompt);
                  }
                : undefined
            }
          />
        ) : (
          <p className="p-6 text-sm text-fg-2">
            {git?.diffLoading
              ? 'Chargement du diff…'
              : 'Sélectionne un fichier pour voir ses modifications.'}
          </p>
        )}
      </div>
    </div>
  );
}
