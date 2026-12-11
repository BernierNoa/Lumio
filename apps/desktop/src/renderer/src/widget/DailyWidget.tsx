import { WidgetDaily, type WidgetAgent, type WidgetApproval, type WidgetError } from '@lumio/protocol';
import { useCallback, useEffect, useState } from 'react';
import { navigate } from '../router';
import { IconChevron, IconReload } from '../shell/icons';
import { isWeb, webBasePath } from '../host/web-host';

const REFRESH_MS = 5 * 60_000;
const url = () => `${webBasePath()}api/widget/daily`;

const fmtTime = (at: number | null): string =>
  at === null ? '—' : new Date(at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

function Brief({ data }: { data: WidgetDaily['brief'] }) {
  if (!data) return <p className="text-xs text-fg-2">Aucun brief disponible.</p>;
  return (
    <div data-testid="widget-brief">
      <div className="flex items-center gap-2 text-xs text-fg-2">
        <span className="font-medium text-fg">{data.workflowName}</span>
        <span>·</span>
        <span>{fmtTime(data.endedAt ?? data.startedAt)}</span>
        {data.status !== 'success' && <span className="text-warn">({data.status})</span>}
      </div>
      <p className="mt-1 max-h-40 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-fg-2">
        {data.output || 'Aucune sortie.'}
      </p>
    </div>
  );
}

function Approvals({ items }: { items: WidgetApproval[] }) {
  if (items.length === 0) return <p className="text-xs text-fg-2">Aucune validation en attente.</p>;
  return (
    <ul className="space-y-1.5" data-testid="widget-approvals">
      {items.map((a) => (
        <li key={a.runId}>
          <button
            type="button"
            className="w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-left text-xs hover:border-line-strong"
            onClick={() => navigate('workflows')}
          >
            <span className="font-medium text-fg">{a.workflowName}</span>
            <span className="block truncate text-fg-2">{a.prompt}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Agents({ items }: { items: WidgetAgent[] }) {
  if (items.length === 0) return <p className="text-xs text-fg-2">Aucun agent planifié.</p>;
  return (
    <ul className="space-y-1.5" data-testid="widget-agents">
      {items.map((a) => (
        <li
          key={a.id}
          className="flex items-center justify-between gap-3 rounded-lg border border-line bg-panel-2 px-3 py-2 text-xs"
        >
          <span className="truncate font-medium text-fg">{a.name}</span>
          <span className="shrink-0 text-fg-2">
            <span className="font-mono">{a.schedule}</span> · dernier {fmtTime(a.lastRunAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Errors({ items }: { items: WidgetError[] }) {
  if (items.length === 0) return <p className="text-xs text-fg-2">Aucune erreur sur 24 h.</p>;
  return (
    <ul className="space-y-1.5" data-testid="widget-errors">
      {items.slice(0, 5).map((e, i) => (
        <li
          key={`${e.name}-${e.at}-${i}`}
          className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger"
        >
          <span className="font-medium">{e.name}</span>
          <span className="block truncate">{e.message}</span>
          <span className="text-fg-2">{fmtTime(e.at)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Résumé du jour : brief, validations en attente, agents planifiés, erreurs des 24 dernières heures. */
export function DailyWidget() {
  const [data, setData] = useState<WidgetDaily | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);

  const load = useCallback(async () => {
    if (!isWeb()) return; // pas d'API HTTP dans Electron (file://)
    try {
      const r = await fetch(url(), { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) throw new Error(`Le cœur répond ${r.status}`);
      setData(WidgetDaily.parse(await r.json()));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    const timer = setInterval(() => void load(), REFRESH_MS);
    const initial = setTimeout(() => void load(), 0);
    return () => {
      clearInterval(timer);
      clearTimeout(initial);
    };
  }, [load]);

  if (!isWeb()) return null;
  return (
    <section
      aria-label="Résumé du jour"
      data-testid="daily-widget"
      className="border-b border-line bg-panel px-4 py-3"
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="flex items-center gap-1.5 text-sm font-medium"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span aria-hidden className={open ? 'rotate-90' : ''}>
            <IconChevron />
          </span>
          Résumé du jour
        </button>
        {data && <span className="text-xs text-fg-2">{data.date}</span>}
        {error && (
          <span role="alert" className="text-xs text-danger">
            {error}
          </span>
        )}
        <button
          type="button"
          aria-label="Rafraîchir le résumé"
          title="Rafraîchir"
          className="ml-auto text-fg-2 hover:text-fg"
          onClick={() => void load()}
        >
          <IconReload />
        </button>
      </div>
      {open && data && (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div>
            <h2 className="mb-1 text-xs font-medium text-fg-2">Brief</h2>
            <Brief data={data.brief} />
          </div>
          <div>
            <h2 className="mb-1 text-xs font-medium text-fg-2">
              Validations en attente ({data.approvals.length})
            </h2>
            <Approvals items={data.approvals} />
          </div>
          <div>
            <h2 className="mb-1 text-xs font-medium text-fg-2">
              Agents actifs ({data.agents.length})
            </h2>
            <Agents items={data.agents} />
          </div>
          <div>
            <h2 className="mb-1 text-xs font-medium text-fg-2">
              Erreurs sur 24 h ({data.errors.length})
            </h2>
            <Errors items={data.errors} />
          </div>
        </div>
      )}
    </section>
  );
}
