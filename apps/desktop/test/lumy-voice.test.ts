// @vitest-environment jsdom
import type { ServerMessage } from '@lumio/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatController } from '../src/renderer/src/chat/controller';
import type { CoreClient } from '../src/renderer/src/core/client';
import { createChatStore } from '../src/renderer/src/store';
import { VoiceController } from '../src/renderer/src/voice/voice-controller';

const RATE = 48_000;
const SID = 'lumy-main';
let mic: { onaudioprocess: ((e: unknown) => void) | null };
let utterances: Array<{ onend?: () => void; text: string }>;
let now: number;

beforeEach(() => {
  now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  utterances = [];
  mic = { onaudioprocess: null };
  const node = { connect: () => undefined, disconnect: () => undefined };
  vi.stubGlobal(
    'AudioContext',
    class {
      sampleRate = RATE;
      destination = {};
      createMediaStreamSource = () => node;
      createScriptProcessor = () => Object.assign(mic, node);
      close = async () => undefined;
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
    speak: (u: (typeof utterances)[number]) => utterances.push(u),
    cancel: () => undefined,
    getVoices: () => [],
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Envoie `ms` de son au micro ; `amp` 0.1 = voix normale (niveau 0,4), 0 = silence. */
function hear(ms: number, amp: number) {
  const frames = Math.round(ms / ((4096 / RATE) * 1000));
  for (let i = 0; i < frames; i++) {
    now += (4096 / RATE) * 1000;
    const data = new Float32Array(4096).fill(amp);
    mic.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } });
  }
}
const flush = () => new Promise((r) => setTimeout(r, 0));

async function start(sendCode = vi.fn(async () => true)) {
  const store = createChatStore();
  const listeners = new Set<(m: ServerMessage) => void>();
  const transcribed: string[] = [];
  const heard = { text: 'stop' };
  const answers: unknown[] = [];
  const client = {
    subscribe: (fn: (m: ServerMessage) => void) => (listeners.add(fn), () => listeners.delete(fn)),
    request: async (m: { type: string; audioBase64?: string }) => {
      if (m.type === 'voice.transcribe') {
        transcribed.push(m.audioBase64!);
        return { command: m.type, data: { text: heard.text } };
      }
      if (m.type === 'lumy.ask.answer') {
        answers.push(m);
        return { command: m.type, data: { ok: true } };
      }
      throw new Error('indisponible');
    },
  } as unknown as CoreClient;
  const interrupt = vi.fn(async () => undefined);
  const voice = new VoiceController(client, store, {
    sendCode,
    interrupt,
  } as unknown as ChatController);
  const emit = (event: Record<string, unknown>) =>
    listeners.forEach((l) =>
      l({ type: 'event', event: { sessionId: SID, seq: 0, ts: 0, ...event } } as ServerMessage),
    );
  const setStatus = (status: string) =>
    store.setState((s) => ({ sessions: { ...s.sessions, [SID]: { id: SID, status } as never } }));
  store.setState((s) => ({
    settings: { ...s.settings, voiceInputMode: 'vad', voiceEngine: 'system' },
  }));
  await voice.startLumyVoice(SID);
  /** L'utilisateur parle, puis Lumy commence à répondre. */
  const converse = async () => {
    hear(600, 0.1);
    hear(1400, 0);
    await flush();
    setStatus('working');
    emit({ type: 'message.delta', messageId: 'a', text: 'Voici une première phrase complète. ' });
    await flush();
  };
  return { store, voice, client, listeners, emit, setStatus, converse, sendCode, interrupt, transcribed, heard, answers };
}

describe('Interrompre Lumy à la voix', () => {
  it('parler pendant sa réponse la coupe et transmet tout l’énoncé', async () => {
    const h = await start();
    await h.converse();
    expect(h.voice.getState().phase).toBe('speaking');
    hear(600, 0.1);
    expect(h.interrupt).toHaveBeenCalledWith(SID);
    expect(h.voice.getState().phase).toBe('listening');
    h.setStatus('idle');
    hear(1400, 0);
    await flush();
    expect(h.sendCode).toHaveBeenCalledTimes(2);
    // Même durée de parole que le premier énoncé : l'amorce de 250 ms n'est pas perdue.
    expect(h.transcribed[1]!.length).toBe(h.transcribed[0]!.length);
  });

  it('un bruit bref ou un écho faible ne la coupe pas', async () => {
    const h = await start();
    await h.converse();
    hear(170, 0.1);
    hear(200, 0);
    hear(170, 0.1);
    hear(200, 0);
    hear(1000, 0.03); // au-dessus du seuil normal, sous le seuil d'interruption
    expect(h.interrupt).not.toHaveBeenCalled();
    expect(h.voice.getState().phase).toBe('speaking');
  });

  it('peut être coupée dans le silence entre deux phrases', async () => {
    const h = await start();
    await h.converse();
    utterances[0]!.onend!();
    await flush();
    expect(h.voice.getState().phase).toBe('thinking');
    hear(600, 0.1);
    expect(h.interrupt).toHaveBeenCalledWith(SID);
  });

  it('ne lit plus la fin d’un tour interrompu, mais lit le suivant', async () => {
    const h = await start();
    await h.converse();
    hear(600, 0.1);
    const before = utterances.length;
    h.emit({ type: 'message.delta', messageId: 'a', text: 'Une phrase tardive du tour coupé. ' });
    h.emit({ type: 'turn.completed', reason: 'interrupted', durationMs: 1 });
    await flush();
    expect(utterances).toHaveLength(before);
    h.emit({ type: 'message.delta', messageId: 'b', text: 'Une phrase du nouveau tour ici. ' });
    await flush();
    expect(utterances).toHaveLength(before + 1);
  });
});

describe('Erreurs', () => {
  it('un plantage rouvre le micro et affiche la cause', async () => {
    const h = await start();
    hear(600, 0.1);
    hear(1400, 0);
    await flush();
    expect(h.voice.getState().phase).toBe('thinking');
    h.emit({ type: 'error', code: 'adapter_crash', message: 'Moteur arrêté' });
    expect(h.voice.getState()).toMatchObject({ phase: 'listening', error: 'Moteur arrêté' });
    hear(600, 0.1);
    hear(1400, 0);
    await flush();
    expect(h.sendCode).toHaveBeenCalledTimes(2);
    expect(h.voice.getState().error).toBeNull();
  });

  it('un message non envoyé rend aussi la main', async () => {
    const h = await start(vi.fn(async () => false));
    hear(600, 0.1);
    hear(1400, 0);
    await flush();
    expect(h.voice.getState().phase).toBe('listening');
    expect(h.voice.getState().error).toContain('non envoyé');
  });
});

describe('Orbe en « appuyer pour parler »', () => {
  it('un clic ouvre le micro, le suivant envoie', async () => {
    const h = await start();
    h.voice.stopLumyVoice();
    h.store.setState((s) => ({ settings: { ...s.settings, voiceInputMode: 'ptt' } }));
    h.voice.toggleLumyVoice(SID);
    await flush();
    expect(h.voice.getState()).toMatchObject({ lumyVoiceActive: true, pttPressed: true });
    hear(600, 0.1);
    h.voice.toggleLumyVoice(SID);
    await flush();
    expect(h.sendCode).toHaveBeenCalledTimes(1);
    expect(h.voice.getState()).toMatchObject({ lumyVoiceActive: true, pttPressed: false });
  });
});

describe('Parole spontanée', () => {
  const ticks = () => new Promise((r) => setTimeout(r, 350));

  it('se dit hors conversation vocale, et la couper n’interrompt aucune session', async () => {
    const h = await start();
    h.voice.stopLumyVoice();
    h.setStatus('working');
    h.voice.announce('**Tests** terminés.');
    await ticks();
    expect(utterances.map((u) => u.text)).toEqual(['Tests terminés.']);
    expect(h.voice.getState()).toMatchObject({ phase: 'speaking', announcement: 'Tests terminés.' });
    h.voice.toggleLumyVoice(SID);
    expect(h.voice.getState()).toMatchObject({ phase: 'idle', announcement: null });
    expect(h.interrupt).not.toHaveBeenCalled();
    h.voice.dispose();
  });

  it('attend que l’utilisateur ait fini de parler', async () => {
    const h = await start();
    hear(600, 0.1);
    h.voice.announce('Nouvelle.');
    await ticks();
    expect(utterances).toHaveLength(0);
    hear(1400, 0);
    await flush();
    await ticks();
    expect(utterances.map((u) => u.text)).toEqual(['Nouvelle.']);
    h.voice.dispose();
  });

  it('ne coupe pas une réponse en cours de lecture', async () => {
    const h = await start();
    await h.converse();
    h.voice.announce('Nouvelle.');
    await ticks();
    expect(utterances).toHaveLength(1);
    h.emit({ type: 'turn.completed', reason: 'completed', durationMs: 1 });
    utterances[0]!.onend!();
    await flush();
    await ticks();
    expect(utterances.at(-1)!.text).toBe('Nouvelle.');
    h.voice.dispose();
  });

  it('pendant un tour, répondre à une demande d’accord ne l’interrompt pas', async () => {
    const h = await start();
    hear(600, 0.1);
    hear(1400, 0);
    await flush();
    h.setStatus('working');
    h.voice.announce('J’ai besoin de ton accord.');
    await ticks();
    expect(utterances).toHaveLength(1);
    hear(600, 0.1);
    expect(h.interrupt).not.toHaveBeenCalled();
    h.voice.dispose();
  });

  it('oublie une annonce périmée', async () => {
    const h = await start();
    hear(600, 0.1);
    h.voice.announce('Trop vieux.');
    now += 3 * 60_000;
    hear(1400, 0);
    await flush();
    await ticks();
    expect(utterances).toHaveLength(0);
    h.voice.dispose();
  });
});

describe('Répondre à une question de Lumy', () => {
  const ticks = () => new Promise((r) => setTimeout(r, 350));
  const ASK = { ask: { id: 'q1', canApprove: true }, sessionId: 'code-1' };
  type H = Awaited<ReturnType<typeof start>>;
  /** Pose la question et la lit jusqu'au bout. */
  const pose = async (h: H, opts = ASK) => {
    h.voice.announce('Elle veut lancer git push. Tu autorises ?', opts);
    await ticks();
    utterances.at(-1)!.onend!();
    await flush();
  };
  const reply = async (h: H, text: string) => {
    h.heard.text = text;
    hear(600, 0.1);
    hear(1400, 0);
    await flush();
    await flush();
  };

  it('en conversation : oui est transmis sans passer par le modèle', async () => {
    const h = await start();
    await pose(h);
    expect(h.voice.getState()).toMatchObject({ phase: 'listening', ask: { id: 'q1', listening: true } });
    await reply(h, 'Oui, vas-y.');
    expect(h.answers).toEqual([{ type: 'lumy.ask.answer', askId: 'q1', decision: 'approved' }]);
    expect(h.sendCode).not.toHaveBeenCalled();
    expect(h.voice.getState().ask).toBeNull();
    h.voice.dispose();
  });

  it('pendant la question, le micro est sourd (écho)', async () => {
    const h = await start();
    h.voice.announce('Tu autorises ?', ASK);
    await ticks();
    await reply(h, 'oui');
    expect(h.answers).toEqual([]);
    expect(h.transcribed).toHaveLength(0);
    h.voice.dispose();
  });

  it('au milieu d’un tour, répondre ne l’interrompt pas', async () => {
    const h = await start();
    hear(600, 0.1);
    hear(1400, 0);
    await flush();
    h.setStatus('working');
    await pose(h);
    await reply(h, 'non');
    expect(h.answers).toMatchObject([{ decision: 'rejected' }]);
    expect(h.interrupt).not.toHaveBeenCalled();
    utterances.at(-1)!.onend!();
    await flush();
    expect(h.voice.getState().phase).toBe('thinking');
    h.voice.dispose();
  });

  it('réponse floue : redemande une fois, puis renvoie à l’écran', async () => {
    const h = await start();
    await pose(h);
    await reply(h, 'oui ou non');
    expect(utterances.at(-1)!.text).toContain('pas compris');
    utterances.at(-1)!.onend!();
    await flush();
    await reply(h, 'peut-être');
    expect(utterances.at(-1)!.text).toContain('à l’écran');
    expect(h.answers).toEqual([]);
    expect(h.voice.getState().ask).toBeNull();
    h.voice.dispose();
  });

  it('une vraie phrase est envoyée à Lumy, la demande reste à l’écran', async () => {
    const h = await start();
    await pose(h);
    await reply(h, 'Explique-moi ce que fait cette commande');
    expect(h.sendCode).toHaveBeenCalledTimes(1);
    expect(h.answers).toEqual([]);
    h.voice.dispose();
  });

  it('trop risqué : un oui vocal n’est jamais transmis', async () => {
    const h = await start();
    await pose(h, { ...ASK, ask: { id: 'q1', canApprove: false } });
    await reply(h, 'oui');
    expect(h.answers).toEqual([]);
    expect(utterances.at(-1)!.text).toContain('écran');
    h.voice.dispose();
  });

  it('hors conversation, le micro reste fermé jusqu’au clic, puis se referme', async () => {
    const h = await start();
    h.voice.stopLumyVoice();
    const mics = vi.spyOn(navigator.mediaDevices, 'getUserMedia');
    await pose(h);
    expect(mics).not.toHaveBeenCalled();
    expect(h.voice.getState().ask).toMatchObject({ listening: false });
    h.voice.toggleLumyVoice(SID);
    await flush();
    expect(mics).toHaveBeenCalledTimes(1);
    expect(h.voice.getState().ask).toMatchObject({ listening: true });
    await reply(h, 'oui');
    expect(h.answers).toMatchObject([{ decision: 'approved' }]);
    expect(h.voice.getState()).toMatchObject({ lumyVoiceActive: false, ask: null });
    expect((h.voice as unknown as { recorder: { active: boolean } }).recorder.active).toBe(false);
    h.voice.dispose();
  });

  it('option « ouvrir le micro » : écoute seule, même après un bruit bref, et finit par fermer', async () => {
    const h = await start();
    h.voice.stopLumyVoice();
    h.store.setState((s) => ({
      settings: { ...s.settings, lumyPresence: { ...s.settings.lumyPresence, autoListen: true } },
    }));
    h.voice.announce('Tu autorises ?', ASK);
    await ticks();
    vi.useFakeTimers();
    utterances.at(-1)!.onend!();
    await vi.advanceTimersByTimeAsync(10);
    const recorder = (h.voice as unknown as { recorder: { active: boolean } }).recorder;
    expect(recorder.active).toBe(true);
    hear(90, 0.1);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(recorder.active).toBe(false);
    expect(h.voice.getState()).toMatchObject({ ask: null, phase: 'idle' });
    vi.useRealTimers();
    h.voice.dispose();
  });

  it('réglée ailleurs pendant la transcription : le oui ne vaut pas pour la suivante', async () => {
    const h = await start();
    await pose(h);
    h.voice.announce('Autre question ?', { ...ASK, ask: { id: 'q2', canApprove: true } });
    h.heard.text = 'oui';
    hear(600, 0.1);
    hear(1400, 0);
    h.voice.askClosed('q1');
    await flush();
    await ticks();
    expect(h.answers).toEqual([]);
    expect(h.voice.getState().ask).toMatchObject({ id: 'q2' });
    h.voice.askClosed('q2');
    expect(h.voice.getState().ask).toBeNull();
    h.voice.dispose();
  });
});
