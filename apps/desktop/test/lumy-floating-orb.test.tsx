// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { LumyApproval, LumyProfile, LumySnapshot } from '@lumio/protocol';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { LumyState } from '../src/renderer/src/lumy/lumy-controller';
import { LumyFloatingOrb } from '../src/renderer/src/lumy/LumyFloatingOrb';
import type { Route } from '../src/renderer/src/router';
import { createChatStore, type ChatStore } from '../src/renderer/src/store';
import type { VoiceUiState } from '../src/renderer/src/voice/voice-controller';

let runtimeMock: {
  store: ChatStore;
  lumy: { store: StoreApi<LumyState>; mainSessionId: () => Promise<string> };
  voice: {
    toggleLumyVoice: ReturnType<typeof vi.fn>;
    stopLumyVoice: ReturnType<typeof vi.fn>;
    answerAsk: ReturnType<typeof vi.fn>;
  };
  controller: {
    selectCode: ReturnType<typeof vi.fn>;
  };
};

const VOICE_DEFAULTS: VoiceUiState = {
  status: null,
  systemVoices: [],
  mics: [],
  phase: 'idle',
  voiceChatOpen: false,
  lumyVoiceActive: false,
  dictating: false,
  muted: false,
  pttPressed: false,
  level: 0,
  liveTranscript: '',
  liveReply: '',
  speakingMessageId: null,
  previewingVoiceId: null,
  announcement: null,
  ask: null,
  wakeEnabled: false,
  wakeListening: false,
  wakeError: null,
  woken: false,
  downloads: {},
  error: null,
};

let voiceState: VoiceUiState = { ...VOICE_DEFAULTS };
const voiceListeners = new Set<() => void>();

function subscribeVoice(listener: () => void): () => void {
  voiceListeners.add(listener);
  return () => {
    voiceListeners.delete(listener);
  };
}

function patchVoice(patch: Partial<VoiceUiState>): void {
  voiceState = { ...voiceState, ...patch };
  for (const listener of voiceListeners) listener();
}

vi.mock('../src/renderer/src/chat/runtime', async () => {
  const { useStore } = await import('zustand');
  const { useSyncExternalStore } = await import('react');
  return {
    useRuntime: () => runtimeMock,
    useChat: <T,>(selector: (s: ReturnType<ChatStore['getState']>) => T): T =>
      useStore(runtimeMock.store, selector),
    useVoice: <T,>(selector: (s: VoiceUiState) => T): T =>
      useSyncExternalStore(
        subscribeVoice,
        () => selector(voiceState),
        () => selector(voiceState),
      ),
  };
});

const makeProfile = (over: Partial<LumyProfile> = {}): LumyProfile => ({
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
  ...over,
});

const makeSnapshot = (over: Partial<LumySnapshot> = {}): LumySnapshot => ({
  profile: makeProfile(),
  status: 'idle',
  unreadCount: 0,
  pendingApprovalsCount: 0,
  activeTasksCount: 0,
  sessionIds: [],
  tasks: [],
  routines: [],
  approvals: [],
  inbox: [],
  spaces: [],
  stage: null,
  ...over,
});

const makeApproval = (over: Partial<LumyApproval> = {}): LumyApproval => ({
  id: 'approval-1',
  title: 'Envoyer le rapport',
  action: 'send',
  reason: '',
  riskLevel: 'low',
  payload: '',
  status: 'pending',
  taskId: null,
  routineId: null,
  sessionId: null,
  decisionNote: '',
  decidedAt: null,
  createdAt: 1,
  expiresAt: null,
  ...over,
});

function mount(options: {
  route?: Route;
  floatingOrb?: boolean;
  snapshot?: Partial<LumySnapshot>;
  voice?: Partial<VoiceUiState>;
} = {}) {
  const store = createChatStore();
  store.setState((s) => ({
    settings: {
      ...s.settings,
      lumyPresence: { ...s.settings.lumyPresence, floatingOrb: options.floatingOrb ?? true },
    },
  }));
  const lumyStore = createStore<LumyState>(() => ({
    snapshot: makeSnapshot(options.snapshot),
    loaded: true,
    busy: false,
    error: null,
    capture: null,
  }));
  const mainSessionId = vi.fn(async () => 'main-created');
  const toggleLumyVoice = vi.fn();
  const stopLumyVoice = vi.fn();
  const answerAsk = vi.fn(async () => {});
  const selectCode = vi.fn(async () => {});
  voiceState = { ...VOICE_DEFAULTS, ...options.voice };
  runtimeMock = {
    store,
    lumy: { store: lumyStore, mainSessionId },
    voice: { toggleLumyVoice, stopLumyVoice, answerAsk },
    controller: { selectCode },
  };
  const view = render(<LumyFloatingOrb route={options.route ?? 'chat'} />);
  return {
    ...view,
    store,
    lumyStore,
    mainSessionId,
    toggleLumyVoice,
    stopLumyVoice,
    answerAsk,
    selectCode,
  };
}

beforeEach(() => {
  voiceListeners.clear();
  voiceState = { ...VOICE_DEFAULTS };
  try {
    window.localStorage.clear();
  } catch {
    /* ignore */
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LumyFloatingOrb', () => {
  it('reste masquée sur la route lumy', () => {
    mount({ route: 'lumy' });
    expect(screen.queryByTestId('lumy-floating-orb')).toBeNull();
  });

  it('reste masquée si le réglage est désactivé mais réapparaît si la voix est active', () => {
    mount({ floatingOrb: false });
    expect(screen.queryByTestId('lumy-floating-orb')).toBeNull();
    act(() => patchVoice({ lumyVoiceActive: true, phase: 'listening' }));
    expect(screen.getByTestId('lumy-floating-orb')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Arrêter l’écoute' })).toBeInTheDocument();
  });

  it('appelle toggleLumyVoice avec la session principale au clic', async () => {
    const view = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Parler à Lumy' }));
    await waitFor(() => expect(view.toggleLumyVoice).toHaveBeenCalledTimes(1));
    expect(view.toggleLumyVoice).toHaveBeenCalledWith('main-session', {
      model: 'claude-sonnet',
      provider: 'claude',
      effort: 'medium',
    });
    expect(view.mainSessionId).not.toHaveBeenCalled();
  });

  it('crée la session principale si son identifiant manque dans le profil', async () => {
    const view = mount({ snapshot: { profile: makeProfile({ mainSessionId: null }) } });
    fireEvent.click(screen.getByRole('button', { name: 'Parler à Lumy' }));
    await waitFor(() => expect(view.mainSessionId).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.toggleLumyVoice).toHaveBeenCalledTimes(1));
    expect(view.toggleLumyVoice).toHaveBeenCalledWith('main-created', {
      model: 'claude-sonnet',
      provider: 'claude',
      effort: 'medium',
    });
  });

  it('un glisser de plus de 5 px n’appelle pas toggleLumyVoice et mémorise la position', async () => {
    const view = mount();
    const orb = screen.getByRole('button', { name: 'Parler à Lumy' });
    fireEvent.pointerDown(orb, { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(orb, { clientY: 220, pointerId: 1 });
    fireEvent.pointerUp(orb, { clientY: 220, pointerId: 1 });
    fireEvent.click(orb);
    expect(view.toggleLumyVoice).not.toHaveBeenCalled();
    const stored = Number(window.localStorage.getItem('lumio.lumyOrbY'));
    expect(stored).toBeGreaterThan(0.7);
    expect(stored).toBeLessThanOrEqual(0.85);
  });

  it('affiche une annonce en cours dans la bulle', () => {
    mount({ floatingOrb: false, voice: { announcement: 'Mission terminée.' } });
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Mission terminée.');
    expect(screen.getByRole('button', { name: 'Ouvrir Lumy' })).toBeInTheDocument();
  });

  it('le bouton d’arrêt appelle stopLumyVoice et les états vocaux sont affichés', () => {
    const view = mount({
      voice: {
        lumyVoiceActive: true,
        phase: 'speaking',
        liveTranscript: 'Quel temps fait-il ?',
        liveReply: 'Il fait beau aujourd’hui.',
      },
    });
    expect(screen.getByRole('status')).toHaveTextContent('Parle…');
    expect(screen.getByRole('status')).toHaveTextContent('Quel temps fait-il ?');
    expect(screen.getByRole('status')).toHaveTextContent('Il fait beau aujourd’hui.');
    fireEvent.click(screen.getByRole('button', { name: 'Arrêter la voix de Lumy' }));
    expect(view.stopLumyVoice).toHaveBeenCalledTimes(1);
  });

  it('affiche la confirmation en attente et permet de la masquer jusqu’à la suivante', () => {
    const view = mount({
      snapshot: { status: 'waiting_approval', approvals: [makeApproval()] },
    });
    expect(screen.getByRole('status')).toHaveTextContent('Confirmation requise');
    expect(screen.getByRole('status')).toHaveTextContent('Envoyer le rapport');
    fireEvent.click(screen.getByRole('button', { name: 'Masquer la confirmation' }));
    expect(screen.queryByRole('status')).toBeNull();

    act(() => {
      view.lumyStore.setState((s) =>
        s.snapshot
          ? {
              snapshot: {
                ...s.snapshot,
                approvals: [makeApproval({ id: 'approval-2', title: 'Supprimer le dossier' })],
              },
            }
          : s,
      );
    });
    expect(screen.getByRole('status')).toHaveTextContent('Supprimer le dossier');
  });

  it('affiche la question complète avec les boutons Oui et Non', () => {
    const text =
      'La session « API » veut exécuter la commande : git push origin main --force-with-lease. Tu autorises ?';
    mount({
      voice: {
        ask: {
          id: 'ask-1',
          text,
          canApprove: true,
          sessionId: null,
          listening: true,
        },
      },
    });
    expect(screen.getByRole('status')).toHaveTextContent(text);
    expect(screen.getByRole('status')).toHaveTextContent('Je t’écoute : oui ou non ?');
    expect(screen.getByRole('button', { name: 'Oui' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Non' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Répondre à Lumy' })).toBeInTheDocument();
  });

  it('masque Oui quand canApprove est faux', () => {
    mount({
      voice: {
        ask: {
          id: 'ask-1',
          text: 'Puis-je continuer ?',
          canApprove: false,
          sessionId: null,
          listening: false,
        },
      },
    });
    expect(screen.queryByRole('button', { name: 'Oui' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Non' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('À valider à l’écran.');
  });

  it('affiche les autres aides selon listening et canApprove', () => {
    mount({
      voice: {
        ask: {
          id: 'ask-1',
          text: 'Question ?',
          canApprove: false,
          sessionId: null,
          listening: true,
        },
      },
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Je t’écoute : dis non, ou réponds à l’écran.',
    );
  });

  it('transmet les réponses Oui et Non à answerAsk', () => {
    const view = mount({
      voice: {
        ask: {
          id: 'ask-1',
          text: 'Tu autorises ?',
          canApprove: true,
          sessionId: null,
          listening: false,
        },
      },
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Clique sur l’orbe pour répondre à la voix.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Oui' }));
    expect(view.answerAsk).toHaveBeenCalledWith('approved');
    fireEvent.click(screen.getByRole('button', { name: 'Non' }));
    expect(view.answerAsk).toHaveBeenCalledWith('rejected');
  });

  it('affiche la bulle et l’orbe même si floatingOrb est désactivé', () => {
    mount({
      floatingOrb: false,
      voice: {
        ask: {
          id: 'ask-1',
          text: 'Tu autorises ?',
          canApprove: true,
          sessionId: null,
          listening: false,
        },
      },
    });
    expect(screen.getByRole('status')).toHaveTextContent('Tu autorises ?');
    expect(screen.getByRole('button', { name: 'Répondre à Lumy' })).toBeInTheDocument();
  });

  it('remplace l’annonce et la confirmation en attente sans doublon', () => {
    mount({
      snapshot: { status: 'waiting_approval', approvals: [makeApproval()] },
      voice: {
        lumyVoiceActive: true,
        phase: 'listening',
        announcement: 'Texte annoncé',
        ask: {
          id: 'ask-1',
          text: 'Tu autorises ?',
          canApprove: true,
          sessionId: null,
          listening: false,
        },
      },
    });
    const status = screen.getByRole('status');
    expect(status).not.toHaveTextContent('Confirmation requise');
    expect(status).not.toHaveTextContent('Texte annoncé');
    expect(screen.getAllByText('Tu autorises ?')).toHaveLength(1);
  });

  it('« Voir la session » navigue vers code et sélectionne la session', () => {
    const view = mount({
      voice: {
        ask: {
          id: 'ask-1',
          text: 'Tu autorises ?',
          canApprove: true,
          sessionId: 'code-42',
          listening: false,
        },
      },
    });
    expect(screen.queryByRole('button', { name: 'Ouvrir Lumy' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Voir la session' }));
    expect(window.location.hash).toBe('#/code');
    expect(view.selectCode).toHaveBeenCalledWith('code-42');
  });

  it('micro de veille ouvert : l’orbe s’affiche avec un témoin, même masquée dans les réglages', () => {
    mount({ floatingOrb: false, voice: { wakeListening: true } });
    expect(screen.getByTestId('lumy-wake-indicator')).toBeInTheDocument();
    act(() => patchVoice({ wakeListening: false }));
    expect(screen.queryByTestId('lumy-floating-orb')).toBeNull();
  });
});
