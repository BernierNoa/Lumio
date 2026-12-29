// @vitest-environment jsdom
import {
  DEFAULT_ORCHESTRATOR_CONFIG,
  DEFAULT_SETTINGS,
  type OrchestratorConfig,
  type OrchestratorSessionState,
} from '@lumio/protocol';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OrchestratorConfigModal,
  slugifyWorkerId,
} from '../src/renderer/src/code/OrchestratorConfigModal';
import { OrchestratorPanel } from '../src/renderer/src/code/OrchestratorPanel';
import { describeTool } from '../src/renderer/src/code/tools';

afterEach(cleanup);

describe('Orchestrateur UI', () => {
  it('génère des identifiants ouvriers uniques et propres', () => {
    const existing = new Set(['haiku', 'haiku-2']);
    expect(slugifyWorkerId('Haiku', existing)).toBe('haiku-3');
    expect(slugifyWorkerId('DeepSeek V4.1 Flash (Gratuit)', new Set())).toBe(
      'deepseek-v4-1-flash-gratuit',
    );
  });

  it('formate lisiblement les appels MCP lumio_orchestrator dans les cartes d’outils', () => {
    const planned = describeTool({
      name: 'mcp__lumio_orchestrator__plan_tasks',
      input: { tasks: [{ id: 't1', title: 'A' }, { id: 't2', title: 'B' }] },
    });
    expect(planned.server).toBe('Orchestrateur');
    expect(planned.title).toBe('Planifier les tâches');
    expect(planned.summary).toBe('2 sous-tâches');

    const run = describeTool({
      name: 'mcp__lumio_orchestrator__run_subagents',
      input: {
        tasks: [
          { workerId: 'haiku', title: 'Tests' },
          { workerId: 'deepseek-flash', title: 'Docs' },
        ],
      },
    });
    expect(run.title).toBe('Lancer 2 sous-agents');
    expect(run.summary).toContain('haiku: Tests');
  });

  it('permet d’activer l’orchestrateur, d’ajouter, basculer et supprimer des modèles ouvriers', () => {
    let latestConfig: OrchestratorConfig = structuredClone(DEFAULT_ORCHESTRATOR_CONFIG);
    const onToggleSession = vi.fn();
    const onUpdateConfig = vi.fn((next: OrchestratorConfig) => {
      latestConfig = next;
    });

    const { rerender } = render(
      <OrchestratorConfigModal
        sessionEnabled={false}
        working={false}
        config={latestConfig}
        settings={DEFAULT_SETTINGS}
        providers={[]}
        onToggleSession={onToggleSession}
        onUpdateConfig={onUpdateConfig}
        onClose={vi.fn()}
      />,
    );

    // Activer pour cette session
    fireEvent.click(screen.getByTestId('orchestrator-session-toggle'));
    expect(onToggleSession).toHaveBeenCalledWith(true);

    // Changer le parallélisme à 5
    fireEvent.click(screen.getByTestId('orchestrator-parallel-5'));
    expect(latestConfig.maxParallel).toBe(5);

    // Ouvrir le formulaire d'ajout et ajouter un modèle personnalisé
    fireEvent.click(screen.getByTestId('orchestrator-add-worker-btn'));
    fireEvent.click(screen.getByTestId('orchestrator-new-model'));
    fireEvent.click(screen.getByText('Autre identifiant…'));
    fireEvent.change(screen.getByTestId('orchestrator-new-custom-model'), {
      target: { value: 'qwen3-coder:14b' },
    });
    fireEvent.change(screen.getByTestId('orchestrator-new-label'), {
      target: { value: 'Qwen Rapide' },
    });
    fireEvent.change(screen.getByTestId('orchestrator-new-role'), {
      target: { value: 'Refactoring local gratuit' },
    });
    fireEvent.click(screen.getByTestId('orchestrator-save-worker'));

    expect(latestConfig.workers.some((w) => w.model === 'qwen3-coder:14b')).toBe(true);

    rerender(
      <OrchestratorConfigModal
        sessionEnabled={true}
        working={false}
        config={latestConfig}
        settings={DEFAULT_SETTINGS}
        providers={[]}
        onToggleSession={onToggleSession}
        onUpdateConfig={onUpdateConfig}
        onClose={vi.fn()}
      />,
    );

    // Désactiver un worker puis le supprimer
    fireEvent.click(screen.getByTestId('orchestrator-worker-toggle-qwen-rapide'));
    expect(latestConfig.workers.find((w) => w.id === 'qwen-rapide')?.enabled).toBe(false);

    fireEvent.click(screen.getByTestId('orchestrator-worker-remove-qwen-rapide'));
    expect(latestConfig.workers.some((w) => w.id === 'qwen-rapide')).toBe(false);
  });

  it('affiche les tâches, sous-agents actifs, métriques de coût et permet d’arrêter un sous-agent', () => {
    const onStopRun = vi.fn();
    const onConfigure = vi.fn();
    const state: OrchestratorSessionState = {
      sessionId: 's1',
      tasks: [
        {
          id: 't1',
          title: 'Refactoriser le parser',
          workerId: 'haiku',
          status: 'completed',
          dependsOn: [],
          note: 'Tests au vert',
          latestRunId: 'run_1',
          updatedAt: 1000,
        },
        {
          id: 't2',
          title: 'Écrire les tests E2E',
          workerId: 'gpt-mini',
          status: 'in_progress',
          dependsOn: ['t1'],
          latestRunId: 'run_2',
          updatedAt: 2000,
        },
      ],
      runs: [
        {
          id: 'run_1',
          sessionId: 's1',
          taskId: 't1',
          title: 'Refactoriser le parser',
          prompt: 'Refactore',
          workerId: 'haiku',
          workerLabel: 'Claude Haiku 5.5',
          provider: 'claude',
          model: 'claude-haiku-5-5',
          effort: null,
          readOnly: false,
          status: 'completed',
          activity: 'Terminé',
          report: 'Parser simplifié dans src/parser.ts',
          error: null,
          tools: [{ name: 'Edit', summary: 'src/parser.ts' }],
          filesTouched: ['src/parser.ts'],
          inputTokens: 1200,
          outputTokens: 300,
          costUsd: 0.0015,
          startedAt: 1000,
          endedAt: 4200,
          durationMs: 3200,
        },
        {
          id: 'run_2',
          sessionId: 's1',
          taskId: 't2',
          title: 'Écrire les tests E2E',
          prompt: 'Ajoute les tests',
          workerId: 'gpt-mini',
          workerLabel: 'GPT-5.4 Mini',
          provider: 'codex',
          model: 'gpt-5.4-mini',
          effort: 'medium',
          readOnly: false,
          status: 'running',
          activity: 'Edit test/e2e.test.ts',
          report: '',
          error: null,
          tools: [],
          filesTouched: [],
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
          startedAt: 2000,
          endedAt: null,
          durationMs: 0,
        },
      ],
    };

    render(
      <OrchestratorPanel
        state={state}
        enabled={true}
        activeWorkerCount={4}
        onConfigure={onConfigure}
        onStopRun={onStopRun}
        onClear={vi.fn()}
      />,
    );

    expect(screen.getByTestId('orchestrator-task-t1').getAttribute('data-status')).toBe('completed');
    expect(screen.getByTestId('orchestrator-task-t2').getAttribute('data-status')).toBe(
      'in_progress',
    );
    expect(screen.getByTestId('orchestrator-metrics').textContent).toContain('$0.0015');
    expect(screen.getByTestId('orchestrator-metrics').textContent).toContain('1 actif');

    // Arrêter le sous-agent actif
    fireEvent.click(screen.getByTestId('orchestrator-stop-run_2'));
    expect(onStopRun).toHaveBeenCalledWith('run_2');

    // Ouvrir le rapport d'un sous-agent terminé
    const run1Card = screen.getByTestId('orchestrator-run-run_1');
    fireEvent.click(run1Card.querySelector('button')!);
    expect(run1Card.textContent).toContain('Parser simplifié dans src/parser.ts');
    expect(run1Card.textContent).toContain('src/parser.ts');
  });
});
