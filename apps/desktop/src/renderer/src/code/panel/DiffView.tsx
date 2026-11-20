import { useMemo } from 'react';
import { Diff, Hunk, parseDiff, tokenize } from 'react-diff-view';
import 'react-diff-view/style/index.css';
import type { GitDiff } from '@lumio/protocol';
import { diffRefractor } from '../highlight-diff';
import { countDiffLines, languageFor, MAX_HIGHLIGHT_LINES, MAX_RENDER_LINES } from '../panel-logic';

function Notice({ children, id }: { children: string; id: string }) {
  return (
    <p className="p-6 text-sm text-fg-2" data-testid={id}>
      {children}
    </p>
  );
}

/** Rendu d'un diff (unifié ou côte à côte) avec numéros de ligne et coloration ; protège l'interface des gros diffs. */
export function DiffView({
  diff,
  path,
  viewMode,
}: {
  diff: GitDiff;
  path: string;
  viewMode: 'unified' | 'split';
}) {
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

  return (
    <div className="lumio-diff" data-testid="diff-view" data-view={viewMode}>
      {parsed.map((file) => (
        <Diff
          key={`${file.oldRevision}-${file.newRevision}-${file.newPath}`}
          viewType={viewMode}
          diffType={file.type}
          hunks={file.hunks}
          {...(tokens ? { tokens } : {})}
        >
          {(hunks) => hunks.map((h) => <Hunk key={h.content} hunk={h} />)}
        </Diff>
      ))}
    </div>
  );
}
