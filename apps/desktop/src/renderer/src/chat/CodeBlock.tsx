import { useEffect, useState } from 'react';
import { useResolvedTheme } from '../app/theme';
import { IconCheck, IconCopy } from '../shell/icons';
import { highlight } from './highlight';

/** Bloc de code coloré (Shiki, chargé à la demande) avec bouton « Copier ». */
export function CodeBlock({ code, language }: { code: string; language?: string | undefined }) {
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const shikiTheme = useResolvedTheme().shiki;

  useEffect(() => {
    let cancelled = false;
    highlight(code, language, shikiTheme)
      .then((out) => {
        if (!cancelled) setHtml(out);
      })
      .catch(() => {
        if (!cancelled) setHtml(null); // repli : code brut
      });
    return () => {
      cancelled = true;
    };
  }, [code, language, shikiTheme]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* presse-papiers indisponible */
    }
  }

  return (
    <div
      className="group/code my-3.5 overflow-hidden rounded-xl border border-line/90 bg-panel-2/95 shadow-[var(--shadow-card)]"
      data-testid="code-block"
    >
      <div className="flex items-center justify-between border-b border-line/80 bg-panel/80 px-3.5 py-2">
        <span className="font-mono text-[11px] font-medium tracking-wide text-fg-2">
          {language || 'texte'}
        </span>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={copied ? 'Copié' : 'Copier le code'}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11px] font-medium text-fg-2 transition hover:bg-panel-3 hover:text-fg [&_svg]:size-3.5 max-md:min-h-9 max-md:px-2.5"
        >
          {copied ? <IconCheck /> : <IconCopy />}
          {copied ? 'Copié' : 'Copier'}
        </button>
      </div>
      {html ? (
        <div
          className="code-html overflow-x-auto p-3 text-[13px] leading-relaxed"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className="overflow-x-auto p-3 font-mono text-[13px] leading-relaxed text-fg max-md:text-[12.5px]">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}
