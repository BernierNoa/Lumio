import { Button } from '@lumio/ui';
import { useState } from 'react';
import { useChat, useRuntime } from '../chat/runtime';
import { EmptyState } from '../shell/EmptyState';
import { IconPlug, IconPlus } from '../shell/icons';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { ImportDialog } from './ImportDialog';
import { McpForm } from './McpForm';
import { scopeLabel, statusOf, STATUS_LABEL, type McpUiStatus } from './mcp-logic';
import { openMobileDetail, paneClasses, useMobilePane, useOpenDetailOn } from '../shell/mobile';

const DOT: Record<McpUiStatus, string> = {
  connected: 'bg-ok',
  error: 'bg-danger',
  untested: 'bg-fg-2',
  disabled: 'border border-fg-2 bg-transparent',
};

function Detail({ id }: { id: string }) {
  const { mcp } = useRuntime();
  const server = useChat((s) => s.mcp.servers.find((x) => x.id === id));
  const projects = useChat((s) => s.projects);
  const testing = useChat((s) => Boolean(s.mcp.testing[id]));
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!server) return null;
  const status = statusOf(server);
  const names = Object.fromEntries(Object.values(projects).map((p) => [p.id, p.name]));
  const guard = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const bindingOf = (projectId: string) =>
    server.bindings.find((b) => b.projectId === projectId)?.enabled;

  return (
    <div
      className="mx-auto max-w-2xl space-y-5 p-6 max-md:p-4"
      data-testid="mcp-detail"
      data-name={server.name}
    >
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold">{server.name}</h1>
          {server.description && <p className="text-sm text-fg-2">{server.description}</p>}
        </div>
        <span className="rounded border border-line px-2 py-0.5 text-xs text-fg-2">
          {server.transport}
        </span>
      </header>

      <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 text-sm max-md:grid-cols-1 max-md:gap-y-1">
        {server.transport === 'stdio' ? (
          <>
            <dt className="text-fg-2">Commande</dt>
            <dd className="font-mono text-xs break-all">
              {[server.command, ...server.args].join(' ')}
            </dd>
          </>
        ) : (
          <>
            <dt className="text-fg-2">URL</dt>
            <dd className="font-mono text-xs break-all">{server.url}</dd>
          </>
        )}
        {[...server.envKeys, ...server.headerKeys].length > 0 && (
          <>
            <dt className="text-fg-2">{server.transport === 'stdio' ? 'Variables' : 'En-têtes'}</dt>
            <dd className="font-mono text-xs" data-testid="mcp-secret-names">
              {[...server.envKeys, ...server.headerKeys]
                .map((k) => `${k} = ••••••••`)
                .join('  ·  ')}
            </dd>
          </>
        )}
        <dt className="text-fg-2">Portée</dt>
        <dd>{scopeLabel(server, names)}</dd>
      </dl>

      <section aria-label="Activation" className="space-y-2 rounded-xl border border-line p-4">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            data-testid="mcp-enabled"
            checked={server.enabled}
            onChange={(e) => void guard(() => mcp.update(server.id, { enabled: e.target.checked }))}
          />
          Activé (interrupteur général)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            data-testid="mcp-global-toggle"
            checked={server.enabledGlobal}
            onChange={(e) =>
              void guard(() => mcp.update(server.id, { enabledGlobal: e.target.checked }))
            }
          />
          Tous les projets
        </label>
        <div>
          <h3 className="mb-1 text-xs font-medium text-fg-2">Par projet</h3>
          {Object.values(projects).length === 0 && (
            <p className="text-xs text-fg-2">
              Ajoute un projet dans l’onglet Code pour l’activer ici.
            </p>
          )}
          {Object.values(projects).map((p) => {
            const b = bindingOf(p.id);
            return (
              <div
                key={p.id}
                className="flex items-center gap-2 py-0.5 text-sm max-md:flex-wrap max-md:py-1.5"
              >
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <select
                  aria-label={`Activation pour ${p.name}`}
                  data-testid={`mcp-project-${p.name}`}
                  value={b === undefined ? 'inherit' : b ? 'on' : 'off'}
                  onChange={(e) =>
                    void guard(() =>
                      mcp.bind(
                        server.id,
                        p.id,
                        e.target.value === 'inherit' ? null : e.target.value === 'on',
                      ),
                    )
                  }
                  className="h-8 rounded-lg border border-line bg-panel-2 px-2 text-xs text-fg max-md:h-10 max-md:w-full"
                >
                  <option value="inherit">
                    {server.enabledGlobal ? 'Selon la portée (actif)' : 'Selon la portée (inactif)'}
                  </option>
                  <option value="on">Activé</option>
                  <option value="off">Désactivé</option>
                </select>
              </div>
            );
          })}
        </div>
      </section>

      <section
        aria-label="Test de connexion"
        className="space-y-3 rounded-xl border border-line p-4"
      >
        <div className="flex items-center gap-3 max-md:flex-wrap">
          <span className={`size-2.5 rounded-full ${DOT[status]}`} />
          <span className="text-sm" data-testid="mcp-status">
            {STATUS_LABEL[status]}
          </span>
          {server.lastTest && (
            <span className="font-mono text-xs text-fg-2" data-testid="mcp-test-meta">
              {server.lastTest.ms} ms · {new Date(server.lastTest.at).toLocaleTimeString()}
            </span>
          )}
          <Button
            variant="ghost"
            className="ml-auto h-8 px-3 text-xs"
            disabled={testing}
            onClick={() => void mcp.test(server.id)}
            data-testid="mcp-test"
          >
            {testing ? 'Test en cours…' : 'Tester'}
          </Button>
        </div>
        {server.lastTest && !server.lastTest.ok && (
          <p
            role="alert"
            data-testid="mcp-test-error"
            className="rounded-lg border border-danger/50 px-3 py-2 text-sm whitespace-pre-wrap text-danger"
          >
            {server.lastTest.error}
          </p>
        )}
        {server.lastTest?.ok && (
          <div data-testid="mcp-tools">
            <h3 className="mb-1 text-xs font-medium text-fg-2">
              {server.lastTest.tools.length} outil{server.lastTest.tools.length > 1 ? 's' : ''}{' '}
              découvert{server.lastTest.tools.length > 1 ? 's' : ''}
            </h3>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {server.lastTest.tools.map((t) => (
                <li key={t.name} className="px-3 py-1.5" data-testid="mcp-tool">
                  <span className="font-mono text-xs text-accent">{t.name}</span>
                  {t.description && <p className="text-xs text-fg-2">{t.description}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {error && (
        <p
          role="alert"
          className="rounded-lg border border-danger/50 px-3 py-2 text-sm text-danger"
        >
          {error}
        </p>
      )}

      {editing ? (
        <McpForm server={server} onDone={() => setEditing(false)} />
      ) : (
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => setEditing(true)} data-testid="mcp-edit">
            Modifier
          </Button>
          <Button
            variant="ghost"
            className="text-danger"
            onClick={() => setConfirmDelete(true)}
            data-testid="mcp-delete"
          >
            Supprimer
          </Button>
        </div>
      )}
      {confirmDelete && (
        <ConfirmDialog
          title={`Supprimer « ${server.name} » ?`}
          text="Le serveur, ses activations et ses valeurs secrètes enregistrées seront effacés. Les sessions en cours ne sont pas modifiées."
          confirmLabel="Supprimer"
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            void guard(() => mcp.remove(server.id));
          }}
        />
      )}
    </div>
  );
}

/** Onglet MCP : registre central des serveurs, injectés dans les sessions de code selon leur portée. */
export function McpView() {
  const { mcp } = useRuntime();
  const servers = useChat((s) => s.mcp.servers);
  const selectedId = useChat((s) => s.mcp.selectedId);
  const projects = useChat((s) => s.projects);
  const link = useChat((s) => s.link);
  const [importing, setImporting] = useState(false);
  const names = Object.fromEntries(Object.values(projects).map((p) => [p.id, p.name]));
  useOpenDetailOn('tools', selectedId);
  const cls = paneClasses(useMobilePane('tools'));
  const select = (id: string) => {
    openMobileDetail('tools');
    mcp.select(id);
  };

  return (
    <>
      <section
        aria-label="Serveurs MCP"
        className={`flex w-[268px] shrink-0 flex-col border-r border-line/75 bg-panel/80 ${cls.list}`}
      >
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3.5">
          <h2 className="text-[13px] font-semibold tracking-tight whitespace-nowrap text-fg">
            Serveurs MCP
          </h2>
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              disabled={link !== 'open'}
              onClick={() => setImporting(true)}
              data-testid="mcp-import"
              className="h-7 px-2 text-xs max-md:min-h-9"
            >
              Importer
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={link !== 'open'}
              onClick={() => select('new')}
              data-testid="mcp-add"
              className="h-7 gap-1 px-2 text-xs max-md:min-h-9"
            >
              <IconPlus /> Ajouter
            </Button>
          </div>
        </div>
        {servers.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-fg-2" data-testid="mcp-empty">
            Aucun serveur enregistré.
          </p>
        ) : (
          <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2" data-testid="mcp-list">
            {servers.map((s) => {
              const st = statusOf(s);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    data-testid="mcp-item"
                    data-name={s.name}
                    data-status={st}
                    aria-current={selectedId === s.id}
                    onClick={() => select(s.id)}
                    className={`flex w-full flex-col gap-0.5 rounded-[10px] px-2.5 py-2 text-left transition-all max-md:min-h-12 max-md:py-2.5 ${
                      selectedId === s.id
                        ? 'bg-accent/12 text-fg ring-1 ring-inset ring-accent/25'
                        : 'hover:bg-panel-3/65'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className={`size-2 shrink-0 rounded-full ${DOT[st]}`} />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">{s.name}</span>
                      <span className="rounded border border-line px-1.5 text-[11px] text-fg-2">
                        {s.transport}
                      </span>
                    </span>
                    <span className="flex items-center gap-2 pl-4 text-xs text-fg-2">
                      <span>{STATUS_LABEL[st]}</span>
                      {s.lastTest?.ok && (
                        <span data-testid="mcp-tool-count">
                          · {s.lastTest.tools.length} outil{s.lastTest.tools.length > 1 ? 's' : ''}
                        </span>
                      )}
                      <span className="truncate">· {scopeLabel(s, names)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <main
        className={`min-w-0 flex-1 overflow-y-auto bg-bg ${cls.detail}`}
        aria-label="Détail du serveur MCP"
      >
        {selectedId === 'new' ? (
          <div className="mx-auto max-w-2xl p-6 max-md:p-4">
            <h1 className="mb-4 text-lg font-semibold">Ajouter un serveur MCP</h1>
            <McpForm onDone={(saved) => !saved && mcp.select(null)} />
          </div>
        ) : selectedId ? (
          <Detail key={selectedId} id={selectedId} />
        ) : (
          <EmptyState
            icon={<IconPlug />}
            title="Un registre central pour tes MCP"
            text="Ajoute un serveur une seule fois : il sera injecté dans chaque session de code concernée, sans autre configuration."
          />
        )}
      </main>
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </>
  );
}
