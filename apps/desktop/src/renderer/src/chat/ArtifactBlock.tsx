import { memo, useEffect, useState } from 'react';
import { CodeBlock } from './CodeBlock';
import { Markdown } from './Markdown';
import { useRuntime } from './runtime';
import { IconCheck, IconCopy } from '../shell/icons';

export type ArtifactKind = 'html' | 'markdown';

/** Langages de bloc de code proposés en aperçu (le reste reste un simple bloc de code). */
export function artifactKind(language: string | undefined): ArtifactKind | null {
  switch ((language ?? '').toLowerCase()) {
    case 'html':
    case 'htm':
    case 'svg':
      return 'html';
    case 'md':
    case 'markdown':
      return 'markdown';
    default:
      return null;
  }
}

/**
 * Page isolée : pas de `allow-same-origin` (aucun accès au renderer, à ses données ni à son stockage), pas de
 * formulaires ni de fenêtres ; le CSP ne laisse passer que du style/script en ligne et des ressources https.
 */
export const HTML_CSP =
  "default-src 'none'; img-src data: blob: https:; media-src data: blob: https:; font-src data: https:; style-src 'unsafe-inline' https:; script-src 'unsafe-inline' https:";

const PAGE_BASE =
  '<style>html{color-scheme:dark light}body{font-family:system-ui,Segoe UI,sans-serif;margin:16px}</style>';

/** Document complet pour l'iframe : le CSP est posé avant tout contenu ; un fragment est encadré. */
export function htmlDocument(code: string, language: string | undefined): string {
  const csp = `<meta http-equiv="Content-Security-Policy" content="${HTML_CSP}">`;
  const isSvg = (language ?? '').toLowerCase() === 'svg' || /^\s*<svg[\s>]/i.test(code);
  if (isSvg)
    return `<!doctype html><html><head>${csp}${PAGE_BASE}</head><body>${code}</body></html>`;
  if (/<html[\s>]/i.test(code) || /<!doctype/i.test(code)) return `${csp}${code}`;
  return `<!doctype html><html><head><meta charset="utf-8">${csp}${PAGE_BASE}</head><body>${code}</body></html>`;
}

/** Valeur qui ne suit le texte qu'une fois celui-ci stable (le streaming ne recharge pas l'aperçu à chaque mot). */
function useSettled<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Adresse de la page servie par le cœur (les scripts de la page fonctionnent malgré le CSP strict de l'app, et
 * rien n'est partagé avec elle). Sans cœur joignable : `null`, l'iframe retombe sur un aperçu statique (srcdoc).
 */
function useArtifactSrc(html: string | null): { src: string | null; failed: boolean } {
  const { client } = useRuntime();
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (html === null) return;
    let off = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (n: number) => {
      client
        .request({ type: 'artifact.put', html })
        .then((r) => {
          if (off) return;
          if (r.command === 'artifact.put' && client.httpBase) {
            setSrc(`${client.httpBase}${r.data.path}`);
            setFailed(false);
          } else setFailed(true);
        })
        .catch(() => {
          // Lien avec le cœur coupé un instant (démarrage, reconnexion) : on réessaie quelques fois.
          if (off) return;
          if (n < 5) timer = setTimeout(() => attempt(n + 1), 1000);
          else setFailed(true);
        });
    };
    attempt(0);
    return () => {
      off = true;
      clearTimeout(timer);
    };
  }, [html, client]);
  return { src, failed };
}

function download(name: string, mime: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const TABS = [
  { id: 'preview', label: 'Aperçu' },
  { id: 'code', label: 'Code' },
] as const;

/** Bloc `html` / `svg` / `markdown` avec onglets Aperçu | Code, copie et enregistrement. */
export const ArtifactBlock = memo(function ArtifactBlock({
  code,
  language,
  kind,
}: {
  code: string;
  language: string | undefined;
  kind: ArtifactKind;
}) {
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const [copied, setCopied] = useState(false);
  const [tall, setTall] = useState(false);
  const settled = useSettled(code, 350);
  const doc = htmlDocument(settled, language);
  const { src, failed } = useArtifactSrc(kind === 'html' && tab === 'preview' ? doc : null);
  const label =
    kind === 'html'
      ? language?.toLowerCase() === 'svg'
        ? 'SVG'
        : 'Page HTML'
      : 'Document Markdown';
  const file =
    kind === 'html'
      ? language?.toLowerCase() === 'svg'
        ? 'image.svg'
        : 'page.html'
      : 'document.md';
  const mime =
    kind === 'html'
      ? language?.toLowerCase() === 'svg'
        ? 'image/svg+xml'
        : 'text/html'
      : 'text/markdown';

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
      className="my-3 overflow-hidden rounded-xl border border-line-strong bg-panel-2 shadow-[0_8px_24px_-14px_rgb(0_0_0/0.8)]"
      data-testid="artifact-block"
      data-kind={kind}
    >
      <div className="flex items-center gap-2 border-b border-line bg-panel px-3 py-1.5">
        <span className="rounded-md bg-accent/15 px-1.5 py-0.5 text-[11px] font-medium text-accent">
          {label}
        </span>
        <div
          role="tablist"
          aria-label="Affichage"
          className="ml-1 flex rounded-lg bg-panel-2 p-0.5"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              data-testid={`artifact-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`rounded-md px-2.5 py-0.5 text-xs transition ${
                tab === t.id ? 'bg-panel-3 text-fg shadow-sm' : 'text-fg-2 hover:text-fg'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        {tab === 'preview' && kind === 'html' && (
          <button
            type="button"
            onClick={() => setTall((v) => !v)}
            className="rounded-md px-2 py-1 text-xs text-fg-2 transition hover:bg-panel-3 hover:text-fg"
          >
            {tall ? 'Réduire' : 'Agrandir'}
          </button>
        )}
        <button
          type="button"
          onClick={() => download(file, mime, code)}
          className="rounded-md px-2 py-1 text-xs text-fg-2 transition hover:bg-panel-3 hover:text-fg"
        >
          Enregistrer
        </button>
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={copied ? 'Copié' : 'Copier le code'}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-2 transition hover:bg-panel-3 hover:text-fg"
        >
          {copied ? <IconCheck /> : <IconCopy />}
          {copied ? 'Copié' : 'Copier'}
        </button>
      </div>
      {tab === 'code' ? (
        <div className="[&>div]:my-0 [&>div]:rounded-none [&>div]:border-0">
          <CodeBlock code={code} language={language} />
        </div>
      ) : kind === 'html' ? (
        <iframe
          title="Aperçu de la page"
          data-testid="artifact-frame"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          // Repli statique seulement si le cœur ne répond pas : avant sa réponse, un `srcDoc` hériterait du CSP
          // de l'app et ses scripts seraient bloqués (erreur en console).
          {...(src ? { src } : failed ? { srcDoc: doc } : {})}
          className={`block w-full resize-y bg-white ${tall ? 'h-[40rem]' : 'h-80'}`}
        />
      ) : (
        <div className="max-h-[40rem] overflow-auto p-5" data-testid="artifact-markdown">
          <Markdown text={settled} />
        </div>
      )}
    </div>
  );
});
