import { useState } from 'react';
import { IconChevron, IconTool } from '../shell/icons';
import { describeTool, type ToolItem } from './tools';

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
    <div className="mt-2">
      <div className="mb-1 text-[11px] tracking-wider text-fg-2 uppercase">{label}</div>
      <pre
        className={`max-h-64 overflow-auto rounded-lg border border-line p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap ${
          tone === 'add'
            ? 'bg-panel-2 text-code'
            : tone === 'del'
              ? 'bg-panel-2 text-danger'
              : 'bg-panel-2 text-fg'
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

  return (
    <div
      className="rounded-xl border border-line/70 bg-panel/70 transition-colors hover:border-line-strong/80 hover:bg-panel"
      data-testid="tool-card"
      data-tool={item.name}
      data-open={open}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left"
      >
        <span className={`text-fg-2 transition-transform [&_svg]:size-3.5 ${open ? 'rotate-90' : ''}`}>
          <IconChevron />
        </span>
        <span className="text-accent/90 [&_svg]:size-3.5">
          <IconTool />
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
        <span className="text-xs font-medium text-fg">{d.title}</span>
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
          className={`size-1.5 shrink-0 rounded-full ${running ? 'thinking-dot bg-accent' : failed ? 'bg-danger' : 'bg-ok/80'}`}
        />
      </button>
      {open && (
        <div className="border-t border-line/70 px-3 pb-3">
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
