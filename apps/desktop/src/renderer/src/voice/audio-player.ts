type QueueItem =
  | { kind: 'wav'; promise: Promise<string | null> }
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

  enqueueWav(wavBase64Promise: Promise<string | null>): void {
    this.queue.push({ kind: 'wav', promise: wavBase64Promise });
    if (!this.playing) void this.drain();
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
        if (item.kind === 'wav') {
          const b64 = await item.promise;
          if (!b64 || gen !== this.generation) continue;
          await this.playWavBase64(b64, gen);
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

  private playWavBase64(base64: string, gen: number): Promise<void> {
    return new Promise((resolve) => {
      if (gen !== this.generation) return resolve();
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'audio/wav' });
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
      if (voiceUri) {
        const match = window.speechSynthesis.getVoices().find((v) => v.voiceURI === voiceUri);
        if (match) {
          utter.voice = match;
          utter.lang = match.lang;
        }
      }
      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      window.speechSynthesis.speak(utter);
    });
  }
}
