import { Button } from '@lumio/ui';
import type { LumyKanbanSettings, LumyOrbStyle } from '@lumio/protocol';
import { useState, type FormEvent } from 'react';
import { LumyOrb } from '../lumy/LumyOrb';
import { IconClose } from '../shell/icons';
import {
  InstructionsField,
  QuotaModeSelector,
  RightsSelector,
  rightsModeOf,
  rightsPatch,
  type LumyRightsMode,
} from './LumySupervisorSettings';

/** Dialogue affiché au moment d'activer Lumy : droits, quotas et consignes avant qu'elle ne lance les tâches. */
export function LumyActivationModal({
  config,
  orbStyle = 'orb',
  onCancel,
  onConfirm,
}: {
  config: LumyKanbanSettings;
  orbStyle?: LumyOrbStyle;
  onCancel: () => void;
  onConfirm: (patch: Partial<LumyKanbanSettings>) => void;
}) {
  const [rights, setRights] = useState<LumyRightsMode>(() => rightsModeOf(config));
  const [useAllQuota, setUseAllQuota] = useState(config.useAllQuota);
  const [weeklyReserve, setWeeklyReserve] = useState(config.weeklyReserve);
  const [sessionReserve, setSessionReserve] = useState(config.sessionReserve);
  const [instructions, setInstructions] = useState(config.instructions);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    onConfirm({
      enabled: true,
      ...rightsPatch(rights),
      useAllQuota,
      weeklyReserve,
      sessionReserve,
      instructions: instructions.trim(),
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/70 p-4 backdrop-blur-[2px] lumio-fade max-md:items-end max-md:p-0"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kanban-activate-title"
        data-testid="kanban-activate-modal"
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line-strong bg-panel p-5 shadow-[var(--shadow-pop)] lumio-pop max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(env(safe-area-inset-bottom)+1.25rem)] max-md:lumy-sheet"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel();
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <LumyOrb style={orbStyle} status="idle" size="sm" showDot={false} />
            <div>
              <h2 id="kanban-activate-title" className="text-base font-semibold text-fg">
                Activer Lumy sur le Kanban
              </h2>
              <p className="text-xs text-fg-2">
                Définis ses droits, son budget de quotas et tes consignes avant qu’elle ne démarre.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fermer"
            className="rounded-md p-1 text-fg-2 hover:bg-panel-3 hover:text-fg max-md:p-3"
          >
            <IconClose />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-5">
          <RightsSelector value={rights} onChange={setRights} />

          <QuotaModeSelector
            useAllQuota={useAllQuota}
            weeklyReserve={weeklyReserve}
            sessionReserve={sessionReserve}
            onChangeMode={setUseAllQuota}
            onChangeWeekly={setWeeklyReserve}
            onChangeSession={setSessionReserve}
            immediateSliders
          />

          <InstructionsField value={instructions} onChange={setInstructions} />

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              Annuler
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              data-testid="kanban-activate-confirm"
            >
              Lancer Lumy
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
