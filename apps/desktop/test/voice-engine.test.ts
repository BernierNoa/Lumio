import { describe, expect, it } from 'vitest';
import {
  computeRmsLevel,
  downsampleTo16k,
  encodeWav16k,
  uint8ToBase64,
} from '../src/renderer/src/voice/wav-encoder';
import { StreamSentenceBuffer, cleanSpeechText } from '../src/renderer/src/voice/speech-stream';

describe('wav-encoder (renderer)', () => {
  it('rééchantillonne et produit un WAV PCM 16 kHz mono 16 bits valide', () => {
    const samples = new Float32Array(48_000 / 10); // 100 ms à 48 kHz
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i * 0.1) * 0.5;
    const down = downsampleTo16k(samples, 48_000);
    expect(down.length).toBe(1600);

    const wav = encodeWav16k(samples, 48_000);
    expect(wav.length).toBe(44 + 1600 * 2);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    const b64 = uint8ToBase64(wav);
    expect(b64.startsWith('UklGR')).toBe(true);
  });

  it('calcule un niveau RMS borné entre 0 et 1', () => {
    expect(computeRmsLevel(new Float32Array(100))).toBe(0);
    const loud = new Float32Array(100).fill(0.5);
    expect(computeRmsLevel(loud)).toBe(1);
    const quiet = new Float32Array(100).fill(0.05);
    expect(computeRmsLevel(quiet)).toBeGreaterThan(0.1);
    expect(computeRmsLevel(quiet)).toBeLessThan(0.5);
  });
});

describe('speech-stream (renderer)', () => {
  it('nettoie le Markdown et découpe les phrases en streaming', () => {
    expect(cleanSpeechText('**Salut** [ici](https://lumio.app) `ok`')).toBe('Salut ici ok');
    const buf = new StreamSentenceBuffer();
    expect(buf.push('Première phrase complète. Deuxième ')).toEqual(['Première phrase complète.']);
    expect(buf.push('phrase aussi ! ')).toEqual(['Deuxième phrase aussi !']);
    expect(buf.flush()).toEqual([]);
  });
});
