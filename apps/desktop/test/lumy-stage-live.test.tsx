// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { LumyStageAction, LumyStagePresentation, LumyStageSummary } from '@lumio/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { LumyStage } from '../src/renderer/src/lumy/LumyStage';
import { LumyStageMenu } from '../src/renderer/src/lumy/LumyStageMenu';

let runtimeMock: {
  lumy: {
    openLiveStage: Mock;
    stageHistory: Mock;
    restoreStage: Mock;
    forgetStage: Mock;
  };
};

vi.mock('../src/renderer/src/chat/runtime', () => ({
  useRuntime: () => runtimeMock,
}));

const baseStage = (
  scene: LumyStagePresentation['scene'],
  over: Partial<LumyStagePresentation> = {},
): LumyStagePresentation => ({
  id: 'st-1',
  title: 'Projection Test',
  scene,
  live: null,
  actions: [],
  pinned: false,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const noop = async () => {};

function mountStage(stage: LumyStagePresentation, onAction?: (action: LumyStageAction) => void) {
  return render(
    <LumyStage
      stage={stage}
      onClose={() => {}}
      onStep={() => {}}
      onSaveArtifact={noop}
      onAction={onAction}
    />,
  );
}

const makeSummary = (over: Partial<LumyStageSummary> = {}): LumyStageSummary => ({
  id: 's-1',
  title: 'Charge système',
  kind: 'telemetry',
  live: { source: 'system' },
  pinned: false,
  updatedAt: Date.now() - 3 * 60_000,
  ...over,
});

beforeEach(() => {
  runtimeMock = {
    lumy: {
      openLiveStage: vi.fn(async () => ({ id: 'opened' })),
      stageHistory: vi.fn(async () => []),
      restoreStage: vi.fn(async () => ({ id: 'restored' })),
      forgetStage: vi.fn(async () => undefined),
    },
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LumyStage en direct', () => {
  it('affiche le badge « En direct » uniquement quand stage.live est présent', () => {
    const scene: LumyStagePresentation['scene'] = { kind: 'telemetry', cpuPercent: 12 };
    const { rerender } = mountStage(baseStage(scene));
    expect(screen.queryByTestId('lumy-stage-live')).toBeNull();

    rerender(
      <LumyStage
        stage={baseStage(scene, { live: { source: 'system' } })}
        onClose={() => {}}
        onStep={() => {}}
        onSaveArtifact={noop}
      />,
    );
    expect(screen.getByTestId('lumy-stage-live')).toHaveTextContent('En direct');
  });

  it('met à jour la scène sans remonter les nœuds et accumule le sparkline CPU', () => {
    const first = baseStage(
      { kind: 'telemetry', cpuPercent: 20 },
      { live: { source: 'system' }, updatedAt: 1_000 },
    );
    const { rerender } = mountStage(first);
    const root = screen.getByTestId('lumy-stage');
    const valueNode = screen.getByText('20 %');
    const spark = screen.getByTestId('lumy-stage-cpu-sparkline');
    const points = () =>
      (spark.querySelector('polyline')?.getAttribute('points') ?? '').trim().split(/\s+/);
    expect(points()).toHaveLength(1);

    rerender(
      <LumyStage
        stage={baseStage(
          { kind: 'telemetry', cpuPercent: 20 },
          { live: { source: 'system' }, updatedAt: 4_000 },
        )}
        onClose={() => {}}
        onStep={() => {}}
        onSaveArtifact={noop}
      />,
    );
    expect(screen.getByTestId('lumy-stage')).toBe(root);
    expect(screen.getByText('20 %')).toBe(valueNode);
    expect(screen.getByTestId('lumy-stage-cpu-sparkline')).toBe(spark);
    expect(points()).toHaveLength(2);

    rerender(
      <LumyStage
        stage={baseStage(
          { kind: 'telemetry', cpuPercent: 80 },
          { live: { source: 'system' }, updatedAt: 7_000 },
        )}
        onClose={() => {}}
        onStep={() => {}}
        onSaveArtifact={noop}
      />,
    );
    expect(screen.getByText('80 %')).toBe(valueNode);
    expect(points()).toHaveLength(3);

    rerender(
      <LumyStage
        stage={baseStage(
          { kind: 'telemetry', cpuPercent: 50 },
          { id: 'st-2', live: { source: 'system' }, updatedAt: 8_000 },
        )}
        onClose={() => {}}
        onStep={() => {}}
        onSaveArtifact={noop}
      />,
    );
    const resetSpark = screen.getByTestId('lumy-stage-cpu-sparkline');
    expect(resetSpark).not.toBe(spark);
    const resetPoints = (resetSpark.querySelector('polyline')?.getAttribute('points') ?? '')
      .trim()
      .split(/\s+/);
    expect(resetPoints).toHaveLength(1);
  });

  it('affiche l’oscilloscope décoratif hors direct', () => {
    const { container } = mountStage(baseStage({ kind: 'telemetry', cpuPercent: 42 }));
    expect(screen.queryByTestId('lumy-stage-cpu-sparkline')).toBeNull();
    expect(container.querySelector('canvas')).not.toBeNull();
  });

  it('affiche les boutons d’action avec le texte complet en title et rappelle onAction', () => {
    const message = {
      type: 'message' as const,
      label: 'Analyser',
      text: 'Analyse complète du système et des sessions actives',
    };
    const navigate = { type: 'navigate' as const, label: 'Ouvrir le code', route: 'code' as const };
    const onAction = vi.fn();
    mountStage(
      baseStage(
        { kind: 'spotlight', headline: 'Titre', body: '' },
        { actions: [message, navigate] },
      ),
      onAction,
    );
    expect(screen.getByTestId('lumy-stage-actions')).toBeInTheDocument();
    const msgBtn = screen.getByRole('button', { name: 'Analyser' });
    expect(msgBtn).toHaveAttribute('title', message.text);
    fireEvent.click(msgBtn);
    expect(onAction).toHaveBeenCalledWith(message);

    const navBtn = screen.getByRole('button', { name: 'Ouvrir le code' });
    expect(navBtn).not.toHaveAttribute('title');
    fireEvent.click(navBtn);
    expect(onAction).toHaveBeenLastCalledWith(navigate);
    expect(onAction).toHaveBeenCalledTimes(2);
  });

  it('masque les actions sans onAction ou si la liste est vide', () => {
    const action = { type: 'message' as const, label: 'Analyser', text: 'Texte' };
    const { rerender } = mountStage(
      baseStage({ kind: 'spotlight', headline: 'Titre', body: '' }, { actions: [action] }),
    );
    expect(screen.queryByTestId('lumy-stage-actions')).toBeNull();
    rerender(
      <LumyStage
        stage={baseStage({ kind: 'spotlight', headline: 'Titre', body: '' }, { actions: [] })}
        onClose={() => {}}
        onStep={() => {}}
        onSaveArtifact={noop}
        onAction={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('lumy-stage-actions')).toBeNull();
  });
});

describe('LumyStageMenu', () => {
  it('ouvre chaque source en direct puis ferme le menu', async () => {
    const { lumy } = runtimeMock;
    lumy.stageHistory.mockResolvedValue([]);
    mountStageMenu();
    const button = screen.getByTestId('lumy-stage-menu-button');
    expect(button).toHaveAttribute('aria-label', 'Projections');
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(button).toHaveAttribute('aria-expanded', 'false');

    const sources = [
      ['system', 'Système'],
      ['sessions', 'Sessions'],
      ['usage', 'Consommation'],
      ['quotas', 'Quotas'],
      ['kanban', 'Kanban'],
    ] as const;
    for (const [source, label] of sources) {
      lumy.openLiveStage.mockClear();
      fireEvent.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('lumy-stage-menu')).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByText('Aucune projection récente')).toBeInTheDocument(),
      );
      fireEvent.click(screen.getByRole('menuitem', { name: label }));
      await waitFor(() => expect(lumy.openLiveStage).toHaveBeenCalledWith({ source }));
      await waitFor(() => expect(screen.queryByTestId('lumy-stage-menu')).toBeNull());
      expect(button).toHaveAttribute('aria-expanded', 'false');
    }
  });

  it('charge l’historique (état de chargement, type, date, aria-current), restaure et supprime', async () => {
    const { lumy } = runtimeMock;
    let resolveHistory!: (list: LumyStageSummary[]) => void;
    lumy.stageHistory.mockReturnValue(
      new Promise<LumyStageSummary[]>((resolve) => {
        resolveHistory = resolve;
      }),
    );
    const onError = vi.fn();
    render(<LumyStageMenu currentId="s-1" onError={onError} />);
    fireEvent.click(screen.getByTestId('lumy-stage-menu-button'));
    expect(screen.getByText('Chargement…')).toBeInTheDocument();

    const history = [
      makeSummary(),
      makeSummary({
        id: 's-2',
        title: 'Sessions actives',
        kind: 'timeline',
        live: { source: 'sessions' },
      }),
    ];
    await act(async () => resolveHistory(history));
    expect(screen.getByText('Télémétrie HUD')).toBeInTheDocument();
    expect(screen.getAllByText(/il y a \d+ min/)).toHaveLength(2);
    expect(screen.getByRole('menuitem', { name: /Charge système/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(screen.getByRole('menuitem', { name: /Sessions actives/ })).not.toHaveAttribute(
      'aria-current',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Supprimer « Sessions actives »' }));
    await waitFor(() => expect(lumy.forgetStage).toHaveBeenCalledWith('s-2'));
    await waitFor(() => expect(screen.queryByText('Sessions actives')).toBeNull());
    expect(screen.getByTestId('lumy-stage-menu')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('menuitem', { name: /Charge système/ }));
    await waitFor(() => expect(lumy.restoreStage).toHaveBeenCalledWith('s-1'));
    await waitFor(() => expect(screen.queryByTestId('lumy-stage-menu')).toBeNull());
    expect(onError).not.toHaveBeenCalled();
  });

  it('affiche « Aucune projection récente » quand l’historique est vide', async () => {
    runtimeMock.lumy.stageHistory.mockResolvedValue([]);
    mountStageMenu();
    fireEvent.click(screen.getByTestId('lumy-stage-menu-button'));
    await waitFor(() => expect(screen.getByText('Aucune projection récente')).toBeInTheDocument());
  });

  it('Échap ferme le menu sans atteindre un écouteur window et rend le focus au bouton', () => {
    runtimeMock.lumy.stageHistory.mockResolvedValue([]);
    const globalListener = vi.fn();
    window.addEventListener('keydown', globalListener);
    try {
      mountStageMenu();
      const button = screen.getByTestId('lumy-stage-menu-button');
      fireEvent.click(button);
      expect(screen.getByTestId('lumy-stage-menu')).toBeInTheDocument();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByTestId('lumy-stage-menu')).toBeNull();
      expect(globalListener).not.toHaveBeenCalled();
      expect(button).toHaveFocus();
    } finally {
      window.removeEventListener('keydown', globalListener);
    }
  });

  it('ferme au clic extérieur et garde le focus sans erreur', () => {
    runtimeMock.lumy.stageHistory.mockResolvedValue([]);
    mountStageMenu();
    fireEvent.click(screen.getByTestId('lumy-stage-menu-button'));
    expect(screen.getByTestId('lumy-stage-menu')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('lumy-stage-menu')).toBeNull();
  });

  it('remonte les erreurs via onError', async () => {
    const { lumy } = runtimeMock;
    lumy.stageHistory.mockRejectedValueOnce(new Error('Historique indisponible'));
    const onError = vi.fn();
    mountStageMenu(onError);
    const button = screen.getByTestId('lumy-stage-menu-button');
    fireEvent.click(button);
    await waitFor(() => expect(onError).toHaveBeenCalledWith('Historique indisponible'));
    expect(screen.getByTestId('lumy-stage-menu')).toBeInTheDocument();

    lumy.stageHistory.mockResolvedValue([]);
    lumy.openLiveStage.mockRejectedValueOnce(new Error('Hors ligne'));
    fireEvent.mouseDown(document.body);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByText('Aucune projection récente')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Kanban' }));
    await waitFor(() => expect(onError).toHaveBeenCalledWith('Hors ligne'));
    expect(screen.getByTestId('lumy-stage-menu')).toBeInTheDocument();
  });
});

function mountStageMenu(onError: (message: string) => void = () => {}) {
  return render(<LumyStageMenu currentId={null} onError={onError} />);
}
