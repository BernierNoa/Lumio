// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { ProviderStatus, UsageSummary } from '@lumio/protocol';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatStore, type ChatStore } from '../src/renderer/src/store';
import { UsageView } from '../src/renderer/src/usage/UsageView';
import { UsageController } from '../src/renderer/src/usage/usage-controller';
import {
  cacheHitRate,
  compact,
  connectedProviders,
  limitLevel,
  modelLabel,
  providerLimits,
  relativeAge,
  resetIn,
} from '../src/renderer/src/usage/usage-logic';

const NOW = Date.UTC(2026, 11, 2, 14, 0);

const fakeProviders: ProviderStatus[] = [
  {
    provider: 'claude',
    state: 'ok',
    version: '2.1.9',
    loginCommand: 'claude login',
    capabilities: {
      dynamicPermissions: true,
      staticPermissionsOnly: false,
      interrupt: true,
      resume: true,
      mcpInjection: true,
      streamingInput: true,
      dynamicModels: false,
      chatNoTools: true,
      switchModelMidSession: true,
      compact: true,
    },
    models: [
      { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
      { id: 'claude-opus-5-5', label: 'Opus 5.5' },
    ],
  },
  {
    provider: 'codex',
    state: 'ok',
    version: '0.171.0',
    loginCommand: 'codex login',
    capabilities: {
      dynamicPermissions: false,
      staticPermissionsOnly: true,
      interrupt: true,
      resume: true,
      mcpInjection: true,
      streamingInput: false,
      dynamicModels: false,
      chatNoTools: false,
      switchModelMidSession: true,
      compact: false,
    },
    models: [{ id: 'gpt-5.4', label: 'GPT-5.4' }],
  },
  {
    provider: 'agy',
    state: 'ok',
    version: '1.5.15',
    loginCommand: 'agy',
    capabilities: {
      dynamicPermissions: false,
      staticPermissionsOnly: true,
      interrupt: true,
      resume: true,
      mcpInjection: true,
      streamingInput: true,
      dynamicModels: true,
      chatNoTools: false,
      switchModelMidSession: false,
      compact: false,
    },
    models: [{ id: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' }],
  },
];

const emptyTotals = {
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  costUsd: 0,
};

const sampleSummary: UsageSummary = {
  since: NOW - 6 * 86_400_000,
  days: 7,
  provider: null,
  totals: {
    turns: 6,
    inputTokens: 15_000,
    outputTokens: 3_000,
    cacheReadTokens: 40_000,
    cacheCreationTokens: 2_000,
    costUsd: 1.45,
  },
  byDay: Array.from({ length: 7 }, (_, i) => ({
    ...emptyTotals,
    day: `2026-11-${String(26 + i).padStart(2, '0')}`,
    ...(i === 6 ? { turns: 6, inputTokens: 15_000, outputTokens: 3_000 } : {}),
  })),
  byProvider: [
    {
      provider: 'claude',
      turns: 3,
      inputTokens: 8_000,
      outputTokens: 1_500,
      cacheReadTokens: 25_000,
      cacheCreationTokens: 2_000,
      costUsd: 0.95,
    },
    {
      provider: 'codex',
      turns: 2,
      inputTokens: 5_000,
      outputTokens: 1_000,
      cacheReadTokens: 10_000,
      cacheCreationTokens: 0,
      costUsd: 0.5,
    },
    {
      provider: 'agy',
      turns: 1,
      inputTokens: 2_000,
      outputTokens: 500,
      cacheReadTokens: 5_000,
      cacheCreationTokens: 0,
      costUsd: 0,
    },
  ],
  byModel: [
    {
      provider: 'claude',
      model: 'claude-opus-5-5',
      turns: 2,
      inputTokens: 6_000,
      outputTokens: 1_200,
      cacheReadTokens: 20_000,
      cacheCreationTokens: 2_000,
      costUsd: 0.8,
    },
    {
      provider: 'codex',
      model: 'gpt-5.4',
      turns: 2,
      inputTokens: 5_000,
      outputTokens: 1_000,
      cacheReadTokens: 10_000,
      cacheCreationTokens: 0,
      costUsd: 0.5,
    },
    {
      provider: 'agy',
      model: 'gemini-4-neon-high',
      turns: 1,
      inputTokens: 2_000,
      outputTokens: 500,
      cacheReadTokens: 5_000,
      cacheCreationTokens: 0,
      costUsd: 0,
    },
  ],
  byProject: [
    {
      projectId: 'p1',
      name: 'Lumio',
      turns: 4,
      inputTokens: 10_000,
      outputTokens: 2_000,
      cacheReadTokens: 30_000,
      cacheCreationTokens: 2_000,
      costUsd: 1.1,
    },
  ],
  topSessions: [
    {
      sessionId: 's1',
      title: 'Refonte quotas',
      kind: 'code',
      provider: 'claude',
      model: 'claude-opus-5-5',
      projectId: 'p1',
      turns: 2,
      inputTokens: 6_000,
      outputTokens: 1_200,
      cacheReadTokens: 20_000,
      cacheCreationTokens: 2_000,
      costUsd: 0.8,
    },
  ],
  rollingByProvider: [
    {
      provider: 'claude',
      fiveHour: { ...emptyTotals, turns: 2, inputTokens: 4_000, outputTokens: 800 },
      sevenDay: { ...emptyTotals, turns: 3, inputTokens: 8_000, outputTokens: 1_500 },
    },
    {
      provider: 'codex',
      fiveHour: { ...emptyTotals, turns: 1, inputTokens: 2_000, outputTokens: 400 },
      sevenDay: { ...emptyTotals, turns: 2, inputTokens: 5_000, outputTokens: 1_000 },
    },
    {
      provider: 'agy',
      fiveHour: { ...emptyTotals, turns: 1, inputTokens: 2_000, outputTokens: 500 },
      sevenDay: { ...emptyTotals, turns: 1, inputTokens: 2_000, outputTokens: 500 },
    },
  ],
  limits: [
    {
      provider: 'claude',
      window: 'five_hour',
      utilization: 0.42,
      resetsAt: NOW + 2 * 3_600_000,
      status: 'allowed',
      updatedAt: NOW - 120_000,
      expired: false,
    },
    {
      provider: 'claude',
      window: 'seven_day',
      utilization: 0.85,
      resetsAt: NOW + 3 * 86_400_000,
      status: 'allowed_warning',
      updatedAt: NOW - 120_000,
      expired: false,
    },
    {
      provider: 'codex',
      window: 'five_hour',
      utilization: 0.28,
      resetsAt: NOW + 3_600_000,
      status: 'allowed',
      updatedAt: NOW - 60_000,
      expired: false,
      source: 'codex_rollout',
    },
    {
      provider: 'codex',
      window: 'seven_day',
      utilization: 0.14,
      resetsAt: NOW + 5 * 86_400_000,
      status: 'allowed',
      updatedAt: NOW - 60_000,
      expired: false,
      source: 'codex_rollout',
    },
    {
      provider: 'agy',
      window: 'five_hour',
      utilization: 0.6,
      resetsAt: NOW + 4 * 3_600_000,
      status: 'allowed',
      updatedAt: NOW,
      expired: false,
      source: 'cli_probe',
    },
    {
      provider: 'agy',
      window: 'seven_day',
      utilization: 0.22,
      resetsAt: NOW + 6 * 86_400_000,
      status: 'allowed',
      updatedAt: NOW,
      expired: false,
      source: 'cli_probe',
    },
  ],
};

let runtimeMock: {
  store: ChatStore;
  usage: UsageController;
  app: { checkProviders: ReturnType<typeof vi.fn> };
  controller: { select: ReturnType<typeof vi.fn>; selectCode: ReturnType<typeof vi.fn> };
};

vi.mock('../src/renderer/src/chat/runtime', async () => {
  const { useStore } = await import('zustand');
  return {
    useRuntime: () => runtimeMock,
    useChat: <T,>(selector: (s: ReturnType<ChatStore['getState']>) => T): T =>
      useStore(runtimeMock.store, selector),
  };
});

describe('usage-logic (helpers multi-CLI et modèles)', () => {
  it('résout les noms lisibles de modèles, les fenêtres par CLI et le taux de cache', () => {
    expect(modelLabel('claude', 'claude-opus-5-5', fakeProviders)).toBe('Opus 5.5');
    expect(modelLabel('agy', 'gemini-4-neon-high', fakeProviders)).toBe('Gemini 4 Neon (High)');
    expect(modelLabel('codex', 'custom-model-x', fakeProviders)).toBe('custom-model-x');
    expect(modelLabel('claude', null, fakeProviders)).toBe('Modèle par défaut');

    const claudeLim = providerLimits(sampleSummary.limits, 'claude');
    expect(claudeLim.fiveHour?.utilization).toBe(0.42);
    expect(claudeLim.sevenDay?.utilization).toBe(0.85);
    expect(claudeLim.extra).toEqual([]);

    expect(connectedProviders(fakeProviders, [], [])).toEqual(['claude', 'codex', 'agy']);
    expect(
      connectedProviders(
        fakeProviders.map((p) => (p.provider === 'codex' ? p : { ...p, state: 'not_logged_in' })),
        [],
        [],
      ),
    ).toEqual(['codex']);

    expect(cacheHitRate(sampleSummary.totals)).toBe(70);
    expect(cacheHitRate(emptyTotals)).toBeNull();
    expect(relativeAge(NOW - 30_000, NOW)).toBe('à l’instant');
    expect(relativeAge(NOW - 5 * 60_000, NOW)).toBe('il y a 5 min');
    expect(resetIn(NOW + 90 * 60_000, NOW)).toBe('dans 1 h 30');
    expect(limitLevel(sampleSummary.limits[1]!)).toBe('warn');
    expect(compact(60_000)).toBe('60 k');
  });
});

describe('UsageController et UsageView (multi-CLI 5 h / hebdo + modèles)', () => {
  let request: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    request = vi.fn().mockResolvedValue({
      type: 'reply',
      id: '1',
      command: 'usage.summary',
      data: { summary: sampleSummary },
    });
    const store = createChatStore();
    store.setState({ now: NOW, providers: fakeProviders, providersLoaded: true });
    const usage = new UsageController({ request } as never);
    usage.store.setState({
      summary: sampleSummary,
      days: 7,
      provider: null,
      loading: false,
      probing: false,
      error: null,
    });
    runtimeMock = {
      store,
      usage,
      app: { checkProviders: vi.fn().mockResolvedValue(undefined) },
      controller: {
        select: vi.fn().mockResolvedValue(undefined),
        selectCode: vi.fn().mockResolvedValue(undefined),
      },
    };
  });

  it('UsageController transmet days, provider et probe au cœur', async () => {
    await runtimeMock.usage.refresh(30, 'codex', { probe: true });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'usage.summary',
        days: 30,
        provider: 'codex',
        probe: true,
      }),
      { timeoutMs: 90_000 },
    );
  });

  it('affiche les cartes 5 h & hebdo de tous les CLI connectés + détails par CLI et par modèle', async () => {
    render(<UsageView />);
    // Attendre la fin du rafraîchissement initial lancé par useEffect (sinon le bouton Vérifier est désactivé).
    await waitFor(() => expect(screen.getByTestId('usage-probe')).not.toBeDisabled());

    // 3 cartes de CLI connectés (Claude, Codex, Antigravity)
    expect(screen.getByTestId('usage-cli-card-claude')).toBeInTheDocument();
    expect(screen.getByTestId('usage-cli-card-codex')).toBeInTheDocument();
    expect(screen.getByTestId('usage-cli-card-agy')).toBeInTheDocument();

    // Limites 5 h et hebdo affichées pour les 3 CLI
    expect(screen.getByTestId('usage-cli-card-claude')).toHaveTextContent('42 %');
    expect(screen.getByTestId('usage-cli-card-claude')).toHaveTextContent('85 %');
    expect(screen.getByTestId('usage-cli-card-codex')).toHaveTextContent('28 %');
    expect(screen.getByTestId('usage-cli-card-codex')).toHaveTextContent('14 %');
    expect(screen.getByTestId('usage-cli-card-agy')).toHaveTextContent('60 %');
    expect(screen.getByTestId('usage-cli-card-agy')).toHaveTextContent('22 %');

    // Détails totaux, par CLI et par modèle
    expect(screen.getByTestId('usage-totals')).toHaveTextContent('60 k');
    expect(screen.getByTestId('usage-totals')).toHaveTextContent('6 tours');
    expect(screen.getByTestId('usage-providers')).toHaveTextContent('Claude');
    expect(screen.getByTestId('usage-providers')).toHaveTextContent('ChatGPT (Codex)');
    expect(screen.getByTestId('usage-providers')).toHaveTextContent('Gemini (Antigravity)');
    expect(screen.getByTestId('usage-models')).toHaveTextContent('Opus 5.5');
    expect(screen.getByTestId('usage-models')).toHaveTextContent('GPT-5.4');
    expect(screen.getByTestId('usage-models')).toHaveTextContent('Gemini 4 Neon (High)');

    // Exactement 7 barres dans usage-days (1 div par jour)
    expect(screen.getByTestId('usage-days').querySelectorAll('div')).toHaveLength(7);

    // Filtre par CLI + bouton Vérifier les quotas
    request.mockClear();
    fireEvent.click(screen.getByTestId('usage-filter-codex'));
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'usage.summary', provider: 'codex' }),
    );
    await waitFor(() => expect(screen.getByTestId('usage-probe')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('usage-probe'));
    expect(runtimeMock.app.checkProviders).toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'usage.summary', probe: true }),
      { timeoutMs: 90_000 },
    );
  });

  it('affiche usage-no-limits et les CLI non connectés quand aucune limite officielle n’est reçue', async () => {
    const emptyLimitsSummary: UsageSummary = { ...sampleSummary, limits: [] };
    request.mockResolvedValue({
      type: 'reply',
      id: '2',
      command: 'usage.summary',
      data: { summary: emptyLimitsSummary },
    });
    runtimeMock.store.setState({
      providers: fakeProviders.map((p) =>
        p.provider === 'claude' ? p : { ...p, state: 'not_logged_in' },
      ),
    });
    runtimeMock.usage.store.setState({ summary: emptyLimitsSummary });

    render(<UsageView />);
    await waitFor(() => expect(screen.getByTestId('usage-no-limits')).toBeVisible());
    expect(screen.getByTestId('usage-cli-card-claude')).toBeInTheDocument();
    expect(screen.getByTestId('usage-disconnected-clis')).toHaveTextContent('codex login');
  });

  it('affiche la carte OpenCode (5 h, semaine et mensuel Go) et le filtre OpenCode', async () => {
    const withOpencodeProviders: ProviderStatus[] = [
      ...fakeProviders,
      {
        provider: 'opencode',
        state: 'ok',
        version: '1.19.6',
        loginCommand: 'opencode auth login',
        capabilities: {
          dynamicPermissions: false,
          staticPermissionsOnly: true,
          interrupt: true,
          resume: true,
          mcpInjection: true,
          streamingInput: false,
          dynamicModels: true,
          chatNoTools: false,
          switchModelMidSession: true,
          compact: false,
        },
        models: [
          {
            id: 'opencode-go/claude-haiku-5-5',
            label: 'Claude Haiku 5.5',
            group: 'OpenCode Go',
            badge: 'Go',
            tier: 'go',
          },
        ],
      },
    ];
    const withOpencodeSummary: UsageSummary = {
      ...sampleSummary,
      rollingByProvider: [
        ...sampleSummary.rollingByProvider,
        {
          provider: 'opencode',
          fiveHour: { ...emptyTotals, turns: 2, inputTokens: 3_000, outputTokens: 600 },
          sevenDay: { ...emptyTotals, turns: 5, inputTokens: 9_000, outputTokens: 1_500 },
        },
      ],
      limits: [
        ...sampleSummary.limits,
        {
          provider: 'opencode',
          window: 'five_hour',
          utilization: 0.35,
          resetsAt: NOW + 2 * 3_600_000,
          status: 'allowed',
          updatedAt: NOW,
          expired: false,
          source: 'cli_probe',
        },
        {
          provider: 'opencode',
          window: 'seven_day',
          utilization: 0.52,
          resetsAt: NOW + 4 * 86_400_000,
          status: 'allowed',
          updatedAt: NOW,
          expired: false,
          source: 'cli_probe',
        },
        {
          provider: 'opencode',
          window: 'monthly',
          label: 'Mensuel (30 j)',
          utilization: 0.19,
          resetsAt: NOW + 18 * 86_400_000,
          status: 'allowed',
          updatedAt: NOW,
          expired: false,
          source: 'cli_probe',
        },
      ],
    };

    request.mockResolvedValue({
      type: 'reply',
      id: '3',
      command: 'usage.summary',
      data: { summary: withOpencodeSummary },
    });
    runtimeMock.store.setState({ providers: withOpencodeProviders });
    runtimeMock.usage.store.setState({ summary: withOpencodeSummary });

    render(<UsageView />);
    await waitFor(() => expect(screen.getByTestId('usage-probe')).not.toBeDisabled());

    const card = screen.getByTestId('usage-cli-card-opencode');
    expect(card).toBeInTheDocument();
    expect(card).toHaveTextContent('OpenCode');
    expect(card).toHaveTextContent('35 %');
    expect(card).toHaveTextContent('52 %');
    expect(card).toHaveTextContent('Mensuel (30 j)');
    expect(card).toHaveTextContent('19 %');
    expect(screen.getByTestId('usage-filter-opencode')).toBeInTheDocument();
  });
});
