import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  IconCheck,
  IconChevron,
  IconCopy,
  IconFileText,
  IconFlow,
  IconPencil,
  IconTerminal,
  IconTool,
  IconX,
} from '../shell/icons';
import { describeTool, type ToolItem } from './tools';

const KIND_ICON: Record<string, () => ReactNode> = {
  bash: IconTerminal,
  read: IconFileText,
  write: IconPencil,
  edit: IconPencil,
  mcp: IconFlow,
};

/** Bouton de copie avec confirmation visuelle brève. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      aria-label={`Copier : ${label}`}
      title="Copier"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setDone(false), 1400);
        });
      }}
      className="flex size-5 items-center justify-center rounded text-fg-2 opacity-0 transition group-hover/block:opacity-100 hover:bg-panel-3 hover:text-fg focus-visible:opacity-100 pointer-coarse:opacity-100 [&_svg]:size-3"
    >
      {done ? <IconCheck /> : <IconCopy />}
    </button>
  );
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const clip = (s: string, n = 4000) =>
  s.length > n ? `${s.slice(0, n)}\n… (${s.length - n} caractères de plus)` : s;

function Block({
  label,
  children,
  tone,
}: {
  label: string;
  children: string;
  tone?: 'add' | 'del';
}) {
  return (
    <div className="group/block mt-2.5">
      <div className="mb-1 flex h-5 items-center justify-between">
        <span className="text-[10px] font-medium tracking-wider text-fg-muted uppercase">
          {label}
        </span>
        <CopyButton text={children} label={label} />
      </div>
      <pre
        className={`max-h-64 overflow-auto rounded-lg border p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap ${
          tone === 'add'
            ? 'border-ok/25 bg-ok/[0.06] text-fg'
            : tone === 'del'
              ? 'border-danger/25 bg-danger/[0.06] text-fg'
              : 'border-line/70 bg-panel-2 text-fg'
        }`}
      >
        {children}
      </pre>
    </div>
  );
}

/** Carte repliable d'un appel d'outil : en-tête lisible, paramètres et résultat dans le corps. */
export function ToolCard({ item, cwd }: { item: ToolItem; cwd: string }) {
  const [open, setOpen] = useState(false);
  const d = describeTool(item, cwd);
  const running = !item.result;
  const failed = item.result?.isError === true;
  const input = item.input;
  const KindIcon = KIND_ICON[d.kind] ?? IconTool;

  return (
    <div
      className={`overflow-hidden rounded-xl border border-l-2 bg-panel/70 transition-colors hover:bg-panel ${
        failed
          ? 'border-danger/40 border-l-danger'
          : running
            ? 'border-line/70 border-l-accent'
            : 'border-line/70 border-l-line-strong hover:border-line-strong/80'
      }`}
      data-testid="tool-card"
      data-tool={item.name}
      data-open={open}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-9 w-full items-center gap-2 px-3 py-1.5 text-left focus-visible:bg-panel-3/60"
      >
        <span
          className={`text-fg-2 transition-transform [&_svg]:size-3.5 ${open ? 'rotate-90' : ''}`}
        >
          <IconChevron />
        </span>
        <span
          className={`flex size-5 shrink-0 items-center justify-center rounded-md [&_svg]:size-3 ${
            failed ? 'bg-danger/15 text-danger' : 'bg-accent/12 text-accent'
          }`}
        >
          <KindIcon />
        </span>
        {d.server && (
          <span
            className="rounded-md border border-accent/35 bg-accent/10 px-1.5 py-px font-mono text-[10px] font-medium text-accent"
            data-testid="tool-server"
            title="Serveur MCP"
          >
            {d.server}
          </span>
        )}
        <span className="shrink-0 text-xs font-medium text-fg">{d.title}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-fg-2">{d.summary}</span>
        {d.stats && (
          <span className="font-mono text-[11px] tabular-nums" data-testid="tool-stats">
            <span className="text-ok">+{d.stats.added}</span>{' '}
            <span className="text-danger">−{d.stats.removed}</span>
          </span>
        )}
        <span
          role="status"
          aria-label={running ? 'En cours' : failed ? 'Échec' : 'Terminé'}
          className={`flex size-4 shrink-0 items-center justify-center rounded-full [&_svg]:size-2.5 ${
            running
              ? 'thinking-dot bg-accent/20 text-accent'
              : failed
                ? 'bg-danger/15 text-danger'
                : 'bg-ok/15 text-ok'
          }`}
        >
          {running ? (
            <span className="size-1.5 rounded-full bg-accent" />
          ) : failed ? (
            <IconX />
          ) : (
            <IconCheck />
          )}
        </span>
      </button>
      {open && (
        <div className="border-t border-line/70 bg-bg/30 px-3 pb-3">
          {d.kind === 'bash' && (
            <>
              <Block label="Commande">{str(input['command'])}</Block>
              {item.result && (
                <Block label={failed ? 'Erreur' : 'Sortie'}>
                  {clip(item.result.output) || '(aucune sortie)'}
                </Block>
              )}
            </>
          )}
          {d.kind === 'read' && (
            <>
              <Block label="Fichier">{d.filePath ?? ''}</Block>
              {item.result && <Block label="Contenu lu">{clip(item.result.output, 2000)}</Block>}
            </>
          )}
          {d.kind === 'write' && (
            <>
              <Block label="Fichier">{d.filePath ?? ''}</Block>
              <Block label="Contenu écrit" tone="add">
                {clip(str(input['content']), 2000)}
              </Block>
              {item.result && <Block label="Résultat">{clip(item.result.output)}</Block>}
            </>
          )}
          {d.kind === 'edit' && (
            <>
              <Block label="Fichier">{d.filePath ?? ''}</Block>
              {str(input['old_string']) && (
                <Block label="Remplacé" tone="del">
                  {clip(str(input['old_string']), 2000)}
                </Block>
              )}
              {str(input['new_string']) && (
                <Block label="Par" tone="add">
                  {clip(str(input['new_string']), 2000)}
                </Block>
              )}
              {item.result && <Block label="Résultat">{clip(item.result.output)}</Block>}
            </>
          )}
          {(d.kind === 'other' || d.kind === 'todo' || d.kind === 'mcp') && (
            <>
              <Block label="Paramètres">{JSON.stringify(input, null, 2)}</Block>
              {item.result && (
                <Block label={failed ? 'Erreur' : 'Résultat'}>{clip(item.result.output)}</Block>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
