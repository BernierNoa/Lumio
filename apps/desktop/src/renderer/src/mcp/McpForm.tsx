import {
  McpServerInput,
  McpServerPatch,
  buildLaunch,
  displayCommand,
  type McpServerInfo,
  type McpTransport,
} from '@lumio/protocol';
import { Button, Input } from '@lumio/ui';
import { useState } from 'react';
import { useRuntime } from '../chat/runtime';
import { StdioConfirm } from './StdioConfirm';

interface Row {
  name: string;
  /** Saisie d'une nouvelle valeur (jamais pré-remplie : les valeurs existantes ne sont pas relisibles). */
  value: string;
  existing: boolean;
  removed: boolean;
}

const labelCls = 'mb-1 block text-xs font-medium text-fg-2';
const areaCls =
  'w-full rounded-lg border border-line bg-panel-2 px-3 py-2 font-mono text-xs text-fg placeholder:text-fg-2 focus-visible:border-accent';

function Pairs({
  title,
  hint,
  rows,
  onChange,
  testId,
  addLabel,
}: {
  title: string;
  hint: string;
  rows: Row[];
  onChange: (rows: Row[]) => void;
  testId: string;
  addLabel: string;
}) {
  const set = (i: number, patch: Partial<Row>) =>
    onChange(rows.map((r, j) => (i === j ? { ...r, ...patch } : r)));
  return (
    <fieldset className="space-y-2">
      <legend className={labelCls}>{title}</legend>
      <p className="text-xs text-fg-2">{hint}</p>
      {rows.map((r, i) => (
        <div
          key={i}
          className={`flex items-center gap-2 ${r.removed ? 'opacity-40' : ''}`}
          data-testid={`${testId}-row`}
        >
          <Input
            aria-label={`${title} : nom`}
            data-testid={`${testId}-name-${i}`}
            value={r.name}
            readOnly={r.existing}
            placeholder="NOM"
            className="w-44 font-mono text-xs"
            onChange={(e) => set(i, { name: e.target.value })}
          />
          <Input
            aria-label={`${title} : valeur`}
            data-testid={`${testId}-value-${i}`}
            type="password"
            autoComplete="off"
            value={r.value}
            disabled={r.removed}
            placeholder={r.existing ? '•••••••• (inchangée — saisis pour remplacer)' : 'valeur'}
            className="font-mono text-xs"
            onChange={(e) => set(i, { value: e.target.value })}
          />
          <button
            type="button"
            className="shrink-0 rounded px-2 py-1 text-xs text-fg-2 hover:text-danger"
            onClick={() =>
              r.existing
                ? set(i, { removed: !r.removed, value: '' })
                : onChange(rows.filter((_, j) => j !== i))
            }
          >
            {r.existing ? (r.removed ? 'Annuler' : 'Retirer') : 'Supprimer'}
          </button>
        </div>
      ))}
      <button
        type="button"
        data-testid={`${testId}-add`}
        className="text-xs text-accent hover:underline"
        onClick={() =>
          onChange([...rows, { name: '', value: '', existing: false, removed: false }])
        }
      >
        + {addLabel}
      </button>
    </fieldset>
  );
}

const rowsOf = (names: string[]): Row[] =>
  names.map((name) => ({ name, value: '', existing: true, removed: false }));

/** Formulaire d'ajout / de modification d'un serveur MCP (validation avec les schémas du protocole). */
export function McpForm({
  server,
  onDone,
}: {
  server?: McpServerInfo;
  onDone: (saved: boolean) => void;
}) {
  const { mcp } = useRuntime();
  const editing = server !== undefined;
  const [name, setName] = useState(server?.name ?? '');
  const [description, setDescription] = useState(server?.description ?? '');
  const [transport, setTransport] = useState<McpTransport>(server?.transport ?? 'stdio');
  const [command, setCommand] = useState(server?.command ?? '');
  const [argsText, setArgsText] = useState((server?.args ?? []).join('\n'));
  const [url, setUrl] = useState(server?.url ?? '');
  const [enabledGlobal, setEnabledGlobal] = useState(server?.enabledGlobal ?? false);
  const [env, setEnv] = useState<Row[]>(rowsOf(server?.envKeys ?? []));
  const [headers, setHeaders] = useState<Row[]>(rowsOf(server?.headerKeys ?? []));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<(() => Promise<void>) | null>(null);

  const args = argsText.split('\n').filter((l) => l.trim() !== '');
  const valuesOf = (rows: Row[]) =>
    Object.fromEntries(
      rows.filter((r) => !r.removed && r.value !== '').map((r) => [r.name.trim(), r.value]),
    );
  const removedOf = (rows: Row[]) => rows.filter((r) => r.existing && r.removed).map((r) => r.name);
  const commandLine = () => displayCommand(buildLaunch(command, args, window.lumio.platform));

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    setError(null);
    if (!editing) {
      const candidate =
        transport === 'stdio'
          ? {
              name: name.trim(),
              description,
              enabled: true,
              enabledGlobal,
              transport,
              command,
              args,
              env: valuesOf(env),
            }
          : {
              name: name.trim(),
              description,
              enabled: true,
              enabledGlobal,
              transport,
              url,
              headers: valuesOf(headers),
            };
      const parsed = McpServerInput.safeParse(candidate);
      if (!parsed.success) {
        const i = parsed.error.issues[0];
        setError(`${i?.path.join('.') || 'Formulaire'} : ${i?.message ?? 'invalide'}`);
        return;
      }
      const go = () => run(() => mcp.add(parsed.data));
      if (transport === 'stdio') setConfirm(() => go);
      else void go();
      return;
    }
    const patch: McpServerPatch = {};
    if (name.trim() !== server.name) patch.name = name.trim();
    if (description !== server.description) patch.description = description;
    if (enabledGlobal !== server.enabledGlobal) patch.enabledGlobal = enabledGlobal;
    let connectionChanged = false;
    if (server.transport === 'stdio') {
      if (command !== (server.command ?? '')) {
        patch.command = command;
        connectionChanged = true;
      }
      if (JSON.stringify(args) !== JSON.stringify(server.args)) {
        patch.args = args;
        connectionChanged = true;
      }
      const vals = valuesOf(env);
      if (Object.keys(vals).length) patch.env = vals;
      if (removedOf(env).length) patch.unsetEnv = removedOf(env);
    } else {
      if (url !== (server.url ?? '')) patch.url = url;
      const vals = valuesOf(headers);
      if (Object.keys(vals).length) patch.headers = vals;
      if (removedOf(headers).length) patch.unsetHeaders = removedOf(headers);
    }
    const parsed = McpServerPatch.safeParse(patch);
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      setError(`${i?.path.join('.') || 'Formulaire'} : ${i?.message ?? 'invalide'}`);
      return;
    }
    if (Object.keys(patch).length === 0) return onDone(false);
    const go = () => run(() => mcp.update(server.id, parsed.data));
    if (connectionChanged) setConfirm(() => go);
    else void go();
  }

  return (
    <form
      className="space-y-4"
      data-testid="mcp-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <div>
          <label className={labelCls} htmlFor="mcp-name">
            Nom (devient le préfixe des outils)
          </label>
          <Input
            id="mcp-name"
            data-testid="mcp-name"
            value={name}
            placeholder="notion"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="mcp-transport">
            Type
          </label>
          <select
            id="mcp-transport"
            data-testid="mcp-transport"
            value={transport}
            disabled={editing}
            onChange={(e) => setTransport(e.target.value as McpTransport)}
            className="h-9 w-full rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg"
          >
            <option value="stdio">stdio (commande locale)</option>
            <option value="http">HTTP streamable</option>
            <option value="sse">SSE</option>
          </select>
        </div>
      </div>
      <div>
        <label className={labelCls} htmlFor="mcp-desc">
          Description
        </label>
        <Input
          id="mcp-desc"
          data-testid="mcp-description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      {transport === 'stdio' ? (
        <>
          <div>
            <label className={labelCls} htmlFor="mcp-command">
              Commande
            </label>
            <Input
              id="mcp-command"
              data-testid="mcp-command"
              className="font-mono text-xs"
              value={command}
              placeholder="npx"
              onChange={(e) => setCommand(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="mcp-args">
              Arguments (un par ligne)
            </label>
            <textarea
              id="mcp-args"
              data-testid="mcp-args"
              rows={3}
              value={argsText}
              placeholder={'-y\n@notionhq/notion-mcp-server'}
              onChange={(e) => setArgsText(e.target.value)}
              className={areaCls}
            />
            <p className="mt-1 text-xs text-warn">
              Les arguments sont enregistrés en clair : n’y mets aucun secret, utilise les variables
              ci-dessous.
            </p>
          </div>
          <Pairs
            title="Variables d’environnement"
            hint="Les valeurs sont chiffrées par le système (safeStorage), jamais affichées de nouveau."
            rows={env}
            onChange={setEnv}
            testId="mcp-env"
            addLabel="Ajouter une variable"
          />
        </>
      ) : (
        <>
          <div>
            <label className={labelCls} htmlFor="mcp-url">
              URL
            </label>
            <Input
              id="mcp-url"
              data-testid="mcp-url"
              className="font-mono text-xs"
              value={url}
              placeholder="https://exemple.com/mcp"
              onChange={(e) => setUrl(e.target.value)}
            />
            <p className="mt-1 text-xs text-warn">
              L’URL est enregistrée en clair : ne mets pas de jeton dedans, utilise un en-tête.
            </p>
          </div>
          <Pairs
            title="En-têtes HTTP"
            hint="Ex. Authorization : Bearer … — valeur chiffrée par le système, jamais affichée de nouveau."
            rows={headers}
            onChange={setHeaders}
            testId="mcp-header"
            addLabel="Ajouter un en-tête"
          />
        </>
      )}

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          data-testid="mcp-global"
          checked={enabledGlobal}
          onChange={(e) => setEnabledGlobal(e.target.checked)}
        />
        Activer pour tous les projets
      </label>

      {error && (
        <p
          role="alert"
          data-testid="mcp-form-error"
          className="rounded-lg border border-danger/50 px-3 py-2 text-sm text-danger"
        >
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy} data-testid="mcp-submit">
          {editing ? 'Enregistrer' : 'Ajouter'}
        </Button>
        <Button type="button" variant="ghost" onClick={() => onDone(false)}>
          Annuler
        </Button>
      </div>
      {confirm && (
        <StdioConfirm
          command={commandLine()}
          onCancel={() => setConfirm(null)}
          onConfirm={() => {
            const go = confirm;
            setConfirm(null);
            void go();
          }}
        />
      )}
    </form>
  );
}
