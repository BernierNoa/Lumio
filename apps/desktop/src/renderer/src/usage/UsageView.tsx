import type {
  Provider,
  ProviderRollingUsage,
  ProviderStatus,
  UsageByModel,
  UsageLimit,
  UsageTotals,
} from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { PROVIDER_INFO, availableProviders } from '../app/providers-ui';
import { useChat, useRuntime } from '../chat/runtime';
import { navigate } from '../router';
import {
  ALL_PROVIDERS,
  PROVIDER_LABEL,
  allTokens,
  cacheHitRate,
  compact,
  connectedProviders,
  elapsedLabel,
  limitLevel,
  paceVerdict,
  modelLabel,
  providerLimits,
  relativeAge,
  resetAtLabel,
  resetIn,
  usd,
  windowElapsed,
  windowLabel,
} from './usage-logic';

const PERIODS = [
  { days: 1, label: 'Aujourd’hui' },
  { days: 7, label: '7 jours' },
  { days: 30, label: '30 jours' },
  { days: 90, label: '90 jours' },
];

const LEVEL_BAR = { ok: 'bg-ok', warn: 'bg-warn', danger: 'bg-danger' } as const;
const LEVEL_TEXT = { ok: 'text-fg', warn: 'text-warn', danger: 'text-danger' } as const;

const EMPTY_TOTALS: UsageTotals = {
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  costUsd: 0,
};

const MISSING_LIMIT_HINT: Record<Provider, string> = {
  claude: 'Annoncée par Claude dès qu’un tour s’exécute.',
  codex: 'Lue depuis les sessions Codex locales (~/.codex/sessions).',
  agy: 'Clique sur « Vérifier les quotas » pour interroger agy (/usage).',
  ollama: 'Modèles locaux sans limite d’abonnement.',
  opencode: 'Ajoute ta clé OpenCode Go dans Réglages → Fournisseurs puis vérifie les quotas.',
  deepseek: 'Facturation au jeton chez DeepSeek, sans limite d’abonnement.',
};

function WindowGauge({
  title,
  windowId,
  limit,
  rolling,
  provider,
  now,
}: {
  title: string;
  windowId: 'five_hour' | 'seven_day';
  limit: UsageLimit | null;
  rolling: UsageTotals;
  provider: Provider;
  now: number;
}) {
  const level = limit ? limitLevel(limit) : 'ok';
  const pct = limit?.utilization === undefined ? null : Math.round(limit.utilization * 100);
  const tokens = allTokens(rolling);
  const elapsed = limit && !limit.expired ? windowElapsed(windowId, limit.resetsAt, now) : null;

  return (
    <div
      className="rounded-xl border border-line bg-panel-2/70 p-3"
      data-testid={limit ? 'usage-limit' : `usage-window-empty-${provider}-${windowId}`}
      data-provider={provider}
      data-window={windowId}
      data-level={limit ? level : undefined}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-fg">{title}</span>
        {limit ? (
          <span className={`font-mono text-xs font-semibold ${LEVEL_TEXT[level]}`}>
            {limit.expired ? 'remise à zéro' : pct === null ? '—' : `${pct} %`}
          </span>
        ) : (
          <span className="font-mono text-[11px] text-fg-2">non annoncé</span>
        )}
      </div>

      <div
        className="relative mt-2 h-1.5 rounded-full bg-panel-3"
        role="meter"
        aria-label={`${title} — ${PROVIDER_LABEL[provider]}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={limit && !limit.expired ? (pct ?? 0) : 0}
      >
        <div
          className={`h-full rounded-full transition-all ${limit ? LEVEL_BAR[level] : 'bg-line-strong'}`}
          style={{ width: `${limit && !limit.expired ? Math.min(100, pct ?? 0) : 0}%` }}
        />
        {elapsed !== null && (
          <span
            data-testid="usage-now-marker"
            className="absolute -top-1 h-3.5 w-0.5 rounded bg-fg"
            style={{ left: `${elapsed * 100}%` }}
          />
        )}
      </div>
      {elapsed !== null && (
        <div data-testid="usage-now-label" className="relative mt-1.5 h-4 text-[10px] text-fg-2">
          <span
            className="absolute whitespace-nowrap"
            style={{
              left: `${elapsed * 100}%`,
              transform: `translateX(-${Math.round(elapsed * 100)}%)`,
            }}
          >
            {elapsedLabel(windowId, elapsed)}
          </span>
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-fg-2">
        <span className="font-mono">
          {tokens > 0
            ? `${compact(tokens)} tok · ${rolling.turns} tour${rolling.turns > 1 ? 's' : ''}`
            : '0 tok mesuré'}
        </span>
        {limit && !limit.expired && limit.resetsAt !== undefined ? (
          <span className="font-mono">
            {resetAtLabel(limit.resetsAt, now)} · {resetIn(limit.resetsAt, now)}
          </span>
        ) : !limit && windowId === 'five_hour' ? (
          <span className="truncate">{MISSING_LIMIT_HINT[provider]}</span>
        ) : null}
      </div>
    </div>
  );
}

function CliQuotaCard({
  provider,
  status,
  limits,
  rolling,
  now,
}: {
  provider: Provider;
  status: ProviderStatus | undefined;
  limits: readonly UsageLimit[];
  rolling: ProviderRollingUsage | undefined;
  now: number;
}) {
  const info = PROVIDER_INFO[provider];
  const { fiveHour, sevenDay, extra } = providerLimits(limits, provider);
  const latestUpdate = [fiveHour, sevenDay, ...extra].reduce<number>(
    (acc, l) => (l && l.updatedAt > acc ? l.updatedAt : acc),
    0,
  );
  const connected = status?.state === 'ok';

  return (
    <article
      className="flex flex-col rounded-2xl border border-line bg-panel p-4"
      data-testid={`usage-cli-card-${provider}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${info.dotClass}`} />
          <h3 className="truncate text-sm font-semibold text-fg">{info.name}</h3>
          {status?.version && (
            <span className="font-mono text-[11px] text-fg-2">v{status.version}</span>
          )}
        </div>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
            connected ? 'border-ok/35 bg-ok/10 text-ok' : 'border-line bg-panel-2 text-fg-2'
          }`}
        >
          {connected ? 'Connecté' : status ? 'Hors ligne' : 'Détecté'}
        </span>
      </div>

      <div className="mt-3 space-y-2.5">
        <WindowGauge
          title="Fenêtre 5 heures"
          windowId="five_hour"
          limit={fiveHour}
          rolling={rolling?.fiveHour ?? EMPTY_TOTALS}
          provider={provider}
          now={now}
        />
        <WindowGauge
          title="Hebdomadaire (7 j)"
          windowId="seven_day"
          limit={sevenDay}
          rolling={rolling?.sevenDay ?? EMPTY_TOTALS}
          provider={provider}
          now={now}
        />
      </div>

      {extra.length > 0 && (
        <ul className="mt-2.5 divide-y divide-line border-t border-line pt-1.5">
          {extra.map((l) => {
            const level = limitLevel(l);
            const pct = l.utilization === undefined ? null : Math.round(l.utilization * 100);
            return (
              <li
                key={l.window}
                className="flex items-center justify-between gap-2 py-1.5 text-xs"
                data-testid="usage-limit"
                data-provider={provider}
                data-window={l.window}
                data-level={level}
              >
                <span className="truncate text-fg-2">{l.label ?? windowLabel(l.window)}</span>
                <span className={`shrink-0 font-mono ${LEVEL_TEXT[level]}`}>
                  {l.expired ? 'remise à zéro' : pct === null ? '—' : `${pct} %`}
                  {!l.expired && l.resetsAt !== undefined && (
                    <span className="ml-1.5 text-fg-2">· {resetIn(l.resetsAt, now)}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {latestUpdate > 0 && (
        <div className="mt-2.5 text-[11px] text-fg-2">
          Mis à jour {relativeAge(latestUpdate, now)}
        </div>
      )}
    </article>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line/80 bg-panel/80 p-3.5 shadow-[var(--shadow-card)]">
      <div className="text-[10px] font-medium tracking-wider text-fg-2 uppercase">{label}</div>
      <div className="mt-1 font-mono text-xl font-semibold tracking-tight tabular-nums">
        {value}
      </div>
      {hint && <div className="mt-0.5 text-xs text-fg-2">{hint}</div>}
    </div>
  );
}

function TokenMetricsRow({ t }: { t: UsageTotals }) {
  return (
    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] text-fg-2">
      <span>Entrée {compact(t.inputTokens + t.cacheCreationTokens)}</span>
      <span>Sortie {compact(t.outputTokens)}</span>
      <span>Cache {compact(t.cacheReadTokens)}</span>
      {t.costUsd > 0 && <span>{usd(t.costUsd)}</span>}
    </div>
  );
}

function ProviderBreakdown({
  rows,
  providers,
  activeProvider,
  onSelectProvider,
}: {
  rows: Array<UsageTotals & { provider: Provider }>;
  providers: readonly Provider[];
  activeProvider: Provider | null;
  onSelectProvider: (p: Provider | null) => void;
}) {
  const byMap = new Map(rows.map((r) => [r.provider, r]));
  const items = providers
    .map((p) => byMap.get(p) ?? { ...EMPTY_TOTALS, provider: p })
    .sort((a, b) => allTokens(b) - allTokens(a) || b.turns - a.turns);
  const max = Math.max(1, ...items.map(allTokens));
  const hasAny = rows.length > 0;

  return (
    <section className="rounded-2xl border border-line bg-panel p-4" data-testid="usage-providers">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">Détail par CLI</h2>
        {activeProvider && (
          <button
            type="button"
            onClick={() => onSelectProvider(null)}
            className="text-xs text-accent hover:underline"
          >
            Tout afficher
          </button>
        )}
      </div>
      {!hasAny ? (
        <p className="mt-2 text-sm text-fg-2">Aucune consommation enregistrée sur la période.</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {items.map((r) => {
            const total = allTokens(r);
            const selected = activeProvider === r.provider;
            const info = PROVIDER_INFO[r.provider];
            return (
              <li key={r.provider}>
                <button
                  type="button"
                  onClick={() => onSelectProvider(selected ? null : r.provider)}
                  aria-pressed={selected}
                  className={`w-full rounded-xl border p-2.5 text-left transition ${
                    selected
                      ? 'border-accent bg-panel-3'
                      : 'border-line/70 bg-panel-2/50 hover:border-line-strong hover:bg-panel-3/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-2 font-medium text-fg">
                      <span
                        aria-hidden
                        className={`size-2 shrink-0 rounded-full ${info.dotClass}`}
                      />
                      <span className="truncate">{PROVIDER_LABEL[r.provider]}</span>
                    </span>
                    <span className="shrink-0 font-mono text-xs text-fg">
                      {compact(total)} · {r.turns} tour{r.turns > 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel-3">
                    <div
                      className="h-full rounded-full bg-accent/80"
                      style={{ width: `${total > 0 ? Math.max(2, (total / max) * 100) : 0}%` }}
                    />
                  </div>
                  <TokenMetricsRow t={r} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ModelBreakdown({
  rows,
  providers,
}: {
  rows: readonly UsageByModel[];
  providers: readonly ProviderStatus[];
}) {
  const max = Math.max(1, ...rows.map(allTokens));
  return (
    <section className="rounded-2xl border border-line bg-panel p-4" data-testid="usage-models">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">Détail par modèle</h2>
        <span className="text-xs text-fg-2">
          {rows.length} modèle{rows.length > 1 ? 's' : ''}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-fg-2">Rien sur la période.</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {rows.map((r) => {
            const total = allTokens(r);
            const info = PROVIDER_INFO[r.provider];
            const name = modelLabel(r.provider, r.model, providers);
            return (
              <li
                key={`${r.provider}:${r.model ?? 'default'}`}
                className="rounded-xl border border-line/70 bg-panel-2/50 p-2.5"
                data-testid="usage-model-row"
              >
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span aria-hidden className={`size-2 shrink-0 rounded-full ${info.dotClass}`} />
                    <span className="truncate font-medium text-fg">{name}</span>
                    <span className="shrink-0 rounded bg-panel-3 px-1.5 py-px text-[10px] text-fg-2">
                      {info.short}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-xs text-fg">
                    {compact(total)} · {r.turns} tour{r.turns > 1 ? 's' : ''}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-panel-3">
                  <div
                    className="h-full rounded-full bg-accent/80"
                    style={{ width: `${total > 0 ? Math.max(2, (total / max) * 100) : 0}%` }}
                  />
                </div>
                <TokenMetricsRow t={r} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Breakdown<T extends UsageTotals>({
  title,
  rows,
  label,
  sublabel,
  onOpen,
  testId,
}: {
  title: string;
  rows: T[];
  label: (r: T) => string;
  sublabel?: (r: T) => string | null;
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
        <ul className="mt-2.5 space-y-2">
          {rows.map((r, i) => {
            const sub = sublabel?.(r);
            return (
              <li key={i}>
                <button
                  type="button"
                  disabled={!onOpen}
                  onClick={() => onOpen?.(r)}
                  className="w-full text-left enabled:hover:text-accent max-md:py-2"
                >
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="truncate">
                      {label(r)}
                      {sub && <span className="ml-2 text-xs text-fg-2">{sub}</span>}
                    </span>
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
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function UsageView() {
  const { usage, app, controller } = useRuntime();
  const { summary, days, provider, loading, probing, error } = useStore(usage.store);
  const now = useChat((s) => s.now);
  const providers = useChat((s) => s.providers);

  // À l'ouverture : relit l'état des CLI et sonde leurs quotas (sans attendre un clic).
  useEffect(() => {
    void app.checkProviders();
    void usage.refresh(undefined, undefined, { probe: true });
  }, [usage, app]);

  const t = summary?.totals;
  const maxDay = Math.max(1, ...(summary?.byDay.map(allTokens) ?? [0]));
  const open = (sessionId: string, kind: 'chat' | 'code') => {
    navigate(kind);
    void (kind === 'chat' ? controller.select(sessionId) : controller.selectCode(sessionId));
  };

  const activeClis = connectedProviders(
    providers,
    summary?.limits ?? [],
    summary?.byProvider ?? [],
  );
  const disconnectedClis = providers.filter(
    (p) =>
      ALL_PROVIDERS.includes(p.provider) && p.state !== 'ok' && !activeClis.includes(p.provider),
  );
  const hasOllama =
    availableProviders(providers).includes('ollama') ||
    (summary?.byProvider.some((r) => r.provider === 'ollama') ?? false);
  const hasDeepseek =
    providers.some((p) => p.provider === 'deepseek' && p.state === 'ok') ||
    (summary?.byProvider.some((r) => r.provider === 'deepseek') ?? false);
  const breakdownProviders: Provider[] = [
    ...ALL_PROVIDERS,
    ...(hasDeepseek ? (['deepseek'] as const) : []),
    ...(hasOllama ? (['ollama'] as const) : []),
  ];
  const rollingMap = new Map((summary?.rollingByProvider ?? []).map((r) => [r.provider, r]));
  const statusMap = new Map(providers.map((p) => [p.provider, p]));
  const cacheRate = t ? cacheHitRate(t) : null;
  const pace = paceVerdict(summary?.limits ?? [], now);

  const gridCols =
    activeClis.length === 1
      ? 'grid-cols-1'
      : activeClis.length === 2 || activeClis.length === 4
        ? 'grid-cols-1 md:grid-cols-2'
        : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3';

  return (
    <main className="min-w-0 flex-1 overflow-y-auto bg-bg" aria-label="Quotas">
      <div className="mx-auto max-w-5xl p-8 max-md:p-4">
        {pace && (
          <p
            data-testid="usage-pace"
            data-level={pace.level}
            className={`mb-5 border-b border-line pb-3 text-sm font-semibold ${LEVEL_TEXT[pace.level]}`}
          >
            {pace.text}
          </p>
        )}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold">Quotas et consommation</h1>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-fg-2">
              Suivi des limites 5 heures et hebdomadaire de tous tes CLI connectés, et détail des
              tokens consommés par fournisseur et par modèle. Le coût affiché est l’équivalent API
              indicatif : tes abonnements ne facturent pas au token.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              data-testid="usage-probe"
              onClick={() => {
                void app.checkProviders(true);
                void usage.refresh(days, provider, { probe: true });
              }}
              disabled={loading || probing}
            >
              {probing ? 'Vérification…' : 'Vérifier les quotas'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-testid="usage-refresh"
              onClick={() => void usage.refresh()}
              disabled={loading}
            >
              Actualiser
            </Button>
          </div>
        </div>

        {error && (
          <p className="mt-4 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        {/* Quotas 5 h et hebdomadaire par CLI connecté */}
        <section className="mt-6" aria-label="Limites" data-testid="usage-cli-quotas">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-medium text-fg">
              Limites 5 heures &amp; hebdomadaire — CLI connectés
            </h2>
            <span className="text-xs text-fg-2">
              {activeClis.length} CLI actif{activeClis.length > 1 ? 's' : ''}
            </span>
          </div>

          <div className={`grid gap-3 ${gridCols}`}>
            {activeClis.map((p) => (
              <CliQuotaCard
                key={p}
                provider={p}
                status={statusMap.get(p)}
                limits={summary?.limits ?? []}
                rolling={rollingMap.get(p)}
                now={now}
              />
            ))}
          </div>

          {summary && summary.limits.length === 0 && (
            <p className="mt-2.5 text-xs text-fg-2" data-testid="usage-no-limits">
              Aucune limite officielle reçue pour l’instant : Claude les annonce pendant un tour,
              Codex dans ses sessions locales, Antigravity et OpenCode Go via « Vérifier les quotas
              ».
            </p>
          )}

          {disconnectedClis.length > 0 && (
            <div
              className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-line/70 bg-panel/60 px-3.5 py-2 text-xs text-fg-2"
              data-testid="usage-disconnected-clis"
            >
              <span>CLI non connectés :</span>
              {disconnectedClis.map((p) => (
                <span key={p.provider} className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className={`size-1.5 rounded-full ${PROVIDER_INFO[p.provider].dotClass} opacity-50`}
                  />
                  <span>{PROVIDER_INFO[p.provider].name}</span>
                  <code className="rounded bg-panel-2 px-1 py-px font-mono text-[10px]">
                    {p.loginCommand}
                  </code>
                </span>
              ))}
            </div>
          )}
        </section>

        {/* Barre de filtres : Période + CLI */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-5">
          <div
            className="inline-flex flex-wrap gap-0.5 rounded-lg border border-line/70 bg-panel-2/90 p-0.5 max-md:flex max-md:w-full max-md:flex-nowrap max-md:overflow-x-auto no-scrollbar"
            role="tablist"
            aria-label="Période"
          >
            {PERIODS.map((p) => (
              <button
                key={p.days}
                type="button"
                role="tab"
                aria-selected={days === p.days}
                data-testid={`usage-period-${p.days}`}
                onClick={() => void usage.refresh(p.days, provider)}
                className={`rounded-md px-2.5 py-1 max-md:min-h-10 max-md:shrink-0 max-md:px-3 max-md:whitespace-nowrap text-xs font-medium transition-colors ${
                  days === p.days ? 'bg-panel-3 text-fg shadow-xs' : 'text-fg-2 hover:text-fg'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div
            className="inline-flex flex-wrap gap-0.5 rounded-lg border border-line/70 bg-panel-2/90 p-0.5 max-md:flex max-md:w-full max-md:flex-nowrap max-md:overflow-x-auto no-scrollbar"
            role="tablist"
            aria-label="Filtrer par CLI"
          >
            <button
              type="button"
              role="tab"
              aria-selected={provider === null}
              data-testid="usage-filter-all"
              onClick={() => void usage.refresh(days, null)}
              className={`rounded-md px-2.5 py-1 max-md:min-h-10 max-md:shrink-0 max-md:px-3 max-md:whitespace-nowrap text-xs font-medium transition-colors ${
                provider === null ? 'bg-panel-3 text-fg shadow-xs' : 'text-fg-2 hover:text-fg'
              }`}
            >
              Tous les CLI
            </button>
            {breakdownProviders.map((p) => (
              <button
                key={p}
                type="button"
                role="tab"
                aria-selected={provider === p}
                data-testid={`usage-filter-${p}`}
                onClick={() => void usage.refresh(days, p)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 max-md:min-h-10 max-md:shrink-0 max-md:px-3 max-md:whitespace-nowrap text-xs font-medium transition-colors ${
                  provider === p ? 'bg-panel-3 text-fg shadow-xs' : 'text-fg-2 hover:text-fg'
                }`}
              >
                <span
                  aria-hidden
                  className={`size-1.5 rounded-full ${PROVIDER_INFO[p].dotClass}`}
                />
                {PROVIDER_INFO[p].short}
              </button>
            ))}
          </div>
        </div>

        {/* Totaux de la période */}
        {t && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="usage-totals">
            <Stat label="Tokens" value={compact(allTokens(t))} hint={`${t.turns} tours`} />
            <Stat
              label="Entrée"
              value={compact(t.inputTokens + t.cacheCreationTokens)}
              hint={
                t.cacheCreationTokens > 0
                  ? `dont ${compact(t.cacheCreationTokens)} cache écrit`
                  : undefined
              }
            />
            <Stat label="Sortie" value={compact(t.outputTokens)} />
            <Stat
              label="Cache lu"
              value={compact(t.cacheReadTokens)}
              hint={`${cacheRate !== null ? `${cacheRate} % · ` : ''}${usd(t.costUsd)}`}
            />
          </div>
        )}

        {/* Évolution quotidienne (1 seul <div> par jour dans usage-days) */}
        {summary && summary.byDay.length > 1 && (
          <section
            className="mt-4 rounded-2xl border border-line bg-panel p-4"
            aria-label="Par jour"
          >
            <h2 className="text-sm font-medium">
              Par jour{provider ? ` — ${PROVIDER_LABEL[provider]}` : ''}
            </h2>
            <div className="mt-3 flex h-28 items-end gap-[2px]" data-testid="usage-days">
              {summary.byDay.map((d) => (
                <div
                  key={d.day}
                  title={`${d.day} : ${compact(allTokens(d))} tokens (entrée ${compact(d.inputTokens + d.cacheCreationTokens)}, sortie ${compact(d.outputTokens)}, cache ${compact(d.cacheReadTokens)}), ${d.turns} tours`}
                  className="min-w-0 flex-1 rounded-t bg-accent/70 transition-colors hover:bg-accent"
                  style={{
                    height: `${Math.max(allTokens(d) > 0 ? 3 : 1, (allTokens(d) / maxDay) * 100)}%`,
                  }}
                />
              ))}
            </div>
            <div className="mt-1 flex justify-between font-mono text-[11px] text-fg-2">
              <span>{summary.byDay[0]?.day}</span>
              <span>{summary.byDay.at(-1)?.day}</span>
            </div>
          </section>
        )}

        {/* Détails complets : par CLI et par modèle */}
        {summary && (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <ProviderBreakdown
              rows={summary.byProvider}
              providers={breakdownProviders}
              activeProvider={provider}
              onSelectProvider={(p) => void usage.refresh(days, p)}
            />
            <ModelBreakdown rows={summary.byModel} providers={providers} />
          </div>
        )}

        {/* Par projet et sessions les plus gourmandes */}
        {summary && (
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Breakdown
              title="Par projet"
              testId="usage-projects"
              rows={summary.byProject}
              label={(r) => r.name}
            />
            <Breakdown
              title="Sessions les plus gourmandes"
              testId="usage-sessions"
              rows={summary.topSessions}
              label={(r) => `${r.kind === 'chat' ? 'Chat' : 'Code'} · ${r.title}`}
              sublabel={(r) =>
                `${PROVIDER_INFO[r.provider].short}${r.model ? ` · ${modelLabel(r.provider, r.model, providers)}` : ''}`
              }
              onOpen={(r) => open(r.sessionId, r.kind)}
            />
          </div>
        )}
      </div>
    </main>
  );
}
