import type { McpImportItem } from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useEffect, useRef, useState } from 'react';
import { useChat, useRuntime } from '../chat/runtime';
import type { ImportPreview } from './mcp-controller';

const DUP_LABEL = {
  name: 'Un serveur du même nom existe déjà',
  identical: 'Déjà présent (identique)',
} as const;

/** Import depuis Claude Code : aperçu avec cases à cocher ; seules les clés `mcpServers` sont lues, valeurs masquées. */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const { mcp } = useRuntime();
  const projects = useChat((s) => s.projects);
  const [source, setSource] = useState<'claude-global' | 'claude-project'>('claude-global');
  const [projectId, setProjectId] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [global, setGlobal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const selectable = (i: McpImportItem) => !i.invalid && !i.duplicate;

  async function read() {
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      const p = await mcp.importPreview(
        source,
        source === 'claude-project' ? projectId : undefined,
      );
      setPreview(p);
      setChecked(new Set(p.items.filter(selectable).map((i) => i.name)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function doImport() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      await mcp.import(preview.previewId, [...checked], global);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const projectList = Object.values(projects);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="imp-title"
        data-testid="import-dialog"
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-line-strong bg-panel lumio-pop p-5 shadow-[var(--shadow-pop)] max-md:max-h-[90dvh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:lumy-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="imp-title" className="text-base font-semibold">
          Importer depuis Claude Code
        </h2>
        <p className="mt-1 text-sm text-fg-2">
          Lecture seule : Lumio n’extrait que la section des serveurs MCP. Aucun autre champ du
          fichier (compte, jetons…) n’est lu. Les valeurs sensibles vont directement dans le
          stockage chiffré et restent masquées.
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-xs text-fg-2" htmlFor="imp-source">
              Source
            </label>
            <select
              id="imp-source"
              ref={first}
              data-testid="import-source"
              value={source}
              onChange={(e) => {
                setSource(e.target.value as typeof source);
                setPreview(null);
              }}
              className="h-9 rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg max-md:h-11 max-md:w-full max-md:text-base"
            >
              <option value="claude-global">~/.claude.json (global)</option>
              <option value="claude-project">.mcp.json d’un projet</option>
            </select>
          </div>
          {source === 'claude-project' && (
            <div>
              <label className="mb-1 block text-xs text-fg-2" htmlFor="imp-project">
                Projet
              </label>
              <select
                id="imp-project"
                data-testid="import-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-9 rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg max-md:h-11 max-md:w-full max-md:text-base"
              >
                <option value="">Choisir…</option>
                {projectList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Button
            variant="ghost"
            onClick={() => void read()}
            disabled={busy || (source === 'claude-project' && !projectId)}
            data-testid="import-read"
          >
            Lire le fichier
          </Button>
        </div>

        {error && (
          <p
            role="alert"
            data-testid="import-error"
            className="mt-3 rounded-lg border border-danger/50 px-3 py-2 text-sm text-danger"
          >
            {error}
          </p>
        )}

        {preview && (
          <div className="mt-4" data-testid="import-preview">
            <p className="text-xs text-fg-2">
              Fichier : <span className="font-mono">{preview.path}</span>
            </p>
            {preview.items.length === 0 ? (
              <p className="mt-3 text-sm text-fg-2">Aucun serveur MCP trouvé dans ce fichier.</p>
            ) : (
              <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
                {preview.items.map((i) => (
                  <li
                    key={i.name}
                    className="flex items-start gap-3 p-3"
                    data-testid="import-item"
                    data-name={i.name}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Importer ${i.name}`}
                      data-testid="import-check"
                      disabled={!selectable(i)}
                      checked={checked.has(i.name)}
                      onChange={(e) =>
                        setChecked((c) => {
                          const n = new Set(c);
                          if (e.target.checked) n.add(i.name);
                          else n.delete(i.name);
                          return n;
                        })
                      }
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">{i.name}</span>
                        <span className="rounded border border-line px-1.5 text-[11px] text-fg-2">
                          {i.transport}
                        </span>
                        {i.duplicate && (
                          <span className="text-xs text-warn">{DUP_LABEL[i.duplicate]}</span>
                        )}
                        {i.invalid && (
                          <span className="text-xs text-danger">Inutilisable : {i.invalid}</span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-xs text-fg-2">
                        {i.transport === 'stdio' ? [i.command, ...i.args].join(' ') : i.url}
                      </p>
                      {[...i.envKeys, ...i.headerKeys].length > 0 && (
                        <p
                          className="mt-0.5 font-mono text-xs text-fg-2"
                          data-testid="import-secrets"
                        >
                          {[...i.envKeys, ...i.headerKeys]
                            .map((k) => `${k} = ••••••••`)
                            .join('  ·  ')}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {preview.source === 'claude-global' ? (
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={global}
                  data-testid="import-global"
                  onChange={(e) => setGlobal(e.target.checked)}
                />
                Activer pour tous les projets (sinon : à activer ensuite par projet)
              </label>
            ) : (
              <p className="mt-3 text-xs text-fg-2">
                Les serveurs seront activés pour ce projet uniquement.
              </p>
            )}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Fermer
          </Button>
          <Button
            onClick={() => void doImport()}
            disabled={busy || !preview || checked.size === 0}
            data-testid="import-submit"
          >
            Importer{' '}
            {checked.size > 0 ? `${checked.size} serveur${checked.size > 1 ? 's' : ''}` : ''}
          </Button>
        </div>
      </div>
    </div>
  );
}
