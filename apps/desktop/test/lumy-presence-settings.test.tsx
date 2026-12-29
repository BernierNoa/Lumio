// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  DEFAULT_LUMY_PRESENCE,
  DEFAULT_SETTINGS,
  type AppSettings,
  type LumyPresenceSettings,
} from '@lumio/protocol';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LumyPresenceSettings as LumyPresenceSettingsCard } from '../src/renderer/src/lumy/LumyPresenceSettings';
import { createChatStore, type ChatStore } from '../src/renderer/src/store';

const wake = { wakeEnabled: false, wakeError: null as string | null, status: null as object | null };
const setWakeEnabled = vi.fn();
let runtimeMock: {
  app: { updateSettings: ReturnType<typeof vi.fn> };
  store: ChatStore;
  voice: { canWake: boolean; setWakeEnabled: typeof setWakeEnabled };
};

vi.mock('../src/renderer/src/chat/runtime', async () => {
  const { useStore } = await import('zustand');
  return {
    useRuntime: () => runtimeMock,
    useChat: <T,>(selector: (s: ReturnType<ChatStore['getState']>) => T): T =>
      useStore(runtimeMock.store, selector),
    useVoice: <T,>(selector: (s: typeof wake) => T): T => selector(wake),
  };
});

afterEach(() => {
  cleanup();
  setWakeEnabled.mockClear();
  Object.assign(wake, { wakeEnabled: false, wakeError: null, status: null });
});

function mount(over: Partial<LumyPresenceSettings> = {}) {
  const store = createChatStore();
  store.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      lumyPresence: { ...DEFAULT_LUMY_PRESENCE, ...over },
    },
  });
  const updateSettings = vi.fn(async (patch: Partial<AppSettings>) => {
    if (patch.lumyPresence) {
      const next = patch.lumyPresence;
      store.setState((s) => ({ settings: { ...s.settings, lumyPresence: next } }));
    }
  });
  runtimeMock = { store, app: { updateSettings }, voice: { canWake: false, setWakeEnabled } };
  render(
    <form onSubmit={(e) => e.preventDefault()}>
      <LumyPresenceSettingsCard />
    </form>,
  );
  return { updateSettings, store };
}

describe('LumyPresenceSettings', () => {
  it('couper la parole envoie l’objet lumyPresence complet avec speech: false', () => {
    const { updateSettings } = mount({
      floatingOrb: true,
      speech: true,
      minImportance: 'high',
      quietHours: true,
      quietStart: '22:30',
      quietEnd: '07:15',
    });
    fireEvent.click(screen.getByTestId('lumy-presence-speech'));
    expect(updateSettings).toHaveBeenCalledTimes(1);
    expect(updateSettings).toHaveBeenCalledWith({
      lumyPresence: {
        floatingOrb: true,
        speech: false,
        minImportance: 'high',
        quietHours: true,
        quietStart: '22:30',
        quietEnd: '07:15',
        watchSessions: true,
        watchCi: true,
        watchQuota: true,
        autoListen: false,
      },
    });
    expect(screen.queryByTestId('lumy-presence-speech-options')).toBeNull();
  });

  it('masque les options de parole si speech est false', () => {
    mount({ speech: false });
    expect(screen.queryByTestId('lumy-presence-importance')).toBeNull();
    expect(screen.queryByTestId('lumy-presence-quiet-hours')).toBeNull();
    expect(screen.queryByTestId('lumy-presence-quiet-start')).toBeNull();
    expect(screen.queryByTestId('lumy-presence-quiet-end')).toBeNull();
  });

  it('n’envoie pas une heure vide mais envoie une heure valide', () => {
    const { updateSettings } = mount();
    const start = screen.getByLabelText('Début des heures de silence');
    fireEvent.change(start, { target: { value: '' } });
    expect(updateSettings).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(start, { key: 'Enter' })).toBe(false);
    fireEvent.change(start, { target: { value: '23:45' } });
    expect(updateSettings).toHaveBeenCalledTimes(1);
    expect(updateSettings).toHaveBeenCalledWith({
      lumyPresence: { ...DEFAULT_LUMY_PRESENCE, quietStart: '23:45' },
    });
  });

  it('changer un champ ne perd pas les autres', () => {
    const { updateSettings } = mount({
      floatingOrb: false,
      speech: true,
      minImportance: 'low',
      quietHours: true,
      quietStart: '21:15',
      quietEnd: '06:45',
    });
    fireEvent.click(screen.getByTestId('lumy-presence-quiet-hours'));
    expect(updateSettings).toHaveBeenLastCalledWith({
      lumyPresence: {
        floatingOrb: false,
        speech: true,
        minImportance: 'low',
        quietHours: false,
        quietStart: '21:15',
        quietEnd: '06:45',
        watchSessions: true,
        watchCi: true,
        watchQuota: true,
        autoListen: false,
      },
    });
    fireEvent.click(screen.getByTestId('lumy-presence-importance'));
    fireEvent.click(
      screen.getByRole('option', { name: 'Aussi les missions et sessions terminées' }),
    );
    expect(updateSettings).toHaveBeenLastCalledWith({
      lumyPresence: {
        floatingOrb: false,
        speech: true,
        minImportance: 'medium',
        quietHours: false,
        quietStart: '21:15',
        quietEnd: '06:45',
        watchSessions: true,
        watchCi: true,
        watchQuota: true,
        autoListen: false,
      },
    });
  });

  it('chaque toggle de surveillance envoie l’objet lumyPresence complet avec le seul champ changé', () => {
    const base: Partial<LumyPresenceSettings> = {
      floatingOrb: true,
      speech: true,
      minImportance: 'high',
      quietHours: true,
      quietStart: '22:30',
      quietEnd: '07:15',
      watchSessions: true,
      watchCi: true,
      watchQuota: true,
      autoListen: false,
    };
    const cases: Array<{
      testId: string;
      field: 'watchSessions' | 'watchCi' | 'watchQuota' | 'autoListen';
      value: boolean;
    }> = [
      { testId: 'lumy-presence-watch-sessions', field: 'watchSessions', value: false },
      { testId: 'lumy-presence-watch-ci', field: 'watchCi', value: false },
      { testId: 'lumy-presence-watch-quota', field: 'watchQuota', value: false },
      { testId: 'lumy-presence-auto-listen', field: 'autoListen', value: true },
    ];
    for (const { testId, field, value } of cases) {
      cleanup();
      const { updateSettings } = mount(base);
      fireEvent.click(screen.getByTestId(testId));
      expect(updateSettings).toHaveBeenCalledTimes(1);
      expect(updateSettings).toHaveBeenCalledWith({
        lumyPresence: { ...DEFAULT_LUMY_PRESENCE, ...base, [field]: value },
      });
    }
  });

  it('garde les toggles de surveillance visibles et masque autoListen quand speech est false', () => {
    mount({ speech: false });
    expect(screen.getByTestId('lumy-presence-watch-sessions')).toBeInTheDocument();
    expect(screen.getByTestId('lumy-presence-watch-ci')).toBeInTheDocument();
    expect(screen.getByTestId('lumy-presence-watch-quota')).toBeInTheDocument();
    expect(screen.queryByTestId('lumy-presence-auto-listen')).toBeNull();
  });

  it('le mot d’éveil est propre à l’appareil et ne passe pas par les réglages partagés', () => {
    const { updateSettings } = mount({ speech: false });
    fireEvent.click(screen.getByTestId('lumy-presence-wake-word'));
    expect(setWakeEnabled).toHaveBeenCalledWith(true);
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('mot d’éveil activé mais inopérant : la cause est affichée', () => {
    Object.assign(wake, { wakeEnabled: true, status: {} });
    mount();
    expect(screen.getByRole('alert')).toHaveTextContent('modèle de transcription');
    cleanup();
    wake.wakeError = 'Accès au microphone refusé.';
    mount();
    expect(screen.getByRole('alert')).toHaveTextContent('Accès au microphone refusé.');
  });
});
