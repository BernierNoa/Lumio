// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatController } from '../src/renderer/src/chat/controller';
import type { CoreClient } from '../src/renderer/src/core/client';
import { createChatStore } from '../src/renderer/src/store';
import { VoiceController } from '../src/renderer/src/voice/voice-controller';

const RATE = 48_000;
const FRAME_MS = (4096 / RATE) * 1000;
type Mic = { onaudioprocess: ((e: unknown) => void) | null; open: boolean };
let mics: Mic[];
let spoken: Array<{ onend?: () => void; text: string }>;
let now: number;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  mics = [];
  spoken = [];
  localStorage.clear();
  vi.stubGlobal(
    'AudioContext',
    class {
      sampleRate = RATE;
      destination = {};
      mic: Mic = { onaudioprocess: null, open: true };
      createMediaStreamSource = () => ({ connect: () => undefined, disconnect: () => undefined });
      createScriptProcessor = () => {
        mics.push(this.mic);
        return Object.assign(this.mic, { connect: () => undefined, disconnect: () => undefined });
      };
      close = async () => {
        this.mic.open = false;
      };
    },
  );
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }),
      enumerateDevices: async () => [],
    },
  });
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      constructor(readonly text: string) {}
    },
  );
  vi.stubGlobal('speechSynthesis', {
    speak: (u: (typeof spoken)[number]) => spoken.push(u),
    cancel: () => undefined,
    getVoices: () => [],
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const openMics = () => mics.filter((m) => m.open);
function hear(ms: number, amp: number) {
  for (let i = 0; i < Math.round(ms / FRAME_MS); i++) {
    now += FRAME_MS;
    const data = new Float32Array(4096).fill(amp);
    openMics().forEach((m) => m.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } }));
  }
}
const say = async (ms = 900) => {
  hear(ms, 0.1);
  hear(1_400, 0);
  await flush();
};
const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

async function setup(over: { mode?: 'vad' | 'ptt'; installed?: boolean; fail?: boolean } = {}) {
  const store = createChatStore();
  const heard = { text: 'hey lumy' };
  const requests: Array<{ type: string; background?: boolean }> = [];
  const client = {
    subscribe: () => () => undefined,
    request: async (m: { type: string; background?: boolean }) => {
      requests.push(m);
      if (m.type === 'voice.status')
        return {
          command: m.type,
          data: {
            status: {
              piperInstalled: false,
              whisperInstalled: true,
              voices: [],
              sttModels: [
                { id: store.getState().settings.voiceSttModel, installed: over.installed ?? true },
              ],
            },
          },
        };
      if (over.fail) throw new Error('Whisper est tombé');
      return { command: m.type, data: { text: heard.text } };
    },
  } as unknown as CoreClient;
  const sendCode = vi.fn(async () => true);
  const voice = new VoiceController(client, store, {
    sendCode,
    interrupt: vi.fn(async () => undefined),
  } as unknown as ChatController);
  store.setState((s) => ({
    link: 'open',
    settings: { ...s.settings, voiceInputMode: over.mode ?? 'vad', voiceEngine: 'system' },
  }));
  voice.enableWake((rest) => voice.wakeUp('lumy', rest));
  await voice.refreshStatus();
  const transcripts = () => requests.filter((r) => r.type === 'voice.transcribe');
  return { store, voice, heard, sendCode, transcripts };
}

describe('Mot d’éveil « Hey Lumy »', () => {
  it('désactivé par défaut : aucun micro ouvert', async () => {
    const h = await setup();
    await flush();
    expect(mics).toHaveLength(0);
    expect(h.voice.getState().wakeListening).toBe(false);
  });

  it('sans modèle de transcription installé, le micro reste fermé', async () => {
    const h = await setup({ installed: false });
    h.voice.setWakeEnabled(true);
    await flush();
    expect(mics).toHaveLength(0);
  });

  it('activé : écoute, oublie ce qui ne s’adresse pas à Lumy, sans rien afficher', async () => {
    const h = await setup();
    h.voice.setWakeEnabled(true);
    await flush();
    expect(h.voice.getState().wakeListening).toBe(true);
    h.heard.text = 'je mange une pomme';
    await say();
    expect(h.transcripts()).toHaveLength(1);
    expect(h.transcripts()[0]!.background).toBe(true);
    expect(h.voice.getState()).toMatchObject({ lumyVoiceActive: false, liveTranscript: '' });
    expect(h.sendCode).not.toHaveBeenCalled();
    h.voice.setWakeEnabled(false);
    expect(openMics()).toHaveLength(0);
    expect(h.voice.getState().wakeListening).toBe(false);
  });

  it('« Hey Lumy, … » ouvre la conversation et envoie la demande, même en appuyer-pour-parler', async () => {
    const h = await setup({ mode: 'ptt' });
    h.voice.setWakeEnabled(true);
    await flush();
    h.heard.text = 'Hey Lumy, quelle heure est-il ?';
    await say();
    expect(h.sendCode).toHaveBeenCalledWith('lumy', 'quelle heure est-il ?', [], [], true);
    expect(h.voice.getState()).toMatchObject({
      lumyVoiceActive: true,
      woken: true,
      wakeListening: false,
    });
    // Un seul micro : celui de la conversation.
    expect(openMics()).toHaveLength(1);
  });

  it('« Hey Lumy » seul : « Oui ? », puis la conversation se referme après 30 s de silence', async () => {
    const h = await setup();
    h.voice.setWakeEnabled(true);
    await flush();
    await say();
    expect(spoken.at(-1)?.text).toBe('Oui ?');
    expect(h.sendCode).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(h.voice.getState().lumyVoiceActive).toBe(true);
    spoken.at(-1)!.onend?.();
    await flush();
    expect(h.voice.getState().phase).toBe('listening');
    await vi.advanceTimersByTimeAsync(31_000);
    await flush();
    expect(h.voice.getState()).toMatchObject({
      lumyVoiceActive: false,
      woken: false,
      wakeListening: true,
    });
    expect(openMics()).toHaveLength(1);
  });

  it('un bruit de fond continu n’est jamais transcrit', async () => {
    const h = await setup();
    h.voice.setWakeEnabled(true);
    await flush();
    await say(20_000);
    expect(h.transcripts()).toHaveLength(0);
    await say();
    expect(h.transcripts()).toHaveLength(1);
  });

  it('une conversation ouverte à la main n’est pas refermée toute seule et coupe la veille', async () => {
    const h = await setup();
    h.voice.setWakeEnabled(true);
    await flush();
    await h.voice.startLumyVoice('lumy');
    expect(openMics()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.voice.getState()).toMatchObject({ lumyVoiceActive: true, wakeListening: false });
  });

  it('transcription en panne : la veille s’arrête et le dit, puis repart à la réactivation', async () => {
    const h = await setup({ fail: true });
    h.voice.setWakeEnabled(true);
    await flush();
    for (let i = 0; i < 3; i++) await say();
    expect(h.voice.getState()).toMatchObject({
      wakeError: 'Whisper est tombé',
      wakeListening: false,
    });
    expect(openMics()).toHaveLength(0);
    h.voice.setWakeEnabled(true);
    await flush();
    expect(h.voice.getState().wakeListening).toBe(true);
  });

  it('désactivé pendant la demande d’autorisation : le micro accordé après coup est refermé', async () => {
    const h = await setup();
    let grant: () => void = () => undefined;
    const stop = vi.fn();
    navigator.mediaDevices.getUserMedia = () =>
      new Promise((r) => (grant = () => r({ getTracks: () => [{ stop }] } as never)));
    h.voice.setWakeEnabled(true);
    await flush();
    h.voice.setWakeEnabled(false);
    grant();
    await flush();
    expect(stop).toHaveBeenCalled();
    expect(openMics()).toHaveLength(0);
    expect(h.voice.getState().wakeListening).toBe(false);
  });

  it('une seule fenêtre écoute ; la suivante prend le relais', async () => {
    let held: Promise<void> = Promise.resolve();
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (_: string, fn: () => Promise<void> | undefined) => (held = held.then(() => fn())),
      },
    });
    try {
      const a = await setup();
      const b = await setup();
      a.voice.setWakeEnabled(true);
      b.voice.setWakeEnabled(true);
      await flush();
      expect([a, b].map((x) => x.voice.getState().wakeListening)).toEqual([true, false]);
      // Coupé puis réactivé aussitôt : la place passe à l'autre fenêtre, sans blocage.
      a.voice.setWakeEnabled(false);
      a.voice.setWakeEnabled(true);
      await flush();
      expect([a, b].filter((x) => x.voice.getState().wakeListening)).toHaveLength(1);
      b.voice.setWakeEnabled(false);
      await flush();
      expect(a.voice.getState().wakeListening).toBe(true);
      b.voice.setWakeEnabled(true);
      await flush();
      a.voice.dispose();
      await flush();
      expect(b.voice.getState().wakeListening).toBe(true);
    } finally {
      Reflect.deleteProperty(navigator, 'locks');
    }
  });
});
