import type { LumyLiveSource, LumyStageSummary } from '@lumio/protocol';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRuntime } from '../chat/runtime';
import {
  IconChat,
  IconClose,
  IconGauge,
  IconKanban,
  IconMonitor,
  IconServer,
} from '../shell/icons';
import { errText } from './lumy-shared';

const LIVE_SOURCES: ReadonlyArray<{
  source: LumyLiveSource;
  label: string;
  icon: ReactNode;
}> = [
  { source: 'system', label: 'Système', icon: <IconMonitor /> },
  { source: 'sessions', label: 'Sessions', icon: <IconChat /> },
  { source: 'usage', label: 'Consommation', icon: <IconGauge /> },
  { source: 'quotas', label: 'Quotas', icon: <IconServer /> },
  { source: 'kanban', label: 'Kanban', icon: <IconKanban /> },
];

const KIND_LABEL: Record<LumyStageSummary['kind'], string> = {
  html: 'Animation en direct',
  diagram: 'Schéma holographique',
  telemetry: 'Télémétrie HUD',
  metrics: 'Indicateurs',
  timeline: 'Séquence',
  spotlight: 'Explication visuelle',
  code: 'Code en direct',
};

function formatStageTime(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const date = new Date(ts);
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (hours < 24 * 7) return `${day}/${month} ${hh}:${mm}`;
  return `${day}/${month}/${date.getFullYear()}`;
}

/** Menu des projections Lumy : sources en direct et historique récent. */
export function LumyStageMenu({
  currentId,
  onError,
}: {
  currentId: string | null;
  onError: (message: string) => void;
}) {
  const { lumy } = useRuntime();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [stages, setStages] = useState<LumyStageSummary[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const requestSeq = useRef(0);

  const loadHistory = useCallback(() => {
    const seq = ++requestSeq.current;
    setLoading(true);
    lumy
      .stageHistory()
      .then((list) => {
        if (seq !== requestSeq.current) return;
        setStages(list);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (seq !== requestSeq.current) return;
        setStages([]);
        setLoading(false);
        onError(errText(e));
      });
  }, [lumy, onError]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    loadHistory();
  };

  const runOpen = (fn: () => Promise<unknown>) => {
    void fn()
      .then(() => {
        setOpen(false);
        buttonRef.current?.focus();
      })
      .catch((e: unknown) => onError(errText(e)));
  };

  const forget = (item: LumyStageSummary) => {
    void lumy
      .forgetStage(item.id)
      .then(() => setStages((prev) => prev.filter((s) => s.id !== item.id)))
      .catch((e: unknown) => onError(errText(e)));
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-label="Projections"
        title="Projections en direct et historique"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="lumy-stage-menu-button"
        onClick={toggle}
        className={`grid size-8 place-items-center rounded-full transition [&_svg]:size-4 max-md:size-10 pointer-coarse:size-10 ${
          open ? 'bg-accent/18 text-accent' : 'text-fg-2 hover:bg-panel-3 hover:text-fg'
        }`}
      >
        <IconMonitor />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Projections"
          data-testid="lumy-stage-menu"
          className="lumio-pop absolute top-10 right-0 z-50 w-72 rounded-2xl border border-line-strong bg-panel p-2 shadow-[var(--shadow-pop)] max-md:w-[calc(100vw-1.5rem)] max-md:max-w-72"
        >
          <div className="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-[0.06em] text-fg-muted uppercase">
            En direct
          </div>
          <div className="grid grid-cols-2 gap-1">
            {LIVE_SOURCES.map(({ source, label, icon }) => (
              <button
                key={source}
                type="button"
                role="menuitem"
                data-testid={`lumy-stage-live-${source}`}
                onClick={() => runOpen(() => lumy.openLiveStage({ source }))}
                className="flex h-8 items-center gap-2 rounded-lg px-2 text-left text-xs text-fg-2 transition hover:bg-panel-3 hover:text-fg max-md:min-h-11 [&_svg]:size-3.5 [&_svg]:shrink-0"
              >
                {icon}
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>

          <div className="my-1.5 h-px bg-line" />
          <div className="px-2 pb-1 text-[11px] font-semibold tracking-[0.06em] text-fg-muted uppercase">
            Récentes
          </div>

          {loading ? (
            <div className="px-2 py-2 text-xs text-fg-2">Chargement…</div>
          ) : stages.length === 0 ? (
            <div className="px-2 py-2 text-xs text-fg-2">Aucune projection récente</div>
          ) : (
            <ul className="max-h-64 space-y-1 overflow-y-auto">
              {stages.map((item) => {
                const active = item.id === currentId;
                return (
                  <li key={item.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      role="menuitem"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => runOpen(() => lumy.restoreStage(item.id))}
                      className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left transition ${
                        active ? 'bg-accent/12 text-fg' : 'text-fg-2 hover:bg-panel-3 hover:text-fg'
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-fg">
                          {item.title}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-fg-muted">
                          <span className="truncate">{KIND_LABEL[item.kind]}</span>
                          <span aria-hidden>·</span>
                          <span className="shrink-0">{formatStageTime(item.updatedAt)}</span>
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Supprimer « ${item.title} »`}
                      title="Retirer de l’historique"
                      onClick={() => forget(item)}
                      className="grid size-7 shrink-0 place-items-center rounded-lg text-fg-muted transition hover:bg-danger/12 hover:text-danger max-md:size-10 [&_svg]:size-3.5"
                    >
                      <IconClose />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
