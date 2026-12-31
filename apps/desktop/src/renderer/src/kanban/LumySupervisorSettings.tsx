import type { LumyKanbanSettings, ProjectInfo, Provider } from '@lumio/protocol';
import { useState } from 'react';
import { ProviderLogo } from '../app/BrandLogo';
import { PROVIDER_INFO } from '../app/providers-ui';
import { LumySwitch } from '../lumy/lumy-shared';
import { IconClose } from '../shell/icons';

const chip = (on: boolean) =>
  `inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition max-md:min-h-10 ${
    on
      ? 'border-accent bg-accent/15 text-accent'
      : 'border-line bg-panel-2 text-fg-2 hover:text-fg'
  }`;

function ReserveSlider({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  // Valeur locale pendant le geste : enregistrée au relâchement, pas à chaque cran.
  const [draft, setDraft] = useState(value);
  const commit = () => {
    if (draft !== value) onChange(draft);
  };
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <label htmlFor={id} className="font-medium text-fg">
          {label}
        </label>
        <output htmlFor={id} className="text-fg-2 tabular-nums">
          {draft} %
        </output>
      </div>
      <input
        id={id}
        data-testid={id}
        type="range"
        min={0}
        max={90}
        step={5}
        value={draft}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="mt-1.5 w-full accent-accent max-md:min-h-10"
      />
    </div>
  );
}

/** Réglages du superviseur ; chaque changement s'applique tout de suite. */
export function LumySupervisorSettings({
  config,
  candidates,
  projects,
  onChange,
  onClose,
}: {
  config: LumyKanbanSettings;
  candidates: readonly Provider[];
  projects: readonly ProjectInfo[];
  onChange: (patch: Partial<LumyKanbanSettings>) => void;
  onClose: () => void;
}) {
  // Un abonnement déjà choisi reste affiché même déconnecté, pour pouvoir le retirer.
  const listed = [...new Set([...config.providers, ...candidates])];
  const toggle = <T,>(list: readonly T[], item: T): T[] =>
    list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kanban-lumy-title"
        data-testid="kanban-supervisor-modal"
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line-strong bg-panel p-5 shadow-[var(--shadow-pop)] lumio-pop max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:lumy-sheet"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="kanban-lumy-title" className="text-base font-semibold text-fg">
            Supervision par Lumy
          </h2>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-md p-1 text-fg-2 hover:bg-panel-3 hover:text-fg max-md:p-3"
          >
            <IconClose />
          </button>
        </div>

        <div className="mt-4 space-y-5">
          <div className="space-y-3">
            <p className="text-xs leading-relaxed text-fg-2">
              Quota que Lumy te laisse. À ce niveau sur tous les abonnements, elle ne lance plus rien
              de nouveau ; les tâches en cours se terminent.
            </p>
            <ReserveSlider
              id="kanban-weekly-reserve"
              label="Réserve sur la semaine"
              value={config.weeklyReserve}
              onChange={(weeklyReserve) => onChange({ weeklyReserve })}
            />
            <ReserveSlider
              id="kanban-session-reserve"
              label="Réserve sur 5 heures"
              value={config.sessionReserve}
              onChange={(sessionReserve) => onChange({ sessionReserve })}
            />
          </div>

          <div>
            <span className="block text-xs font-medium text-fg">Abonnements utilisables</span>
            <p className="mt-0.5 text-[11px] leading-relaxed text-fg-2">
              Le code des projets leur est envoyé. DeepSeek est facturé à l’usage.
            </p>
            <div role="group" aria-label="Abonnements utilisables" className="mt-2 flex flex-wrap gap-2">
              {listed.map((p) => {
                const on = config.providers.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={on}
                    data-testid={`kanban-lumy-provider-${p}`}
                    onClick={() => onChange({ providers: toggle(config.providers, p) })}
                    className={chip(on)}
                  >
                    <ProviderLogo provider={p} className="size-3.5" />
                    {PROVIDER_INFO[p].short}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-fg">
              Agents en même temps, tous projets confondus
            </span>
            <div className="mt-2 flex gap-2">
              {[1, 2, 3, 4].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={config.maxParallel === n}
                  onClick={() => onChange({ maxParallel: n })}
                  className={`flex-1 justify-center ${chip(config.maxParallel === n)}`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <LumySwitch
            checked={config.autoMerge}
            onChange={(autoMerge) => onChange({ autoMerge })}
            label="Décider et fusionner sans me demander"
            hint="Lumy tranche les questions des tâches simples, relance une fois ce qui échoue et fusionne dans main. Seulement si les tests passent ou si un relecteur approuve (elle en choisit un si le projet n’a ni l’un ni l’autre), et jamais par-dessus des modifications en cours."
            testId="kanban-auto-merge"
          />

          {projects.length > 0 && (
            <div>
              <span className="block text-xs font-medium text-fg">Projets gérés par Lumy</span>
              <div role="group" aria-label="Projets gérés par Lumy" className="mt-2 flex flex-wrap gap-2">
                {projects.map((p) => {
                  const on = !config.pausedProjects.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => onChange({ pausedProjects: toggle(config.pausedProjects, p.id) })}
                      className={`max-w-full truncate ${chip(on)}`}
                    >
                      {p.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
