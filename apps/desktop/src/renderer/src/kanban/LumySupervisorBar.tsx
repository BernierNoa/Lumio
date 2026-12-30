import type { KanbanProviderBudget, KanbanSupervisorState, LumyKanbanSettings } from '@lumio/protocol';
import { useState } from 'react';
import { ProviderLogo } from '../app/BrandLogo';
import { PROVIDER_INFO } from '../app/providers-ui';
import { useLumy } from '../lumy/hooks';
import { LumyOrb } from '../lumy/LumyOrb';
import { LumySwitch } from '../lumy/lumy-shared';
import { IconSettings } from '../shell/icons';

const when = (ts: number) =>
  new Date(ts).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' });

/** Quota restant d'un abonnement, avec le repère de la réserve que Lumy ne franchit pas. */
export function BudgetGauge({
  budget,
  reserve,
}: {
  budget: KanbanProviderBudget;
  reserve: number;
}) {
  const { state, weeklyRemaining: week, sessionRemaining: session } = budget;
  const label =
    state === 'unavailable'
      ? 'indisponible'
      : state === 'unlimited'
        ? 'sans quota'
        : week === null
          ? state === 'reserve'
            ? 'limite atteinte'
            : 'quota inconnu'
          : `${Math.round(week)} %`;
  const detail = [
    week !== null ? `Semaine : ${Math.round(week)} % restants (réserve ${reserve} %)` : null,
    session !== null ? `5 heures : ${Math.round(session)} % restants` : null,
    state === 'unknown' ? 'Quota pas encore annoncé : une seule tâche à la fois' : null,
    budget.resetsAt ? `Remise à zéro ${when(budget.resetsAt)}` : null,
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <div
      data-testid={`kanban-budget-${budget.provider}`}
      data-state={state}
      title={detail || undefined}
      className={`flex items-center gap-2 text-xs ${state === 'unavailable' ? 'text-fg-2/70' : 'text-fg-2'}`}
    >
      <ProviderLogo provider={budget.provider} className="size-3.5" />
      <span className="text-fg">{PROVIDER_INFO[budget.provider].short}</span>
      {week !== null && (
        <span aria-hidden className="relative h-1.5 w-16 overflow-hidden rounded-full bg-panel-3">
          <span
            className={`absolute inset-y-0 left-0 rounded-full ${state === 'reserve' ? 'bg-warn' : 'bg-ok'}`}
            style={{ width: `${Math.min(100, week)}%` }}
          />
          <span className="absolute inset-y-0 w-px bg-fg" style={{ left: `${reserve}%` }} />
        </span>
      )}
      <span className={`tabular-nums ${state === 'reserve' ? 'text-warn' : ''}`}>{label}</span>
    </div>
  );
}

/** Bandeau de Lumy : ce qu'elle fait, ce qu'elle attend, et de quoi la mettre en pause. */
export function LumySupervisorBar({
  config,
  supervisor,
  disabled,
  onToggle,
  onSettings,
}: {
  config: LumyKanbanSettings;
  supervisor: KanbanSupervisorState;
  disabled: boolean;
  onToggle: (enabled: boolean) => void;
  onSettings: () => void;
}) {
  const orbStyle = useLumy((s) => s.snapshot?.profile.orbStyle) ?? 'orb';
  const [journal, setJournal] = useState(false);
  const { decisions } = supervisor;
  return (
    <section
      aria-label="Supervision par Lumy"
      data-testid="kanban-supervisor"
      className="shrink-0 border-b border-line bg-panel/60 px-4 py-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-72 items-center gap-3">
          <LumyOrb
            style={orbStyle}
            status={config.enabled && supervisor.triagingTaskId ? 'working' : 'idle'}
            size="sm"
            showDot={false}
          />
          <p aria-live="polite" data-testid="kanban-supervisor-status" className="text-sm text-fg">
            {config.enabled
              ? supervisor.status
              : 'Lumy est en pause. Active-la : elle cadre tes idées, choisit le modèle et lance les tâches selon tes quotas.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {decisions.length > 0 && (
            <button
              type="button"
              aria-expanded={journal}
              onClick={() => setJournal((v) => !v)}
              data-testid="kanban-journal-toggle"
              className="h-8 rounded-lg px-2.5 text-xs text-fg-2 transition hover:bg-panel-3 hover:text-fg max-md:min-h-10"
            >
              {journal ? 'Masquer le journal' : 'Journal'}
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={onSettings}
            aria-label="Régler la supervision de Lumy"
            title="Réserve de quota, abonnements, fusion automatique"
            data-testid="kanban-supervisor-settings"
            className="flex size-8 items-center justify-center rounded-lg text-fg-2 transition hover:bg-panel-3 hover:text-fg disabled:opacity-40 max-md:size-10"
          >
            <IconSettings />
          </button>
          <LumySwitch
            compact
            checked={config.enabled}
            disabled={disabled}
            onChange={onToggle}
            ariaLabel="Lumy supervise le Kanban"
            testId="kanban-supervisor-toggle"
          />
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1.5">
        {supervisor.budgets.map((b) => (
          <BudgetGauge key={b.provider} budget={b} reserve={config.weeklyReserve} />
        ))}
      </div>
      {journal && (
        <ol
          data-testid="kanban-journal"
          className="mt-2.5 max-h-44 space-y-1 overflow-y-auto border-t border-line/70 pt-2 text-xs"
        >
          {decisions.map((d) => (
            <li key={d.id} className="flex gap-3">
              <time
                dateTime={new Date(d.at).toISOString()}
                className="w-20 shrink-0 text-fg-2 tabular-nums"
              >
                {when(d.at)}
              </time>
              <span className={d.kind === 'problem' ? 'text-danger' : 'text-fg'}>{d.text}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
