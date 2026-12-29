import type { VoiceAudioMime } from '@lumio/protocol';

export interface AudioClip {
  audioBase64: string;
  mimeType: VoiceAudioMime;
}

const NATURAL_VOICE_RE =
  /\b(natural|online\s*\(natural\)|neural|enhanced|premium|google|thomas|am[ée]lie|denise|henri|vivienne|r[ée]my)\b/i;
const ROBOTIC_VOICE_RE = /\b(espeak|festival|compact)\b/i;

/**
 * Classe les voix système disponibles en privilégiant les voix naturelles
 * et la langue préférée (`fr` par défaut).
 */
export function rankSystemVoices(
  voices: readonly SpeechSynthesisVoice[],
  preferredLang = 'fr',
): Array<{ voice: SpeechSynthesisVoice; natural: boolean; score: number }> {
  const pref = preferredLang.toLowerCase();
  const ranked = voices.map((voice) => {
    const name = voice.name || '';
    const lang = (voice.lang || '').toLowerCase();
    const natural = NATURAL_VOICE_RE.test(name);
    const robotic = ROBOTIC_VOICE_RE.test(name);

    let score = 0;
    if (lang === pref || lang.startsWith(`${pref}-`) || lang.startsWith(`${pref}_`)) {
      score += 100;
    } else if (lang.startsWith('en')) {
      score += 20;
    }
    if (natural) score += 60;
    if (robotic) score -= 80;
    if (!voice.localService && natural) score += 10;

    return { voice, natural, score };
  });

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

type QueueItem =
  | { kind: 'audio'; promise: Promise<AudioClip | null> }
  | { kind: 'system'; text: string; voiceUri?: string; rate: number };

/**
 * File de lecture audio séquentielle avec pré-chargement (la phrase N+1 se synthétise pendant la lecture de N)
 * et arrêt instantané (barge-in). Gère les WAV Piper et les voix système (`speechSynthesis`).
 */
export class VoicePlayer {
  private queue: QueueItem[] = [];
  private playing = false;
  private generation = 0;
  private currentAudio: HTMLAudioElement | null = null;
  private currentUrl: string | null = null;

  constructor(private readonly onSpeakingChange: (speaking: boolean) => void) {}

  get isSpeaking(): boolean {
    return this.playing;
  }

  enqueueAudio(promise: Promise<AudioClip | null>): void {
    this.queue.push({ kind: 'audio', promise });
    if (!this.playing) void this.drain();
  }

  enqueueWav(wavBase64Promise: Promise<string | null>): void {
    this.enqueueAudio(
      wavBase64Promise.then((audioBase64) =>
        audioBase64 ? { audioBase64, mimeType: 'audio/wav' } : null,
      ),
    );
  }

  enqueueSystem(text: string, voiceUri: string | undefined, rate: number): void {
    this.queue.push({
      kind: 'system',
      text,
      ...(voiceUri ? { voiceUri } : {}),
      rate,
    });
    if (!this.playing) void this.drain();
  }

  /** Arrêt immédiat de la lecture en cours et vidage de la file (barge-in). */
  stop(): void {
    this.generation++;
    this.queue = [];
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.src = '';
      this.currentAudio = null;
    }
    if (this.currentUrl) {
      URL.revokeObjectURL(this.currentUrl);
      this.currentUrl = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    }
    if (this.playing) {
      this.playing = false;
      this.onSpeakingChange(false);
    }
  }

  private async drain(): Promise<void> {
    const gen = this.generation;
    this.playing = true;
    this.onSpeakingChange(true);

    try {
      while (this.queue.length > 0 && gen === this.generation) {
        const item = this.queue.shift()!;
        if (item.kind === 'audio') {
          const clip = await item.promise;
          if (!clip || gen !== this.generation) continue;
          await this.playAudioClip(clip, gen);
        } else {
          await this.playSystemSpeech(item.text, item.voiceUri, item.rate, gen);
        }
      }
    } finally {
      if (gen === this.generation) {
        this.playing = false;
        this.onSpeakingChange(false);
      }
    }
  }

  private playAudioClip(clip: AudioClip, gen: number): Promise<void> {
    return new Promise((resolve) => {
      if (gen !== this.generation) return resolve();
      const binary = atob(clip.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: clip.mimeType });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      this.currentAudio = audio;
      this.currentUrl = url;

      const finish = () => {
        if (this.currentAudio === audio) this.currentAudio = null;
        if (this.currentUrl === url) {
          URL.revokeObjectURL(url);
          this.currentUrl = null;
        }
        resolve();
      };

      audio.onended = finish;
      audio.onerror = finish;
      void audio.play().catch(finish);
    });
  }

  private playSystemSpeech(
    text: string,
    voiceUri: string | undefined,
    rate: number,
    gen: number,
  ): Promise<void> {
    return new Promise((resolve) => {
      if (
        gen !== this.generation ||
        typeof window === 'undefined' ||
        !('speechSynthesis' in window)
      ) {
        return resolve();
      }
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = Math.min(1.6, Math.max(0.6, rate));
      const voices = window.speechSynthesis.getVoices();
      const match = voiceUri
        ? voices.find((v) => v.voiceURI === voiceUri)
        : rankSystemVoices(voices)[0]?.voice;
      if (match) {
        utter.voice = match;
        utter.lang = match.lang;
      }
      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      window.speechSynthesis.speak(utter);
    });
  }
}
