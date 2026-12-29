import type {
  OrchestratorRunInfo,
  OrchestratorSessionState,
  OrchestratorTaskInfo,
} from '@lumio/protocol';
import { useMemo, useState } from 'react';
import { PROVIDER_INFO } from '../app/providers-ui';
import { IconChevron, IconSettings, IconStop, IconTrash } from '../shell/icons';

const EMPTY_TASKS: readonly OrchestratorTaskInfo[] = [];
const EMPTY_RUNS: readonly OrchestratorRunInfo[] = [];

const TASK_MARK: Record<OrchestratorTaskInfo['status'], { icon: string; cls: string; label: string }> = {
  pending: { icon: '○', cls: 'text-fg-2', label: 'À faire' },
  in_progress: { icon: '●', cls: 'text-accent', label: 'En cours' },
  review: { icon: '◎', cls: 'text-warn', label: 'En revue' },
  completed: { icon: '✓', cls: 'text-ok', label: 'Terminée' },
  failed: { icon: '✕', cls: 'text-danger', label: 'Échec' },
};

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m${s}s`;
}

function RunCard({
  run,
  onStop,
}: {
  run: OrchestratorRunInfo;
  onStop: (runId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const active = run.status === 'running' || run.status === 'queued';
  const info = PROVIDER_INFO[run.provider];

  return (
    <div
      data-testid={`orchestrator-run-${run.id}`}
      data-status={run.status}
      className={`rounded-xl border text-xs transition ${
        active
          ? 'border-accent/50 bg-panel-2'
          : run.status === 'failed'
            ? 'border-danger/40 bg-panel-2'
            : 'border-line bg-panel-2'
      }`}
    >
      <div className="flex items-start gap-2 px-2.5 py-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-start gap-2 text-left"
        >
          <span className={`mt-0.5 text-fg-2 transition ${open ? 'rotate-90' : ''}`}>
            <IconChevron />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span
                className={`size-2 shrink-0 rounded-full ${
                  active
                    ? 'thinking-dot bg-accent'
                    : run.status === 'completed'
                      ? 'bg-ok'
                      : run.status === 'failed'
                        ? 'bg-danger'
                        : 'bg-fg-2'
                }`}
              />
              <span className="truncate font-medium text-fg">{run.title}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-fg-2">
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className={`size-1.5 rounded-full ${info.dotClass}`} />
                {run.workerLabel}
              </span>
              {run.readOnly && (
                <span className="rounded border border-line px-1 text-[10px]">lecture</span>
              )}
              {active && run.activity ? (
                <span className="truncate font-mono text-[10px] text-accent">{run.activity}</span>
              ) : (
                <>
                  {run.durationMs > 0 && (
                    <span className="font-mono text-[10px]">{fmtDuration(run.durationMs)}</span>
                  )}
                  {(run.inputTokens > 0 || run.outputTokens > 0) && (
                    <span className="font-mono text-[10px]">
                      {fmtTokens(run.inputTokens + run.outputTokens)} tok
                    </span>
                  )}
                  {run.costUsd > 0 && (
                    <span className="font-mono text-[10px] text-code">
                      ${run.costUsd.toFixed(4)}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
        </button>

        {active && (
          <button
            type="button"
            onClick={() => onStop(run.id)}
            aria-label={`Arrêter ${run.title}`}
            title="Arrêter ce sous-agent"
            data-testid={`orchestrator-stop-${run.id}`}
            className="shrink-0 rounded-md p-1 text-danger transition hover:bg-danger/10 max-md:size-10 max-md:flex max-md:items-center max-md:justify-center"
          >
            <IconStop />
          </button>
        )}
      </div>

      {open && (
        <div className="space-y-2 border-t border-line px-2.5 py-2 text-[11px]">
          {run.error && (
            <div className="rounded-lg border border-danger/40 bg-danger/10 px-2 py-1.5 text-danger">
              {run.error}
            </div>
          )}
          {run.filesTouched.length > 0 && (
            <div>
              <div className="text-[10px] tracking-wider text-fg-2 uppercase">Fichiers touchés</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {run.filesTouched.map((f) => (
                  <span
                    key={f}
                    className="rounded bg-panel-3 px-1.5 py-0.5 font-mono text-[10px] text-fg"
                  >
                    {f}
                  </span>
                ))}
              </div>
            </div>
          )}
          {run.tools.length > 0 && (
            <div>
              <div className="text-[10px] tracking-wider text-fg-2 uppercase">
                Outils ({run.tools.length})
              </div>
              <ul className="mt-1 max-h-28 space-y-0.5 overflow-y-auto font-mono text-[10px] text-fg-2">
                {run.tools.map((t, i) => (
                  <li key={`${i}-${t.name}`} className={t.isError ? 'text-danger' : ''}>
                    {t.name}: {t.summary}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <div className="text-[10px] tracking-wider text-fg-2 uppercase">Compte rendu</div>
            <pre className="mt-1 max-h-48 overflow-auto rounded-lg border border-line bg-panel p-2 font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap text-fg">
              {run.report || '(aucune sortie)'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

export interface OrchestratorPanelProps {
  state: OrchestratorSessionState | undefined;
  enabled: boolean;
  activeWorkerCount: number;
  onConfigure: () => void;
  onStopRun: (runId: string) => void;
  onClear: () => void;
}

/** Panneau latéral temps réel du mode Orchestrateur : tâches, sous-agents, coûts par modèle et comptes rendus. */
export function OrchestratorPanel({
  state,
  enabled,
  activeWorkerCount,
  onConfigure,
  onStopRun,
  onClear,
}: OrchestratorPanelProps) {
  const tasks = state?.tasks ?? EMPTY_TASKS;
  const runs = state?.runs ?? EMPTY_RUNS;

  const stats = useMemo(() => {
    let running = 0;
    let totalIn = 0;
    let totalOut = 0;
    let totalCost = 0;
    const byModel = new Map<string, { label: string; provider: OrchestratorRunInfo['provider']; count: number; cost: number }>();
    for (const r of runs) {
      if (r.status === 'running' || r.status === 'queued') running++;
      totalIn += r.inputTokens;
      totalOut += r.outputTokens;
      totalCost += r.costUsd;
      const key = `${r.provider}:${r.model}`;
      const cur = byModel.get(key) ?? {
        label: r.workerLabel,
        provider: r.provider,
        count: 0,
        cost: 0,
      };
      cur.count++;
      cur.cost += r.costUsd;
      byModel.set(key, cur);
    }
    const doneTasks = tasks.filter((t) => t.status === 'completed').length;
    return {
      running,
      totalIn,
      totalOut,
      totalCost,
      doneTasks,
      models: [...byModel.values()],
    };
  }, [tasks, runs]);

  const orderedRuns = useMemo(() => [...runs].reverse(), [runs]);

  return (
    <section
      aria-label="Orchestrateur multi-modèles"
      data-testid="orchestrator-panel"
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`size-2 shrink-0 rounded-full ${
              stats.running > 0 ? 'thinking-dot bg-accent' : enabled ? 'bg-ok' : 'bg-fg-2/50'
            }`}
          />
          <h2 className="truncate text-sm font-semibold text-fg">Orchestrateur</h2>
          {tasks.length > 0 && (
            <span className="font-mono text-xs text-fg-2">
              {stats.doneTasks}/{tasks.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {(tasks.length > 0 || runs.length > 0) && stats.running === 0 && (
            <button
              type="button"
              onClick={onClear}
              title="Effacer l’historique de l’orchestrateur"
              aria-label="Effacer le panneau Orchestrateur"
              data-testid="orchestrator-clear-btn"
              className="rounded-md p-1 text-fg-2 transition hover:bg-panel-3 hover:text-fg [&_svg]:size-3.5 max-md:size-10 max-md:flex max-md:items-center max-md:justify-center"
            >
              <IconTrash />
            </button>
          )}
          <button
            type="button"
            onClick={onConfigure}
            title="Configurer les modèles ouvriers"
            aria-label="Configurer l’orchestrateur"
            data-testid="orchestrator-panel-config-btn"
            className="rounded-md p-1 text-fg-2 transition hover:bg-panel-3 hover:text-fg [&_svg]:size-3.5 max-md:size-10 max-md:flex max-md:items-center max-md:justify-center"
          >
            <IconSettings />
          </button>
        </div>
      </div>

      {runs.length > 0 && (
        <div
          className="border-b border-line bg-panel-2/60 px-3.5 py-2 text-[11px]"
          data-testid="orchestrator-metrics"
        >
          <div className="flex items-center justify-between gap-2 text-fg-2">
            <span>
              {runs.length} sous-agent{runs.length > 1 ? 's' : ''}
              {stats.running > 0 ? ` · ${stats.running} actif${stats.running > 1 ? 's' : ''}` : ''}
            </span>
            <span className="font-mono text-fg">
              {stats.totalCost > 0
                ? `$${stats.totalCost.toFixed(4)}`
                : `${fmtTokens(stats.totalIn + stats.totalOut)} tok`}
            </span>
          </div>
          {stats.models.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {stats.models.map((m) => (
                <span
                  key={`${m.provider}-${m.label}`}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-panel px-1.5 py-0.5 text-[10px] text-fg-2"
                >
                  <span
                    aria-hidden
                    className={`size-1.5 rounded-full ${PROVIDER_INFO[m.provider].dotClass}`}
                  />
                  <span>{m.label}</span>
                  <span className="font-mono text-fg">×{m.count}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
        {tasks.length === 0 && runs.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line p-3 text-xs leading-relaxed text-fg-2">
            {enabled ? (
              <>
                Mode Orchestrateur actif avec{' '}
                <strong className="text-fg">
                  {activeWorkerCount} modèle{activeWorkerCount > 1 ? 's' : ''} ouvrier
                  {activeWorkerCount > 1 ? 's' : ''}
                </strong>
                . Envoie une consigne : l’agent principal découpera le travail, lancera les
                sous-agents en parallèle et analysera leurs comptes rendus ici.
              </>
            ) : (
              'Active le mode Orchestrateur pour déléguer des sous-tâches à plusieurs modèles en parallèle.'
            )}
          </div>
        ) : (
          <>
            {tasks.length > 0 && (
              <div>
                <div className="mb-1.5 px-1 text-[11px] font-medium tracking-wider text-fg-2 uppercase">
                  Plan ({stats.doneTasks}/{tasks.length})
                </div>
                <ul className="space-y-1" data-testid="orchestrator-task-list">
                  {tasks.map((t) => {
                    const m = TASK_MARK[t.status];
                    return (
                      <li
                        key={t.id}
                        data-testid={`orchestrator-task-${t.id}`}
                        data-status={t.status}
                        className="rounded-lg border border-line/70 bg-panel-2 px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex items-start gap-2">
                          <span
                            aria-label={m.label}
                            title={m.label}
                            className={`mt-0.5 w-3.5 shrink-0 text-center font-mono ${m.cls}`}
                          >
                            {m.icon}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div
                              className={
                                t.status === 'completed'
                                  ? 'text-fg-2 line-through'
                                  : 'font-medium text-fg'
                              }
                            >
                              {t.title}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-fg-2">
                              <span className="font-mono">{t.id}</span>
                              {t.workerId && (
                                <span className="rounded bg-panel-3 px-1 py-0 font-mono">
                                  {t.workerId}
                                </span>
                              )}
                              <span>{m.label}</span>
                            </div>
                            {t.note && (
                              <p className="mt-1 text-[11px] text-fg-2 italic">{t.note}</p>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {orderedRuns.length > 0 && (
              <div>
                <div className="mb-1.5 px-1 text-[11px] font-medium tracking-wider text-fg-2 uppercase">
                  Sous-agents ({orderedRuns.length})
                </div>
                <div className="space-y-2" data-testid="orchestrator-run-list">
                  {orderedRuns.map((run) => (
                    <RunCard key={run.id} run={run} onStop={onStopRun} />
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
