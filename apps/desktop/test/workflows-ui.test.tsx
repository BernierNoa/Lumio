// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { WorkflowInfo, WorkflowRun } from '@lumio/protocol';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createChatStore, type ChatStore } from '../src/renderer/src/store';
import { usePendingApprovals } from '../src/renderer/src/workflows/hooks';
import { WorkflowsView } from '../src/renderer/src/workflows/WorkflowsView';
import { WorkflowsController } from '../src/renderer/src/workflows/workflows-controller';

let runtimeMock: {
  store: ChatStore;
  workflows: WorkflowsController;
  agents: { store: { getState: () => { agents: object }; subscribe: () => () => void } };
};

vi.mock('../src/renderer/src/chat/runtime', async () => {
  const { useStore } = await import('zustand');
  return {
    useRuntime: () => runtimeMock,
    useChat: <T,>(selector: (s: ReturnType<ChatStore['getState']>) => T): T =>
      useStore(runtimeMock.store, selector),
  };
});

const NOW = Date.UTC(2026, 11, 10, 9, 0);

const wf = (over: Partial<WorkflowInfo> = {}): WorkflowInfo => ({
  id: 'w1',
  name: 'Mon flux',
  description: '',
  enabled: true,
  trigger: { type: 'manual' },
  steps: [{ type: 'transform', id: 'a', template: 'x' }],
  origin: 'user',
  lastRunAt: null,
  lastStatus: null,
  nextRunAt: null,
  webhook: null,
  pendingApprovals: 0,
  createdAt: 1,
  updatedAt: 1,
  ...over,
});

const waitingRun = (editable: boolean): WorkflowRun => ({
  id: 'run1',
  workflowId: 'w1',
  trigger: 'manual',
  status: 'waiting_approval',
  startedAt: NOW - 60_000,
  endedAt: null,
  currentStepId: null,
  results: [
    { stepId: 'resume', status: 'success', output: 'brouillon', error: null, durationMs: 10 },
    { stepId: 'ok', status: 'waiting', output: 'brouillon', error: null, durationMs: 0 },
  ],
  error: null,
  waiting: {
    stepId: 'ok',
    prompt: 'Envoyer le résumé ?',
    content: 'brouillon',
    editable,
    expiresAt: NOW + 30 * 60_000,
  },
});

let request: ReturnType<typeof vi.fn>;

function mount(workflow: WorkflowInfo, runs: WorkflowRun[] = [], secret?: string) {
  const store = createChatStore();
  store.setState({ now: NOW });
  request = vi
    .fn()
    .mockResolvedValue({ type: 'reply', id: '1', command: 'workflow.runs', data: { runs } });
  const workflows = new WorkflowsController(
    { request, subscribe: () => () => undefined, httpBase: 'https://lumio.example/' } as never,
    store,
  );
  workflows.store.setState({
    workflows: { [workflow.id]: workflow },
    runs: { [workflow.id]: runs },
    loaded: true,
    openId: workflow.id,
    webhookSecrets: secret ? { [workflow.id]: secret } : {},
  });
  runtimeMock = {
    store,
    workflows,
    agents: { store: { getState: () => ({ agents: {} }), subscribe: () => () => undefined } },
  };
  return render(<WorkflowsView />);
}

beforeEach(() => {
  // jsdom : pas de presse-papiers par défaut.
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(cleanup);

describe('Workflows v2 — validation humaine', () => {
  it('badge dans la liste et dans le total de l’onglet', () => {
    mount(wf({ pendingApprovals: 2 }), [waitingRun(true)]);
    expect(screen.getByTestId('wf-pending-Mon flux')).toHaveTextContent('2');
    function Total() {
      return <span data-testid="total">{usePendingApprovals()}</span>;
    }
    render(<Total />);
    expect(screen.getByTestId('total')).toHaveTextContent('2');
  });

  it('Éditer & approuver envoie le contenu modifié', async () => {
    mount(wf({ pendingApprovals: 1 }), [waitingRun(true)]);
    const banner = screen.getByTestId('wf-approval');
    expect(banner).toHaveTextContent('Envoyer le résumé ?');
    expect(within(banner).getByTestId('wf-approval-preview')).toHaveTextContent('brouillon');
    fireEvent.click(within(banner).getByTestId('wf-approval-edit'));
    fireEvent.change(within(banner).getByTestId('wf-approval-content'), {
      target: { value: 'version corrigée' },
    });
    request.mockResolvedValueOnce({
      type: 'reply',
      id: '2',
      command: 'workflow.approval.resolve',
      data: { run: { ...waitingRun(true), status: 'running', waiting: null } },
    });
    fireEvent.click(within(banner).getByTestId('wf-approve'));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        type: 'workflow.approval.resolve',
        runId: 'run1',
        decision: 'approve',
        content: 'version corrigée',
      }),
    );
    // Le run n'attend plus : le bandeau disparaît.
    await waitFor(() => expect(screen.queryByTestId('wf-approval')).toBeNull());
  });

  it('Approuver sans modifier n’envoie pas de contenu ; pas d’édition si non modifiable', async () => {
    mount(wf({ pendingApprovals: 1 }), [waitingRun(false)]);
    const banner = screen.getByTestId('wf-approval');
    expect(within(banner).queryByTestId('wf-approval-edit')).toBeNull();
    request.mockResolvedValueOnce({
      type: 'reply',
      id: '2',
      command: 'workflow.approval.resolve',
      data: { run: { ...waitingRun(false), status: 'running', waiting: null } },
    });
    fireEvent.click(within(banner).getByTestId('wf-approve'));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        type: 'workflow.approval.resolve',
        runId: 'run1',
        decision: 'approve',
      }),
    );
  });

  it('Rejeter avec motif', async () => {
    mount(wf({ pendingApprovals: 1 }), [waitingRun(true)]);
    const banner = screen.getByTestId('wf-approval');
    fireEvent.click(within(banner).getByTestId('wf-reject'));
    fireEvent.change(within(banner).getByLabelText('Motif du rejet'), {
      target: { value: 'trop long' },
    });
    request.mockResolvedValueOnce({
      type: 'reply',
      id: '3',
      command: 'workflow.approval.resolve',
      data: { run: { ...waitingRun(true), status: 'cancelled', waiting: null } },
    });
    fireEvent.click(within(banner).getByTestId('wf-approval-confirm-reject'));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        type: 'workflow.approval.resolve',
        runId: 'run1',
        decision: 'reject',
        reason: 'trop long',
      }),
    );
  });
});

describe('Workflows v2 — webhook', () => {
  const hook = wf({
    trigger: { type: 'webhook', responseMode: 'async' },
    webhook: { path: '/api/webhooks/workflows/w1', hasSecret: true },
  });

  it('affiche l’URL, copie, et montre le secret uniquement s’il vient d’être généré', async () => {
    mount(hook, [], 'whsec_abc123');
    expect(screen.getByTestId('wf-webhook-url')).toHaveTextContent(
      'https://lumio.example/api/webhooks/workflows/w1',
    );
    expect(screen.getByTestId('wf-webhook-secret')).toHaveTextContent('whsec_abc123');
    fireEvent.click(screen.getByRole('button', { name: 'Copier l’URL du webhook' }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        'https://lumio.example/api/webhooks/workflows/w1',
      ),
    );
    cleanup();
    mount(hook);
    expect(screen.queryByTestId('wf-webhook-secret')).toBeNull();
    expect(screen.getByTestId('wf-webhook')).toHaveTextContent(
      /qu’à la création ou à la régénération/,
    );
  });

  it('régénération du secret après confirmation', async () => {
    mount(hook);
    request.mockResolvedValueOnce({
      type: 'reply',
      id: '9',
      command: 'workflow.webhook.rotate',
      data: { workflow: hook, secret: 'whsec_nouveau' },
    });
    fireEvent.click(screen.getByTestId('wf-webhook-rotate'));
    fireEvent.click(screen.getByRole('button', { name: 'Régénérer' }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({ type: 'workflow.webhook.rotate', workflowId: 'w1' }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('wf-webhook-secret')).toHaveTextContent('whsec_nouveau'),
    );
  });
});

describe('Workflows v2 — éditeur et historique', () => {
  it('ajoute un bloc parallèle ; pas de validation humaine ni d’imbrication illimitée dedans', () => {
    mount(wf());
    const add = screen.getByTestId('wf-add-step');
    fireEvent.click(within(add).getByRole('button', { name: /Parallèle/ }));
    const par = screen.getByTestId('wf-add-par-step1');
    expect(within(par).queryByRole('button', { name: /Validation humaine/ })).toBeNull();
    expect(within(par).getByRole('button', { name: /Si \/ sinon/ })).toBeInTheDocument();
    fireEvent.click(within(par).getByRole('button', { name: /IA/ }));
    expect(screen.getByTestId('wf-substep-step2')).toBeInTheDocument();
    // Le champ de sortie structurée apparaît sur l'étape IA.
    expect(screen.getByTestId('wf-output-schema')).toBeInTheDocument();
  });

  it('schéma de sortie : JSON invalide signalé, valide accepté', () => {
    mount(
      wf({
        steps: [
          { type: 'ai', id: 'ia', prompt: 'x', provider: 'claude', model: null, effort: null },
        ],
      }),
    );
    const area = screen.getByTestId('wf-output-schema');
    fireEvent.change(area, { target: { value: '{pas du json' } });
    expect(screen.getByText(/JSON invalide/)).toBeInTheDocument();
    fireEvent.change(area, { target: { value: '{"type":"object"}' } });
    expect(screen.queryByText(/JSON invalide/)).toBeNull();
    expect(screen.getByTestId('wf-save')).toBeEnabled();
  });

  it('historique : branche, parallèle imbriqué, JSON formaté, sortie échappée (pas de HTML)', () => {
    const workflow = wf({
      steps: [
        {
          type: 'branch',
          id: 'check',
          value: 'x',
          operator: 'not_empty',
          operand: '',
          then: [{ type: 'transform', id: 'a', template: 'x' }],
        },
        {
          type: 'parallel',
          id: 'par',
          failFast: false,
          steps: [{ type: 'transform', id: 'p1', template: 'x' }],
        },
      ],
    });
    const run: WorkflowRun = {
      id: 'r',
      workflowId: 'w1',
      trigger: 'webhook',
      status: 'success',
      startedAt: NOW,
      endedAt: NOW + 5,
      currentStepId: null,
      results: [
        {
          stepId: 'check',
          status: 'success',
          output: 'o',
          error: null,
          durationMs: 5,
          branch: 'then',
        },
        {
          stepId: 'a',
          status: 'success',
          output: '<img src=x onerror=alert(1)>',
          error: null,
          durationMs: 5,
          parentId: 'check',
        },
        {
          stepId: 'par',
          status: 'success',
          output: '{}',
          error: null,
          durationMs: 5,
          json: { p1: { titre: 'ok' } },
        },
        {
          stepId: 'p1',
          status: 'success',
          output: 'o',
          error: null,
          durationMs: 5,
          parentId: 'par',
          json: { titre: 'ok' },
        },
      ],
      error: null,
    };
    const { container } = mount(workflow, [run]);
    fireEvent.click(screen.getByRole('tab', { name: /Historique/ }));
    fireEvent.click(screen.getByRole('button', { name: /webhook/ }));
    expect(screen.getByTestId('wf-result-check')).toHaveTextContent(/branche « alors »/);
    expect(screen.getByTestId('wf-result-par')).toHaveTextContent(/en parallèle/);
    // Sous-étapes imbriquées sous leur conteneur.
    expect(
      within(screen.getByTestId('wf-result-check')).getByTestId('wf-result-a'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('wf-result-par')).getByTestId('wf-result-p1'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('wf-json-p1').textContent).toBe('{\n  "titre": "ok"\n}');
    // La sortie est du texte : aucune balise injectée.
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByTestId('wf-result-a')).toHaveTextContent('<img src=x onerror=alert(1)>');
  });
});
