import { useEffect, useMemo } from 'react';
import type { GitCommit } from '@lumio/protocol';
import { useChat, useRuntime } from '../../chat/runtime';
import { IconCopy } from '../../shell/icons';
import { relativeDate, splitDiffByFile } from '../panel-logic';
import { DiffView } from './DiffView';
import { useIsMobile } from '../../shell/mobile';

const FILE_TONE = {
  modified: 'text-warn',
  added: 'text-ok',
  deleted: 'text-danger',
  renamed: 'text-code',
} as const;
const FILE_LABEL = { modified: 'M', added: 'A', deleted: 'D', renamed: 'R' } as const;

/** Badge d'une référence (`HEAD -> main`, `origin/main`, `tag: v1`). */
function RefBadge({ value }: { value: string }) {
  const head = value.startsWith('HEAD -> ');
  const tag = value.startsWith('tag: ');
  const name = head ? value.slice(8) : tag ? value.slice(5) : value;
  const remote = !head && !tag && name.includes('/');
  const tone = head
    ? 'border-code/60 text-code'
    : tag
      ? 'border-warn/50 text-warn'
      : remote
        ? 'border-line text-fg-2'
        : 'border-ok/50 text-ok';
  return (
    <span className={`shrink-0 rounded border px-1 font-mono text-[10px] leading-4 ${tone}`}>
      {name}
    </span>
  );
}

/** Onglet Historique : commits de la branche courante (paginés) et détail du commit choisi. */
export function HistoryPanel({ projectId, visible }: { projectId: string; visible: boolean }) {
  const { panel } = useRuntime();
  const git = useChat((s) => s.git[projectId]);
  const now = useChat((s) => s.now);
  const savedViewMode = useChat((s) => s.panel.viewMode);
  const viewMode = useIsMobile() ? 'unified' : savedViewMode;
  const head = git?.status?.branch ?? null;

  // Chargé à la première ouverture de l'onglet, puis à chaque changement de branche.
  useEffect(() => {
    if (visible && git?.status?.state === 'repo') void panel.loadLog(projectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, projectId, head, git?.status?.state]);

  const detail = git?.commitDetail;
  const chunks = useMemo(() => (detail ? splitDiffByFile(detail.diff.text) : null), [detail]);

  if (git?.status && git.status.state !== 'repo')
    return <p className="p-6 text-sm text-fg-2">Pas de dépôt Git : aucun historique.</p>;

  const log = git?.log ?? [];
  const selectedFile = git?.commitFile ?? null;
  const shownDiff =
    detail && selectedFile && chunks?.get(selectedFile) !== undefined
      ? { ...detail.diff, text: chunks.get(selectedFile)! }
      : detail?.diff;

  return (
    <div className="flex h-full min-h-0 max-md:flex-col" data-testid="history-panel">
      <ul
        className="w-[22rem] shrink-0 overflow-y-auto border-r border-line max-md:max-h-[40%] max-md:w-full max-md:border-r-0 max-md:border-b"
        data-testid="git-log"
      >
        {git?.logError && (
          <li
            role="alert"
            className="m-2 rounded border border-danger/50 px-2 py-1 text-xs text-danger"
          >
            {git.logError}
          </li>
        )}
        {!git?.logLoading && log.length === 0 && !git?.logError && (
          <li className="px-3 py-4 text-sm text-fg-2">Aucun commit pour l’instant.</li>
        )}
        {log.map((c, i) => (
          <CommitRow
            key={c.hash}
            commit={c}
            now={now}
            first={i === 0}
            last={i === log.length - 1 && !git?.logHasMore}
            selected={git?.selectedCommit === c.hash}
            onClick={() => void panel.selectCommit(projectId, c.hash)}
          />
        ))}
        {(git?.logHasMore || git?.logLoading) && (
          <li className="p-2">
            <button
              type="button"
              disabled={git?.logLoading}
              onClick={() => void panel.loadLog(projectId, true)}
              className="w-full rounded-md border border-line py-1 text-xs text-fg-2 hover:text-fg disabled:opacity-50 max-md:min-h-10"
              data-testid="git-log-more"
            >
              {git?.logLoading ? 'Chargement…' : 'Commits plus anciens'}
            </button>
          </li>
        )}
      </ul>
      <div className="min-w-0 flex-1 overflow-auto" data-testid="commit-detail">
        {!detail ? (
          <p className="p-6 text-sm text-fg-2">
            {git?.commitDetailLoading ? 'Chargement du commit…' : 'Sélectionne un commit.'}
          </p>
        ) : (
          <div className={git?.commitDetailLoading ? 'opacity-60' : ''}>
            <header className="border-b border-line px-4 py-3">
              <p className="text-sm font-medium whitespace-pre-wrap text-fg">
                {detail.message.split('\n')[0]}
              </p>
              {detail.message.includes('\n') && (
                <p className="mt-1 text-xs whitespace-pre-wrap text-fg-2">
                  {detail.message.split('\n').slice(1).join('\n').trim()}
                </p>
              )}
              <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-2">
                <span>
                  <span className="text-fg">{detail.author}</span> ·{' '}
                  {new Date(detail.date).toLocaleString('fr-FR')}
                </span>
                <button
                  type="button"
                  className="flex items-center gap-1 font-mono hover:text-fg [&_svg]:size-3"
                  title="Copier l’identifiant complet"
                  onClick={() => void navigator.clipboard?.writeText(detail.hash)}
                >
                  {detail.short}
                  <IconCopy />
                </button>
                {detail.parents.length > 1 && (
                  <span>fusion de {detail.parents.length} parents</span>
                )}
              </p>
            </header>
            <div
              className="flex flex-wrap gap-1 border-b border-line px-3 py-2"
              data-testid="commit-files"
            >
              <button
                type="button"
                onClick={() => panel.selectCommitFile(projectId, null)}
                className={`rounded px-2 py-0.5 text-xs ${selectedFile === null ? 'bg-panel-3 text-code' : 'text-fg-2 hover:text-fg'}`}
              >
                Tous ({detail.files.length})
              </button>
              {detail.files.map((f) => (
                <button
                  type="button"
                  key={f.path}
                  onClick={() => panel.selectCommitFile(projectId, f.path)}
                  title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
                  className={`flex max-w-72 items-center gap-1.5 rounded px-2 py-0.5 text-xs ${selectedFile === f.path ? 'bg-panel-3 text-fg' : 'text-fg-2 hover:text-fg'}`}
                >
                  <span className={`font-mono ${FILE_TONE[f.status]}`}>{FILE_LABEL[f.status]}</span>
                  <span className="truncate">{f.path.split('/').at(-1)}</span>
                  {!f.binary && (
                    <span className="font-mono text-[10px]">
                      <span className="text-ok">+{f.additions}</span>{' '}
                      <span className="text-danger">−{f.deletions}</span>
                    </span>
                  )}
                </button>
              ))}
            </div>
            {shownDiff && (
              <DiffView diff={shownDiff} path={selectedFile ?? ''} viewMode={viewMode} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Ligne d'historique : pastille sur une ligne verticale (fil du temps), sujet, références, auteur, date. */
function CommitRow({
  commit: c,
  now,
  selected,
  first,
  last,
  onClick,
}: {
  commit: GitCommit;
  now: number;
  selected: boolean;
  first: boolean;
  last: boolean;
  onClick: () => void;
}) {
  const merge = c.parents.length > 1;
  return (
    <li data-testid="git-commit" data-hash={c.short}>
      <button
        type="button"
        onClick={onClick}
        aria-current={selected}
        className={`flex w-full gap-2.5 pr-3 pl-2 text-left max-md:min-h-10 ${selected ? 'bg-panel-3' : 'hover:bg-panel-3'}`}
      >
        <span aria-hidden className="relative flex w-4 shrink-0 justify-center">
          <span
            className={`absolute w-px bg-line ${first ? 'top-1/2' : 'top-0'} ${last ? 'bottom-1/2' : 'bottom-0'}`}
          />
          <span
            className={`relative mt-[13px] size-2 rounded-full ring-2 ring-panel ${merge ? 'bg-warn' : first ? 'bg-code' : 'bg-fg-2'}`}
          />
        </span>
        <span className="min-w-0 flex-1 py-1.5">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-xs text-fg">{c.subject || '(sans message)'}</span>
          </span>
          {c.refs.length > 0 && (
            <span className="mt-0.5 flex flex-wrap gap-1">
              {c.refs.map((r) => (
                <RefBadge key={r} value={r} />
              ))}
            </span>
          )}
          <span className="mt-0.5 flex gap-1.5 text-[11px] text-fg-2">
            <span className="font-mono">{c.short}</span>
            <span className="truncate">{c.author}</span>
            <span className="ml-auto shrink-0">{relativeDate(c.date, now)}</span>
          </span>
        </span>
      </button>
    </li>
  );
}
