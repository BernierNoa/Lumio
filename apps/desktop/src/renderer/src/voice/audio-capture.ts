import { computeRmsLevel, concatFloat32, encodeWav16k, uint8ToBase64 } from './wav-encoder';

export interface CaptureOptions {
  deviceId?: string;
  vad?: boolean;
  vadThreshold?: number;
  silenceMs?: number;
  onLevel?: (level: number) => void;
  onSpeechStart?: () => void;
  onUtterance?: (wavBase64: string) => void;
}

/**
 * Capture micro PCM dans le navigateur / Electron (avec annulation d'écho et suppression de bruit),
 * niveaux temps réel pour l'interface et détection d'activité vocale (VAD) optionnelle.
 */
export class VoiceRecorder {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 48_000;
  private speaking = false;
  private silenceSince = 0;
  private paused = false;
  private opts: CaptureOptions = {};

  get active(): boolean {
    return this.stream !== null;
  }

  async start(opts: CaptureOptions): Promise<void> {
    this.stop();
    this.opts = opts;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Accès au microphone indisponible dans cet environnement.');
    }
    const audioConstraint: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(opts.deviceId ? { deviceId: { exact: opts.deviceId } } : {}),
    };
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraint,
      video: false,
    });
    this.ctx = new AudioContext();
    this.sampleRate = this.ctx.sampleRate;
    this.source = this.ctx.createMediaStreamSource(this.stream);
    // ScriptProcessorNode reste universellement supporté dans Electron + Chromium sans fichier worklet séparé.
    this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
    this.chunks = [];
    this.speaking = false;
    this.silenceSince = 0;
    this.paused = false;

    const threshold = opts.vadThreshold ?? 0.08;
    const silenceMs = opts.silenceMs ?? 1200;

    this.processor.onaudioprocess = (e) => {
      if (this.paused) {
        this.opts.onLevel?.(0);
        return;
      }
      const input = e.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      const level = computeRmsLevel(copy);
      this.opts.onLevel?.(level);

      if (this.opts.vad) {
        const now = Date.now();
        if (level >= threshold) {
          if (!this.speaking) {
            this.speaking = true;
            this.chunks = [];
            this.opts.onSpeechStart?.();
          }
          this.silenceSince = 0;
          this.chunks.push(copy);
        } else if (this.speaking) {
          this.chunks.push(copy);
          if (this.silenceSince === 0) this.silenceSince = now;
          if (now - this.silenceSince >= silenceMs) {
            const wav = this.flushWav();
            this.speaking = false;
            this.silenceSince = 0;
            if (wav) this.opts.onUtterance?.(wav);
          }
        }
      } else {
        this.chunks.push(copy);
      }
    };

    this.source.connect(this.processor);
    this.processor.connect(this.ctx.destination);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.chunks = [];
      this.speaking = false;
      this.silenceSince = 0;
    }
  }

  /** Termine la capture manuelle (Push-to-Talk / dictée) et renvoie le WAV 16 kHz en base64. */
  stopAndEncode(): string | null {
    const wav = this.flushWav();
    this.stop();
    return wav;
  }

  stop(): void {
    try {
      this.processor?.disconnect();
    } catch {
      /* ignore */
    }
    try {
      this.source?.disconnect();
    } catch {
      /* ignore */
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
    }
    this.processor = null;
    this.source = null;
    this.ctx = null;
    this.stream = null;
    this.chunks = [];
    this.speaking = false;
    this.silenceSince = 0;
    this.opts.onLevel?.(0);
  }

  private flushWav(): string | null {
    if (this.chunks.length === 0) return null;
    const pcm = concatFloat32(this.chunks);
    this.chunks = [];
    // Ignore les micro-bruits de moins de 250 ms.
    if (pcm.length < this.sampleRate * 0.25) return null;
    const wavBytes = encodeWav16k(pcm, this.sampleRate);
    return uint8ToBase64(wavBytes);
  }
}
