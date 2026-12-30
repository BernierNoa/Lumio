import { computeRmsLevel, concatFloat32, encodeWav16k, uint8ToBase64 } from './wav-encoder';

export interface CaptureOptions {
  deviceId?: string;
  vad?: boolean;
  vadThreshold?: number;
  silenceMs?: number;
  /** VAD : au-delà, l'énoncé en cours est jeté (conversation ou télévision en fond, pas un appel). */
  maxMs?: number;
  onLevel?: (level: number) => void;
  onSpeechStart?: () => void;
  onUtterance?: (wavBase64: string) => void;
}

const BARGE_IN_FACTOR = 2;
const BARGE_IN_SECONDS = 0.25;
/** Son gardé avant le seuil : sans lui, la première syllabe est coupée. */
const PREROLL_SECONDS = 0.3;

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
  /** Change à chaque arrêt : un micro accordé après coup est aussitôt refermé. */
  private generation = 0;
  private opts: CaptureOptions = {};
  /** Écoute pendant que Lumio parle : seuil plus haut et voix soutenue exigée (écho résiduel). */
  private bargeIn = false;
  private onset: Float32Array[] = [];
  private preroll: Float32Array[] = [];
  /** Énoncé trop long : ignoré jusqu'au prochain silence. */
  private overflow = false;
  private stopResume: (() => void) | null = null;

  get active(): boolean {
    return this.stream !== null;
  }

  /** L'utilisateur est en train de parler (énoncé en cours de capture). */
  get hearing(): boolean {
    return this.speaking || this.onset.length > 0;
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
    const generation = this.generation;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraint,
      video: false,
    });
    if (generation !== this.generation) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    this.stream = stream;
    this.ctx = new AudioContext();
    this.sampleRate = this.ctx.sampleRate;
    this.resumeOnGesture(this.ctx);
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
        const guarded = this.bargeIn && !this.speaking;
        if (level >= (guarded ? threshold * BARGE_IN_FACTOR : threshold)) {
          if (guarded) {
            this.onset.push(copy);
            const samples = this.onset.reduce((n, c) => n + c.length, 0);
            if (samples < this.sampleRate * BARGE_IN_SECONDS) return;
            // L'amorce fait partie de l'énoncé : les premiers mots ne sont pas perdus.
            this.chunks = this.onset;
            this.onset = [];
            this.preroll = [];
            this.speaking = true;
            this.silenceSince = 0;
            this.opts.onSpeechStart?.();
            return;
          }
          if (!this.speaking) {
            this.speaking = true;
            this.chunks = this.preroll;
            this.preroll = [];
            this.opts.onSpeechStart?.();
          }
          this.silenceSince = 0;
          this.keep(copy);
        } else if (this.speaking) {
          this.keep(copy);
          if (this.silenceSince === 0) this.silenceSince = now;
          if (now - this.silenceSince >= silenceMs) {
            const wav = this.flushWav();
            this.speaking = false;
            this.overflow = false;
            this.silenceSince = 0;
            if (wav) this.opts.onUtterance?.(wav);
          }
        } else {
          this.onset = [];
          this.preroll.push(copy);
          if (this.preroll.length * copy.length > this.sampleRate * PREROLL_SECONDS) {
            this.preroll.shift();
          }
        }
      } else {
        this.chunks.push(copy);
      }
    };

    this.source.connect(this.processor);
    this.processor.connect(this.ctx.destination);
  }

  private keep(chunk: Float32Array): void {
    if (this.overflow) return;
    this.chunks.push(chunk);
    const max = this.opts.maxMs;
    if (!max || this.chunks.length * chunk.length <= (this.sampleRate * max) / 1000) return;
    this.overflow = true;
    this.chunks = [];
  }

  /** Dans un navigateur, l'audio reste suspendu tant que la page n'a reçu aucun clic. */
  private resumeOnGesture(ctx: AudioContext): void {
    if (ctx.state !== 'suspended') return;
    const resume = () => {
      void ctx.resume().catch(() => undefined);
      this.stopResume?.();
    };
    window.addEventListener('pointerdown', resume, true);
    window.addEventListener('keydown', resume, true);
    this.stopResume = () => {
      window.removeEventListener('pointerdown', resume, true);
      window.removeEventListener('keydown', resume, true);
      this.stopResume = null;
    };
    void ctx.resume().catch(() => undefined);
  }

  setBargeIn(on: boolean): void {
    this.bargeIn = on;
    if (!on) this.onset = [];
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.onset = [];
      this.preroll = [];
      this.chunks = [];
      this.speaking = false;
      this.overflow = false;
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
    this.generation++;
    this.stopResume?.();
    this.overflow = false;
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
    this.bargeIn = false;
    this.onset = [];
    this.preroll = [];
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
