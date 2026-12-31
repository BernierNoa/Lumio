import type { LumyKanbanSettings, ProjectInfo, Provider } from '@lumio/protocol';
import { useState } from 'react';
import { ProviderLogo } from '../app/BrandLogo';
import { PROVIDER_INFO } from '../app/providers-ui';
import { IconClose } from '../shell/icons';

export type LumyRightsMode = 'supervised' | 'autonomous' | 'full';

export function rightsModeOf(
  config: Pick<LumyKanbanSettings, 'autoMerge' | 'fullAutonomy'>,
): LumyRightsMode {
  if (config.fullAutonomy) return 'full';
  return config.autoMerge ? 'autonomous' : 'supervised';
}

export function rightsPatch(
  mode: LumyRightsMode,
): Pick<LumyKanbanSettings, 'autoMerge' | 'fullAutonomy'> {
  if (mode === 'full') return { autoMerge: true, fullAutonomy: true };
  if (mode === 'autonomous') return { autoMerge: true, fullAutonomy: false };
  return { autoMerge: false, fullAutonomy: false };
}

const chip = (on: boolean) =>
  `inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition max-md:min-h-10 ${
    on
      ? 'border-accent bg-accent/15 text-accent'
      : 'border-line bg-panel-2 text-fg-2 hover:text-fg'
  }`;

const optionCard = (on: boolean) =>
  `w-full cursor-pointer rounded-xl border px-3 py-2.5 text-left transition ${
    on
      ? 'border-accent bg-accent/10 text-fg'
      : 'border-line bg-panel-2/60 text-fg-2 hover:border-line-strong hover:text-fg'
  }`;

export function ReserveSlider({
  id,
  label,
  value,
  onChange,
  immediate = false,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (v: number) => void;
  /** Enregistre au fil du geste (ex. formulaire soumis par bouton) au lieu d'attendre le relâchement. */
  immediate?: boolean;
}) {
  // Valeur locale pendant le geste : enregistrée au relâchement dans les réglages instantanés.
  const [draft, setDraft] = useState<number | null>(null);
  const shown = immediate ? value : (draft ?? value);
  const commit = () => {
    if (!immediate && draft !== null && draft !== value) onChange(draft);
    setDraft(null);
  };
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <label htmlFor={id} className="font-medium text-fg">
          {label}
        </label>
        <output htmlFor={id} className="text-fg-2 tabular-nums">
          {shown} %
        </output>
      </div>
      <input
        id={id}
        data-testid={id}
        type="range"
        min={0}
        max={90}
        step={5}
        value={shown}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (immediate) onChange(next);
          else setDraft(next);
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="mt-1.5 w-full accent-accent max-md:min-h-10"
      />
    </div>
  );
}

const RIGHTS_OPTIONS: ReadonlyArray<{
  id: LumyRightsMode;
  title: string;
  hint: string;
}> = [
  {
    id: 'supervised',
    title: 'Supervisé',
    hint: 'Lumy cadre et lance les tâches. Elle te pose ses questions et attend ta validation dans « À relire ».',
  },
  {
    id: 'autonomous',
    title: 'Autonome',
    hint: 'Tranche les tâches simples, relance 1 fois en cas d’échec et fusionne dans main après contrôle (tests ou relecture).',
  },
  {
    id: 'full',
    title: 'Champ libre (comme moi)',
    hint: 'Carte blanche : tranche toutes les questions (même grosses tâches), approuve plans et permissions, relance jusqu’à 3 fois et fusionne sans demander.',
  },
];

export function RightsSelector({
  value,
  onChange,
}: {
  value: LumyRightsMode;
  onChange: (mode: LumyRightsMode) => void;
}) {
  return (
    <div>
      <span className="block text-xs font-medium text-fg">Droits de Lumy</span>
      <div role="radiogroup" aria-label="Droits de Lumy" className="mt-2 space-y-2">
        {RIGHTS_OPTIONS.map((opt) => {
          const selected = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-testid={`kanban-rights-${opt.id}`}
              onClick={() => onChange(opt.id)}
              className={optionCard(selected)}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs font-semibold ${selected ? 'text-accent' : 'text-fg'}`}>
                  {opt.title}
                </span>
                <span
                  aria-hidden
                  className={`size-3.5 shrink-0 rounded-full border ${
                    selected ? 'border-accent bg-accent' : 'border-line-strong bg-bg'
                  }`}
                />
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-fg-2">{opt.hint}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function QuotaModeSelector({
  useAllQuota,
  weeklyReserve,
  sessionReserve,
  onChangeMode,
  onChangeWeekly,
  onChangeSession,
  immediateSliders = false,
}: {
  useAllQuota: boolean;
  weeklyReserve: number;
  sessionReserve: number;
  onChangeMode: (useAllQuota: boolean) => void;
  onChangeWeekly: (v: number) => void;
  onChangeSession: (v: number) => void;
  immediateSliders?: boolean;
}) {
  return (
    <div className="space-y-3">
      <span className="block text-xs font-medium text-fg">Budget de quotas</span>
      <div role="radiogroup" aria-label="Budget de quotas" className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
        <button
          type="button"
          role="radio"
          aria-checked={!useAllQuota}
          data-testid="kanban-quota-reserve"
          onClick={() => onChangeMode(false)}
          className={optionCard(!useAllQuota)}
        >
          <span className={`block text-xs font-semibold ${!useAllQuota ? 'text-accent' : 'text-fg'}`}>
            Garder une réserve
          </span>
          <span className="mt-0.5 block text-[11px] leading-relaxed text-fg-2">
            S’arrête avant d’entamer la réserve semaine ou 5 h.
          </span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={useAllQuota}
          data-testid="kanban-quota-all"
          onClick={() => onChangeMode(true)}
          className={optionCard(useAllQuota)}
        >
          <span className={`block text-xs font-semibold ${useAllQuota ? 'text-accent' : 'text-fg'}`}>
            100 % des quotas
          </span>
          <span className="mt-0.5 block text-[11px] leading-relaxed text-fg-2">
            Aucune réserve ni marge : consomme tout le quota disponible.
          </span>
        </button>
      </div>
      {!useAllQuota && (
        <div className="space-y-3 rounded-xl border border-line bg-panel-2/40 p-3">
          <p className="text-[11px] leading-relaxed text-fg-2">
            Quota que Lumy te laisse. À ce niveau sur tous les abonnements, elle ne lance plus rien
            de nouveau ; les tâches en cours se terminent.
          </p>
          <ReserveSlider
            id="kanban-weekly-reserve"
            label="Réserve sur la semaine"
            value={weeklyReserve}
            onChange={onChangeWeekly}
            immediate={immediateSliders}
          />
          <ReserveSlider
            id="kanban-session-reserve"
            label="Réserve sur 5 heures"
            value={sessionReserve}
            onChange={onChangeSession}
            immediate={immediateSliders}
          />
        </div>
      )}
    </div>
  );
}

export function InstructionsField({
  value,
  onChange,
  onBlur,
}: {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
}) {
  return (
    <div>
      <label htmlFor="kanban-lumy-instructions" className="block text-xs font-medium text-fg">
        Instructions pour Lumy{' '}
        <span className="font-normal text-fg-2">(optionnel)</span>
      </label>
      <p className="mt-0.5 text-[11px] leading-relaxed text-fg-2">
        Consignes transmises à Lumy pour le cadrage, aux agents qui codent et au relecteur.
      </p>
      <textarea
        id="kanban-lumy-instructions"
        data-testid="kanban-lumy-instructions"
        rows={3}
        maxLength={4000}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder="Ex. : Tu as champ libre sur tout, priorise les bugs, ne touche pas aux migrations SQL…"
        className="mt-1.5 w-full resize-y rounded-lg border border-line bg-bg px-3 py-2 text-xs text-fg placeholder:text-fg-2/70 focus:border-accent focus:outline-none max-md:text-base"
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
  const [instructionsDraft, setInstructionsDraft] = useState<string | null>(null);

  const commitInstructions = () => {
    if (instructionsDraft === null) return;
    const trimmed = instructionsDraft.trim();
    setInstructionsDraft(null);
    if (trimmed !== config.instructions) onChange({ instructions: trimmed });
  };
  const close = () => {
    commitInstructions();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kanban-lumy-title"
        data-testid="kanban-supervisor-modal"
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line-strong bg-panel p-5 shadow-[var(--shadow-pop)] lumio-pop max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:lumy-sheet"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="kanban-lumy-title" className="text-base font-semibold text-fg">
            Supervision par Lumy
          </h2>
          <button
            type="button"
            autoFocus
            onClick={close}
            aria-label="Fermer"
            className="rounded-md p-1 text-fg-2 hover:bg-panel-3 hover:text-fg max-md:p-3"
          >
            <IconClose />
          </button>
        </div>

        <div className="mt-4 space-y-5">
          <RightsSelector
            value={rightsModeOf(config)}
            onChange={(mode) => onChange(rightsPatch(mode))}
          />

          <QuotaModeSelector
            useAllQuota={config.useAllQuota}
            weeklyReserve={config.weeklyReserve}
            sessionReserve={config.sessionReserve}
            onChangeMode={(useAllQuota) => onChange({ useAllQuota })}
            onChangeWeekly={(weeklyReserve) => onChange({ weeklyReserve })}
            onChangeSession={(sessionReserve) => onChange({ sessionReserve })}
          />

          <InstructionsField
            value={instructionsDraft ?? config.instructions}
            onChange={setInstructionsDraft}
            onBlur={commitInstructions}
          />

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
