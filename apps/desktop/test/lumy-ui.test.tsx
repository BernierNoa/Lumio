// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LumyOrb } from '../src/renderer/src/lumy/LumyOrb';
import { LumyPresenceCore, resolvePresenceMode } from '../src/renderer/src/lumy/LumyPresenceCore';
import { LumySettingsTab } from '../src/renderer/src/lumy/LumySettingsTab';
import { LumyStage } from '../src/renderer/src/lumy/LumyStage';
import { LumySwitch } from '../src/renderer/src/lumy/lumy-shared';
import type { LumyProfile, LumyStagePresentation } from '@lumio/protocol';

const { mockUpdateProfile } = vi.hoisted(() => ({
  mockUpdateProfile: vi.fn(async () => {}),
}));
const mockProfile: LumyProfile = {
  id: 'default',
  name: 'Lumy',
  handle: 'lumy',
  orbStyle: 'orb',
  tagline: '',
  personality: '',
  instructions: '',
  rules: [],
  autonomy: 'balanced',
  provider: 'claude',
  model: 'claude-sonnet',
  fastMode: true,
  fastModel: null,
  effort: 'medium',
  projectId: null,
  memoryMode: 'read',
  mcpEnabled: false,
  heartbeatEnabled: false,
  heartbeatCron: '',
  mainSessionId: 'main-session',
  lastHeartbeatAt: null,
  nextHeartbeatAt: null,
  createdAt: 1,
  updatedAt: 1,
};

vi.mock('../src/renderer/src/lumy/hooks', () => ({
  useLumy: (selector?: (s: unknown) => unknown) => {
    const state = {
      snapshot: { profile: mockProfile },
      updateProfile: mockUpdateProfile,
      resetMainSession: vi.fn(async () => {}),
    };
    return selector ? selector(state) : state;
  },
}));

vi.mock('../src/renderer/src/chat/runtime', () => ({
  useChat: (selector?: (s: unknown) => unknown) => {
    const state = { providers: [], projects: {} };
    return selector ? selector(state) : state;
  },
  useRuntime: (selector?: (s: unknown) => unknown) => {
    const state = {
      settings: {},
      lumy: { updateProfile: mockUpdateProfile },
    };
    return selector ? selector(state) : state;
  },
}));

vi.mock('../src/renderer/src/lumy/LumyPcSettings', () => ({
  LumyPcSettings: () => null,
}));

vi.mock('../src/renderer/src/lumy/LumyPresenceSettings', () => ({
  LumyPresenceSettings: () => null,
}));

describe('LumyOrb', () => {
  const styles = ['orb', 'spark', 'prism', 'halo'] as const;

  it.each(styles)('rend le style « %s » avec un SVG et un libellé d’état', (style) => {
    const { container, unmount } = render(<LumyOrb style={style} status="idle" />);
    const orb = screen.getByTestId('lumy-orb');
    expect(orb).toHaveAttribute('role', 'img');
    expect(orb).toHaveAttribute('aria-label', 'Lumy — En veille');
    expect(orb).toHaveAttribute('data-status', 'idle');
    expect(container.querySelector('svg')).not.toBeNull();
    unmount();
  });

  it('applique la taille xs (size-6 pour la boîte, size-1.5 pour le point)', () => {
    const { container } = render(<LumyOrb style="orb" status="idle" size="xs" />);
    expect(screen.getByTestId('lumy-orb').className).toContain('size-6');
    expect(container.querySelector('.size-1\\.5')).not.toBeNull();
  });

  it('masque le point de statut avec showDot={false}', () => {
    const { container, rerender } = render(<LumyOrb style="orb" status="working" />);
    expect(container.querySelector('.border-panel')).not.toBeNull();
    rerender(<LumyOrb style="orb" status="working" showDot={false} />);
    expect(container.querySelector('.border-panel')).toBeNull();
  });

  it('génère des identifiants de gradients SVG uniques quand plusieurs orbes sont montées', () => {
    const { container } = render(
      <>
        <LumyOrb style="orb" status="idle" />
        <LumyOrb style="orb" status="working" />
        <LumyOrb style="spark" status="waiting_approval" />
      </>,
    );
    const ids = Array.from(container.querySelectorAll('linearGradient, radialGradient')).map(
      (el) => el.getAttribute('id') ?? '',
    );
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('LumySwitch', () => {
  it('expose role="switch" et aria-checked reflétant la valeur', () => {
    const { rerender } = render(
      <LumySwitch checked={false} onChange={() => {}} label="Notifications" />,
    );
    const sw = screen.getByRole('switch', { name: 'Notifications' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    rerender(<LumySwitch checked onChange={() => {}} label="Notifications" />);
    expect(screen.getByRole('switch', { name: 'Notifications' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('bascule la valeur au clic (onChange reçoit la valeur inverse)', () => {
    const onChange = vi.fn();
    render(<LumySwitch checked={false} onChange={onChange} ariaLabel="Auto" testId="sw" />);
    fireEvent.click(screen.getByTestId('sw'));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('mode compact : bouton inline sans largeur pleine', () => {
    render(
      <LumySwitch checked onChange={() => {}} label="Actif" compact testId="compact" />,
    );
    const sw = screen.getByTestId('compact');
    expect(sw).toHaveAttribute('role', 'switch');
    expect(sw.className).toContain('min-h-10');
    expect(sw.className).not.toContain('w-full');
    expect(sw).toHaveTextContent('Actif');
  });

  it('mode disabled : bouton désactivé et clic sans effet', () => {
    const onChange = vi.fn();
    render(
      <LumySwitch checked={false} onChange={onChange} label="Verrouillé" disabled testId="off" />,
    );
    const sw = screen.getByTestId('off');
    expect(sw).toBeDisabled();
    fireEvent.click(sw);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('LumyPresenceCore (icône vivante J.A.R.V.I.S.)', () => {
  it('résout correctement la phase visuelle selon le statut et la voix', () => {
    expect(resolvePresenceMode('idle', 'idle')).toBe('idle');
    expect(resolvePresenceMode('idle', 'listening')).toBe('listening');
    expect(resolvePresenceMode('idle', 'speaking')).toBe('speaking');
    expect(resolvePresenceMode('working', 'idle')).toBe('working');
    expect(resolvePresenceMode('waiting_approval', 'speaking')).toBe('waiting_approval');
  });

  it.each(['orb', 'spark', 'prism', 'halo'] as const)(
    'rend le style « %s » en bouton accessible interactif',
    (style) => {
      const onClick = vi.fn();
      const { unmount } = render(
        <LumyPresenceCore
          style={style}
          status="idle"
          voicePhase="listening"
          audioLevel={0.4}
          name="Lumy"
          onClick={onClick}
        />,
      );
      const core = screen.getByTestId('lumy-presence-core');
      expect(core).toHaveAttribute('data-style', style);
      expect(core).toHaveAttribute('data-mode', 'listening');
      fireEvent.click(core);
      expect(onClick).toHaveBeenCalledTimes(1);
      unmount();
    },
  );
});

describe('LumyStage (scène holographique en direct)', () => {
  const baseStage = (scene: LumyStagePresentation['scene']): LumyStagePresentation => ({
    id: 'st-1',
    title: 'Projection Test',
    scene,
    live: null,
    actions: [],
    pinned: false,
    createdAt: 1,
    updatedAt: 1,
  });

  it('rend une scène diagramme interactive et permet la fermeture', () => {
    const onClose = vi.fn();
    const stage = baseStage({
      kind: 'diagram',
      subtitle: 'Architecture Lumio',
      nodes: [
        { id: 'a', label: 'Lumy', kind: 'core', status: 'active' },
        { id: 'b', label: 'MCP', kind: 'service', status: 'ok' },
      ],
      edges: [{ from: 'a', to: 'b', label: 'tools', animated: true, tone: 'accent' }],
    });
    render(
      <LumyStage
        stage={stage}
        onClose={onClose}
        onStep={() => {}}
        onSaveArtifact={async () => {}}
      />,
    );
    expect(screen.getByTestId('lumy-stage')).toHaveAttribute('data-kind', 'diagram');
    expect(screen.getByText('Projection Test')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('lumy-stage-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('rend une scène télémétrie HUD avec jauges et moteurs', () => {
    const stage = baseStage({
      kind: 'telemetry',
      cpuPercent: 42,
      memUsedMb: 4096,
      memTotalMb: 16384,
      uptimeSec: 7200,
      platform: 'linux',
      activeSessions: 2,
      activeTasks: 1,
      providers: [{ id: 'claude', label: 'Claude', status: 'ok' }],
    });
    render(
      <LumyStage
        stage={stage}
        onClose={() => {}}
        onStep={() => {}}
        onSaveArtifact={async () => {}}
      />,
    );
    expect(screen.getByText('42 %')).toBeInTheDocument();
    expect(screen.getByText('Claude')).toBeInTheDocument();
  });

  it('rend une scène spotlight avec étapes navigables', () => {
    const onStep = vi.fn();
    const stage = baseStage({
      kind: 'spotlight',
      headline: 'Cycle à 4 temps',
      body: 'Explication du cycle moteur.',
      steps: [
        { title: 'Admission', caption: 'Le piston descend.' },
        { title: 'Compression', caption: 'Le mélange est comprimé.' },
      ],
      activeStep: 0,
    });
    render(
      <LumyStage
        stage={stage}
        onClose={() => {}}
        onStep={onStep}
        onSaveArtifact={async () => {}}
      />,
    );
    expect(screen.getByText('Cycle à 4 temps')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Étape suivante' }));
    expect(onStep).toHaveBeenCalledWith(1);
  });
});

describe('LumySettingsTab (mode réactif)', () => {
  it('affiche le toggle lumy-fast-mode activé par défaut et masque lumy-fast-model quand on le désactive', async () => {
    mockUpdateProfile.mockClear();
    render(<LumySettingsTab />);

    const fastModeToggle = screen.getByTestId('lumy-fast-mode');
    expect(fastModeToggle).toBeInTheDocument();
    expect(screen.getByText('Mode réactif (réponses rapides)')).toBeInTheDocument();
    expect(screen.getByTestId('lumy-fast-model')).toBeInTheDocument();
    expect(screen.getByText('Modèle rapide')).toBeInTheDocument();

    fireEvent.click(fastModeToggle);
    expect(screen.queryByTestId('lumy-fast-model')).not.toBeInTheDocument();

    expect(screen.getByTestId('lumy-settings-save')).toBeEnabled();
    fireEvent.click(screen.getByTestId('lumy-settings-save'));
    await waitFor(() => {
      expect(mockUpdateProfile).toHaveBeenCalledWith({ fastMode: false });
    });
  });
});
