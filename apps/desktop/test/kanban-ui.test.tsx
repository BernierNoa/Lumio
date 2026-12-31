// @vitest-environment jsdom
import {
  DEFAULT_LUMY_KANBAN,
  type KanbanProviderBudget,
  type KanbanTaskInfo,
} from '@lumio/protocol';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KanbanCard } from '../src/renderer/src/kanban/KanbanCard';
import { LumyActivationModal } from '../src/renderer/src/kanban/LumyActivationModal';
import { BudgetGauge } from '../src/renderer/src/kanban/LumySupervisorBar';
import { LumySupervisorSettings } from '../src/renderer/src/kanban/LumySupervisorSettings';

afterEach(cleanup);

const card = (over: Partial<KanbanTaskInfo>) =>
  ({
    id: 't',
    projectId: 'p',
    title: 'Export CSV',
    description: '',
    column: 'idea',
    priority: 'medium',
    provider: null,
    model: null,
    verifyStatus: 'none',
    reviewStatus: 'none',
    complexity: null,
    brief: null,
    lumyNote: null,
    held: false,
    sessionId: null,
    worktreeBranch: null,
    ...over,
  }) as KanbanTaskInfo;

const show = (over: Partial<KanbanTaskInfo>, supervised = true) => {
  const fn = {
    onStart: vi.fn(),
    onStop: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onMove: vi.fn(),
    onOpenSession: vi.fn(),
    onMerge: vi.fn(),
    onCreatePr: vi.fn(),
    onCheckCi: vi.fn(),
    onFixCi: vi.fn(),
    onRelease: vi.fn(),
  };
  render(<KanbanCard task={card(over)} supervised={supervised} {...fn} />);
  return fn;
};

describe('page Kanban', () => {
  it('une idée peut avancer vers « Prêt » mais pas être lancée directement', () => {
    const fn = show({});
    expect(screen.queryByTestId('kanban-start-task')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Déplacer vers « Prêt »' }));
    expect(fn.onMove.mock.calls[0]![1]).toBe('todo');
  });

  it('montre la question de Lumy et permet de lui rendre la carte', () => {
    const fn = show({ held: true, lumyNote: 'Quel séparateur ?' });
    expect(screen.getByTestId('kanban-lumy-note')).toHaveTextContent('Quel séparateur ?');
    fireEvent.click(screen.getByTestId('kanban-release'));
    expect(fn.onRelease).toHaveBeenCalledTimes(1);
  });

  it('sans supervision, ne propose pas de rendre la carte', () => {
    show({ held: true, column: 'todo' }, false);
    expect(screen.queryByTestId('kanban-release')).toBeNull();
    expect(screen.getByTestId('kanban-start-task')).toBeInTheDocument();
  });

  it('la jauge distingue quota connu, réserve atteinte et quota inconnu', () => {
    const b: KanbanProviderBudget = {
      provider: 'claude',
      state: 'reserve',
      weeklyRemaining: 18.4,
      sessionRemaining: 90,
      resetsAt: null,
    };
    const { rerender } = render(<BudgetGauge budget={b} reserve={20} />);
    const gauge = () => screen.getByTestId('kanban-budget-claude');
    expect(gauge()).toHaveTextContent('18 %');
    expect(gauge()).toHaveAttribute('data-state', 'reserve');
    rerender(
      <BudgetGauge budget={{ ...b, state: 'unknown', weeklyRemaining: null }} reserve={20} />,
    );
    expect(gauge()).toHaveTextContent('quota inconnu');
    rerender(<BudgetGauge budget={{ ...b, state: 'ok', weeklyRemaining: 5 }} reserve={0} useAllQuota />);
    expect(gauge()).toHaveAttribute('title', expect.stringContaining('100 % autorisé'));
  });

  it('la réserve n’est enregistrée qu’au relâchement ; abonnements et projets se cochent', () => {
    const onChange = vi.fn();
    render(
      <LumySupervisorSettings
        config={{ ...DEFAULT_LUMY_KANBAN, providers: ['claude'] }}
        candidates={['claude', 'codex']}
        projects={[{ id: 'p', name: 'Demo' } as never]}
        onChange={onChange}
        onClose={() => {}}
      />,
    );
    const slider = screen.getByTestId('kanban-weekly-reserve');
    fireEvent.change(slider, { target: { value: '30' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider);
    fireEvent.click(screen.getByTestId('kanban-lumy-provider-codex'));
    fireEvent.click(screen.getByRole('button', { name: 'Demo' }));
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([
      { weeklyReserve: 30 },
      { providers: ['claude', 'codex'] },
      { pausedProjects: ['p'] },
    ]);
  });

  it('les réglages permettent de choisir champ libre, 100 % des quotas et des consignes', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <LumySupervisorSettings
        config={{ ...DEFAULT_LUMY_KANBAN, providers: ['claude'] }}
        candidates={['claude']}
        projects={[]}
        onChange={onChange}
        onClose={() => {}}
      />,
    );
    fireEvent.click(screen.getByTestId('kanban-rights-full'));
    fireEvent.click(screen.getByTestId('kanban-quota-all'));
    const textarea = screen.getByTestId('kanban-lumy-instructions');
    fireEvent.change(textarea, { target: { value: '  Priorise les bugs  ' } });
    fireEvent.blur(textarea);
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([
      { autoMerge: true, fullAutonomy: true },
      { useAllQuota: true },
      { instructions: 'Priorise les bugs' },
    ]);
    rerender(
      <LumySupervisorSettings
        config={{ ...DEFAULT_LUMY_KANBAN, providers: ['claude'], useAllQuota: true }}
        candidates={['claude']}
        projects={[]}
        onChange={onChange}
        onClose={() => {}}
      />,
    );
    expect(screen.queryByTestId('kanban-weekly-reserve')).toBeNull();
  });

  it('la modale d’activation transmet droits, 100 % des quotas et consignes au lancement', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <LumyActivationModal
        config={DEFAULT_LUMY_KANBAN}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(screen.getByTestId('kanban-rights-full'));
    fireEvent.click(screen.getByTestId('kanban-quota-all'));
    fireEvent.change(screen.getByTestId('kanban-lumy-instructions'), {
      target: { value: 'Champ libre sur tout, fonce.' },
    });
    fireEvent.click(screen.getByTestId('kanban-activate-confirm'));
    expect(onConfirm).toHaveBeenCalledWith({
      enabled: true,
      autoMerge: true,
      fullAutonomy: true,
      useAllQuota: true,
      weeklyReserve: 20,
      sessionReserve: 15,
      instructions: 'Champ libre sur tout, fonce.',
    });
    expect(onCancel).not.toHaveBeenCalled();
  });
});
