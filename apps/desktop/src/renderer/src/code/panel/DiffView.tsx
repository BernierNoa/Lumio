import { Button } from '@lumio/ui';
import { useMemo, useState, type ReactNode } from 'react';
import {
  Diff,
  Hunk,
  getChangeKey,
  parseDiff,
  tokenize,
  type ChangeData,
  type HunkData,
} from 'react-diff-view';
import 'react-diff-view/style/index.css';
import type { GitDiff } from '@lumio/protocol';
import { diffRefractor } from '../highlight-diff';
import { countDiffLines, languageFor, MAX_HIGHLIGHT_LINES, MAX_RENDER_LINES } from '../panel-logic';

export interface DiffCommentPayload {
  path: string;
  line: number;
  code: string;
  instruction: string;
  mode: 'explain' | 'edit';
}

function Notice({ children, id }: { children: string; id: string }) {
  return (
    <p className="p-6 text-sm text-fg-2" data-testid={id}>
      {children}
    </p>
  );
}

/** Rendu d'un diff (unifié ou côte à côte) avec numéros de ligne, coloration et commentaires inline. */
export function DiffView({
  diff,
  path,
  viewMode,
  onComment,
}: {
  diff: GitDiff;
  path: string;
  viewMode: 'unified' | 'split';
  onComment?: (payload: DiffCommentPayload) => void;
}) {
  const [activeTarget, setActiveTarget] = useState<{
    key: string;
    line: number;
    code: string;
  } | null>(null);
  const [instruction, setInstruction] = useState('');

  const parsed = useMemo(() => {
    if (!diff.text) return null;
    try {
      return parseDiff(diff.text, { nearbySequences: 'zip' });
    } catch {
      return 'error' as const;
    }
  }, [diff.text]);

  const lines = parsed && parsed !== 'error' ? countDiffLines(parsed) : 0;
  const language = languageFor(path);
  const tokens = useMemo(() => {
    if (!parsed || parsed === 'error' || !language || lines > MAX_HIGHLIGHT_LINES) return undefined;
    try {
      const hunks = parsed.flatMap((f) => f.hunks);
      return tokenize(hunks, { highlight: true, refractor: diffRefractor as never, language });
    } catch {
      return undefined; // langage non gérable : diff sans coloration plutôt qu'une erreur
    }
  }, [parsed, language, lines]);

  if (diff.binary) return <Notice id="diff-binary">Fichier binaire : pas d’aperçu.</Notice>;
  if (diff.tooLarge || lines > MAX_RENDER_LINES)
    return (
      <Notice id="diff-too-large">
        Diff trop volumineux pour être affiché. Consulte-le avec git dans le terminal.
      </Notice>
    );
  if (parsed === 'error') return <Notice id="diff-error">Diff illisible.</Notice>;
  if (!parsed || parsed.length === 0 || lines === 0)
    return (
      <Notice id="diff-empty">Aucune différence à afficher (fichier vide ou inchangé).</Notice>
    );

  function openComment(change: ChangeData) {
    if (!onComment) return;
    const key = getChangeKey(change);
    const line =
      change.type === 'normal'
        ? change.newLineNumber
        : change.type === 'insert'
          ? change.lineNumber
          : change.lineNumber;
    setActiveTarget({ key, line, code: change.content });
    setInstruction('');
  }

  function submit(mode: 'explain' | 'edit') {
    if (!activeTarget || !onComment) return;
    onComment({
      path,
      line: activeTarget.line,
      code: activeTarget.code,
      instruction: instruction.trim(),
      mode,
    });
    setActiveTarget(null);
    setInstruction('');
  }

  const widgets: Record<string, ReactNode> = activeTarget
    ? {
        [activeTarget.key]: (
          <div
            className="border-y border-line bg-panel px-3 py-2.5 text-xs"
            data-testid="diff-inline-comment"
          >
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-fg-2">
              <span>
                Commentaire sur <code className="text-fg">{path}</code> (ligne {activeTarget.line})
              </span>
              <button
                type="button"
                onClick={() => setActiveTarget(null)}
                className="text-fg-2 hover:text-fg"
              >
                Fermer
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                autoFocus
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submit('edit');
                  } else if (e.key === 'Escape') {
                    setActiveTarget(null);
                  }
                }}
                placeholder="Instruction pour l’agent (ex. simplifie cette condition)…"
                className="min-w-[14rem] flex-1 rounded-md border border-line bg-bg px-2.5 py-1 text-xs text-fg outline-none focus:border-accent max-md:text-base"
              />
              <Button size="sm" variant="ghost" className="max-md:min-h-9" onClick={() => submit('explain')}>
                Expliquer
              </Button>
              <Button size="sm" variant="primary" className="max-md:min-h-9" onClick={() => submit('edit')}>
                Modifier
              </Button>
            </div>
          </div>
        ),
      }
    : {};

  return (
    <div className="lumio-diff" data-testid="diff-view" data-view={viewMode}>
      {parsed.map((file) => (
        <Diff
          key={`${file.oldRevision}-${file.newRevision}-${file.newPath}`}
          viewType={viewMode}
          diffType={file.type}
          hunks={file.hunks}
          widgets={widgets}
          {...(onComment
            ? {
                gutterEvents: {
                  onClick: ({ change }: { change: ChangeData | null }) => {
                    if (change) openComment(change);
                  },
                },
              }
            : {})}
          {...(tokens ? { tokens } : {})}
        >
          {(hunks: HunkData[]) => hunks.map((h: HunkData) => <Hunk key={h.content} hunk={h} />)}
        </Diff>
      ))}
    </div>
  );
}
