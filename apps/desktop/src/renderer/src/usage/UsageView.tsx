import type { UsageLimit, UsageTotals } from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { useChat, useRuntime } from '../chat/runtime';
import { navigate } from '../router';
import {
  PROVIDER_LABEL,
  allTokens,
  compact,
  limitLevel,
  resetIn,
  usd,
  windowLabel,
} from './usage-logic';

const PERIODS = [
  { days: 1, label: 'Aujourd’hui' },
  { days: 7, label: '7 jours' },
  { days: 30, label: '30 jours' },
  { days: 90, label: '90 jours' },
];

const LEVEL_BAR = { ok: 'bg-ok', warn: 'bg-warn', danger: 'bg-danger' } as const;
const LEVEL_TEXT = { ok: 'text-fg-2', warn: 'text-warn', danger: 'text-danger' } as const;

function LimitRow({ l, now }: { l: UsageLimit; now: number }) {
  const level = limitLevel(l);
  const pct = l.utilization === undefined ? null : Math.round(l.utilization * 100);
  return (
    <li className="py-2.5" data-testid="usage-limit" data-window={l.window} data-level={level}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span>
          {windowLabel(l.window)}
          <span className="ml-2 text-xs text-fg-2">{PROVIDER_LABEL[l.provider]}</span>
        </span>
        <span className={`font-mono text-xs ${LEVEL_TEXT[level]}`}>
          {l.expired ? 'remise à zéro' : pct === null ? '—' : `${pct} %`}
          {!l.expired && l.resetsAt !== undefined && (
            <span className="ml-2 text-fg-2">· {resetIn(l.resetsAt, now)}</span>
          )}
        </span>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel-3"
        role="meter"
        aria-label={windowLabel(l.window)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={l.expired ? 0 : (pct ?? 0)}
      >
        <div
          className={`h-full rounded-full ${LEVEL_BAR[level]}`}
          style={{ width: `${l.expired ? 0 : Math.min(100, pct ?? 0)}%` }}
        />
      </div>
    </li>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel p-3">
      <div className="text-[11px] tracking-wider text-fg-2 uppercase">{label}</div>
      <div className="mt-1 font-mono text-lg">{value}</div>
      {hint && <div className="text-xs text-fg-2">{hint}</div>}
    </div>
  );
}

function Breakdown<T extends UsageTotals>({
  title,
  rows,
  label,
  onOpen,
  testId,
}: {
  title: string;
  rows: T[];
  label: (r: T) => string;
  onOpen?: (r: T) => void;
  testId: string;
}) {
  const max = Math.max(1, ...rows.map(allTokens));
  return (
    <section className="rounded-2xl border border-line bg-panel p-4" data-testid={testId}>
      <h2 className="text-sm font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-fg-2">Rien sur la période.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {rows.map((r, i) => (
            <li key={i}>
              <button
                type="button"
                disabled={!onOpen}
                onClick={() => onOpen?.(r)}
                className="w-full text-left enabled:hover:text-accent"
              >
                <div className="flex justify-between gap-3 text-sm">
                  <span className="truncate">{label(r)}</span>
                  <span className="shrink-0 font-mono text-xs text-fg-2">
                    {compact(allTokens(r))} · {r.turns} tour{r.turns > 1 ? 's' : ''}
                  </span>
                </div>
                <div className="mt-1 h-1 rounded-full bg-panel-3">
                  <div
                    className="h-full rounded-full bg-accent/70"
                    style={{ width: `${(allTokens(r) / max) * 100}%` }}
                  />
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function UsageView() {
  const { usage, controller } = useRuntime();
  const { summary, days, loading, error } = useStore(usage.store);
  const now = useChat((s) => s.now);

  useEffect(() => {
    void usage.refresh();
  }, [usage]);

  const t = summary?.totals;
  const maxDay = Math.max(1, ...(summary?.byDay.map(allTokens) ?? [0]));
  const open = (sessionId: string, kind: 'chat' | 'code') => {
    navigate(kind);
    void (kind === 'chat' ? controller.select(sessionId) : controller.selectCode(sessionId));
  };

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-bg" aria-label="Quotas">
      <div className="mx-auto max-w-3xl p-8">
        <div className="flex items-start justify-between gap-6">
          <div>
            <h1 className="text-lg font-semibold">Quotas</h1>
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-fg-2">
              Consommation de tes abonnements, mesurée à chaque tour d’agent sur cette machine, et
              limites annoncées par Claude. Le coût est l’équivalent API indiqué par le moteur :
              l’abonnement ne le facture pas.
            </p>
          </div>
          <Button variant="ghost" onClick={() => void usage.refresh()} disabled={loading}>
            Actualiser
          </Button>
        </div>

        <div className="mt-5 flex gap-1.5" role="tablist" aria-label="Période">
          {PERIODS.map((p) => (
            <button
              key={p.days}
              type="button"
              role="tab"
              aria-selected={days === p.days}
              data-testid={`usage-period-${p.days}`}
              onClick={() => void usage.refresh(p.days)}
              className={`rounded-lg px-3 py-1.5 text-sm ${days === p.days ? 'bg-panel-3 text-fg' : 'text-fg-2 hover:text-fg'}`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {error && (
          <p className="mt-4 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        <section className="mt-5 rounded-2xl border border-line bg-panel p-4" aria-label="Limites">
          <h2 className="text-sm font-medium">Limites de l’abonnement</h2>
          {summary && summary.limits.length > 0 ? (
            <ul className="divide-y divide-line">
              {summary.limits.map((l) => (
                <LimitRow key={`${l.provider}:${l.window}`} l={l} now={now} />
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-fg-2" data-testid="usage-no-limits">
              Aucune limite connue pour l’instant : Claude les annonce pendant un tour.
            </p>
          )}
        </section>

        {t && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="usage-totals">
            <Stat label="Tokens" value={compact(allTokens(t))} hint={`${t.turns} tours`} />
            <Stat label="Entrée" value={compact(t.inputTokens + t.cacheCreationTokens)} />
            <Stat label="Sortie" value={compact(t.outputTokens)} />
            <Stat label="Cache lu" value={compact(t.cacheReadTokens)} hint={usd(t.costUsd)} />
          </div>
        )}

        {summary && summary.byDay.length > 1 && (
          <section
            className="mt-4 rounded-2xl border border-line bg-panel p-4"
            aria-label="Par jour"
          >
            <h2 className="text-sm font-medium">Par jour</h2>
            <div className="mt-3 flex h-28 items-end gap-[2px]" data-testid="usage-days">
              {summary.byDay.map((d) => (
                <div
                  key={d.day}
                  title={`${d.day} : ${compact(allTokens(d))} tokens, ${d.turns} tours`}
                  className="min-w-0 flex-1 rounded-t bg-accent/70"
                  style={{
                    height: `${Math.max(allTokens(d) > 0 ? 3 : 1, (allTokens(d) / maxDay) * 100)}%`,
                  }}
                />
              ))}
            </div>
            <div className="mt-1 flex justify-between font-mono text-[11px] text-fg-2">
              <span>{summary.byDay[0]!.day}</span>
              <span>{summary.byDay.at(-1)!.day}</span>
            </div>
          </section>
        )}

        {summary && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Breakdown
              title="Par fournisseur"
              testId="usage-providers"
              rows={summary.byProvider}
              label={(r) => PROVIDER_LABEL[r.provider]}
            />
            <Breakdown
              title="Par projet"
              testId="usage-projects"
              rows={summary.byProject}
              label={(r) => r.name}
            />
          </div>
        )}
        {summary && (
          <div className="mt-4">
            <Breakdown
              title="Sessions les plus gourmandes"
              testId="usage-sessions"
              rows={summary.topSessions}
              label={(r) => `${r.kind === 'chat' ? 'Chat' : 'Code'} · ${r.title}`}
              onOpen={(r) => open(r.sessionId, r.kind)}
            />
          </div>
        )}
      </div>
    </main>
  );
}
