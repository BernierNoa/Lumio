import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoiceRecorder } from '../src/renderer/src/voice/audio-capture';

describe('VoiceRecorder en mains-libres', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('garde le son qui précède le seuil, pour ne pas couper la première syllabe', async () => {
    const node = { connect: vi.fn(), disconnect: vi.fn() };
    const processor = { ...node, onaudioprocess: null as null | ((e: unknown) => void) };
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    });
    vi.stubGlobal(
      'AudioContext',
      class {
        sampleRate = 16_000;
        state = 'running';
        destination = {};
        createMediaStreamSource = () => node;
        createScriptProcessor = () => processor;
        close = async () => undefined;
      },
    );
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    let wav = '';
    const recorder = new VoiceRecorder();
    await recorder.start({ vad: true, silenceMs: 100, onUtterance: (w) => (wav = w) });
    const feed = (value: number) =>
      processor.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(1600).fill(value) },
      });

    for (let i = 0; i < 10; i++) feed(0.001); // silence : seuls les 0,3 dernières secondes restent
    feed(0.5); // parole
    feed(0);
    now += 200;
    feed(0);

    // 3 blocs d'amorce + 1 de parole + 2 de silence, à 2 octets par échantillon.
    expect(atob(wav).length).toBe(44 + 6 * 1600 * 2);
    recorder.stop();
  });
});
