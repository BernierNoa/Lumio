import { memo, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ArtifactBlock, artifactKind } from './ArtifactBlock';
import { CodeBlock } from './CodeBlock';

const components: Components = {
  // Les blocs de code passent par <pre><code> : on remplace <pre> par notre bloc coloré.
  pre({ children }) {
    const child = Array.isArray(children) ? children[0] : children;
    const props = (child as { props?: { className?: string; children?: ReactNode } } | undefined)
      ?.props;
    const language = /language-([\w-]+)/.exec(props?.className ?? '')?.[1];
    const code = String(props?.children ?? '').replace(/\n$/, '');
    const kind = artifactKind(language);
    return kind ? (
      <ArtifactBlock code={code} language={language} kind={kind} />
    ) : (
      <CodeBlock code={code} language={language} />
    );
  },
  code({ className, children, ...rest }) {
    return (
      <code
        className={className ?? 'rounded bg-panel-3 px-1.5 py-0.5 font-mono text-[0.9em] text-fg'}
        {...rest}
      >
        {children}
      </code>
    );
  },
  a({ href, children }) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className="text-accent underline underline-offset-2"
      >
        {children}
      </a>
    );
  },
};

/** Rendu Markdown (GFM) d'un message ; mémoïsé pour que le streaming ne recalcule que le message en cours. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
