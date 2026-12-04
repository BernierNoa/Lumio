import type {
  Effort,
  Provider,
  ServerMessage,
  VoiceDownloadProgress,
  VoiceDownloadTarget,
  VoiceStatus,
} from '@lumio/protocol';
import type { ChatController } from '../chat/controller';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';
import { VoiceRecorder } from './audio-capture';
import { VoicePlayer } from './audio-player';
import { StreamSentenceBuffer, cleanSpeechText } from './speech-stream';

export type VoicePhase = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'error';

export interface SystemVoiceOption {
  id: string;
  voiceURI: string;
  name: string;
  lang: string;
}

export interface MicDevice {
  deviceId: string;
  label: string;
}

export interface VoiceUiState {
  status: VoiceStatus | null;
  systemVoices: SystemVoiceOption[];
  mics: MicDevice[];
  phase: VoicePhase;
  voiceChatOpen: boolean;
  dictating: boolean;
  muted: boolean;
  pttPressed: boolean;
  level: number;
  liveTranscript: string;
  liveReply: string;
  speakingMessageId: string | null;
  downloads: Record<string, VoiceDownloadProgress>;
  error: string | null;
}

const INITIAL_STATE: VoiceUiState = {
  status: null,
  systemVoices: [],
  mics: [],
  phase: 'idle',
  voiceChatOpen: false,
  dictating: false,
  muted: false,
  pttPressed: false,
  level: 0,
  liveTranscript: '',
  liveReply: '',
  speakingMessageId: null,
  downloads: {},
  error: null,
};

export interface VoiceChatSendContext {
  model: string;
  provider?: Provider;
  effort?: Effort | null;
}

/**
 * Contrôleur central de la voix côté renderer :
 * - Catalogue des voix locales Piper + voix système OS
 * - Téléchargement des binaires/modèles locaux (progression temps réel)
 * - Dictée micro dans le compositeur
 * - Mode Chat vocal mains-libres (VAD) ou Push-to-Talk avec lecture streamée et barge-in.
 */
export class VoiceController {
  private state: VoiceUiState = INITIAL_STATE;
  private readonly listeners = new Set<() => void>();
  private readonly recorder = new VoiceRecorder();
  private readonly player: VoicePlayer;
  private readonly sentenceBuffer = new StreamSentenceBuffer();
  private unsubClient?: () => void;
  private sendCtx: VoiceChatSendContext = { model: 'claude-sonnet-5-5' };
  private activeSessionId: string | null = null;
  private streamedForMessage = false;

  constructor(
    private readonly client: CoreClient,
    private readonly store: ChatStore,
    private readonly chat: ChatController,
  ) {
    this.player = new VoicePlayer((speaking) => {
      if (speaking) {
        this.set({ phase: 'speaking' });
      } else {
        this.set({
          speakingMessageId: null,
          phase: this.state.voiceChatOpen ? (this.state.muted ? 'idle' : 'listening') : 'idle',
        });
        if (this.state.voiceChatOpen && !this.state.muted) {
          this.recorder.setPaused(false);
        }
      }
    });

    this.unsubClient = this.client.subscribe((m) => this.onServerMessage(m));
    this.refreshSystemVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = () => this.refreshSystemVoices();
    }
  }

  getState = (): VoiceUiState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  dispose(): void {
    this.closeVoiceChat();
    this.unsubClient?.();
  }

  private set(patch: Partial<VoiceUiState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  async refreshStatus(): Promise<VoiceStatus | null> {
    try {
      const r = await this.client.request({ type: 'voice.status' });
      if (r.command === 'voice.status') {
        this.set({ status: r.data.status, error: null });
        return r.data.status;
      }
    } catch (e) {
      this.set({ error: e instanceof Error ? e.message : String(e) });
    }
    return null;
  }

  refreshSystemVoices(): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      const raw = window.speechSynthesis.getVoices();
      const list: SystemVoiceOption[] = raw.map((v) => ({
        id: `system:${v.voiceURI}`,
        voiceURI: v.voiceURI,
        name: v.name,
        lang: v.lang,
      }));
      this.set({ systemVoices: list });
    } catch {
      /* ignore */
    }
  }

  async refreshMics(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, i) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${i + 1}`,
        }));
      this.set({ mics });
    } catch {
      /* ignore */
    }
  }

  async download(target: VoiceDownloadTarget, itemId: string): Promise<void> {
    const key = `${target}:${itemId}`;
    this.set({
      error: null,
      downloads: {
        ...this.state.downloads,
        [key]: { target, id: itemId, status: 'downloading', percent: 0 },
      },
    });
    try {
      const r = await this.client.request(
        { type: 'voice.download', target, itemId },
        { timeoutMs: 10 * 60_000 },
      );
      if (r.command === 'voice.download') {
        const nextDl = { ...this.state.downloads };
        delete nextDl[key];
        this.set({ status: r.data.status, downloads: nextDl });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.set({
        error: msg,
        downloads: {
          ...this.state.downloads,
          [key]: { target, id: itemId, status: 'error', percent: 0, message: msg },
        },
      });
    }
  }

  async removeModel(target: 'piper-voice' | 'whisper-model', itemId: string): Promise<void> {
    try {
      const r = await this.client.request({ type: 'voice.removeModel', target, itemId });
      if (r.command === 'voice.removeModel') {
        this.set({ status: r.data.status, error: null });
      }
    } catch (e) {
      this.set({ error: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Synthétise et lit un texte donné (pré-écoute d'une voix ou lecture d'un message). */
  speakText(
    text: string,
    opts?: { voiceId?: string; speed?: number; messageId?: string },
  ): void {
    const cleaned = cleanSpeechText(text);
    if (!cleaned) return;
    this.player.stop();
    if (opts?.messageId) this.set({ speakingMessageId: opts.messageId });
    this.enqueueSentence(cleaned, opts?.voiceId, opts?.speed);
  }

  previewVoice(voiceId: string, sampleText?: string): void {
    const catalogVoice = this.state.status?.voices.find((v) => v.id === voiceId);
    const text =
      sampleText ??
      catalogVoice?.sampleText ??
      'Bonjour ! Je suis Lumio, prêt à discuter avec toi.';
    this.speakText(text, { voiceId });
  }

  stopSpeaking(): void {
    this.sentenceBuffer.reset();
    this.player.stop();
    this.set({ speakingMessageId: null });
  }

  /** Dictée rapide dans le compositeur texte. */
  async startDictation(): Promise<void> {
    if (this.state.dictating) return;
    this.set({ dictating: true, error: null });
    const settings = this.store.getState().settings;
    try {
      await this.recorder.start({
        ...(settings.voiceMicDeviceId ? { deviceId: settings.voiceMicDeviceId } : {}),
        vad: false,
        onLevel: (level) => this.set({ level }),
      });
    } catch (e) {
      this.set({
        dictating: false,
        error: e instanceof Error ? e.message : 'Accès au microphone refusé.',
      });
    }
  }

  async stopDictation(): Promise<string> {
    if (!this.state.dictating) return '';
    const wavBase64 = this.recorder.stopAndEncode();
    this.set({ dictating: false, level: 0 });
    if (!wavBase64) return '';
    return this.transcribeWav(wavBase64);
  }

  /** Ouvre le mode Chat Vocal direct. */
  async openVoiceChat(ctx: VoiceChatSendContext): Promise<void> {
    this.sendCtx = ctx;
    this.activeSessionId = this.store.getState().selectedId;
    this.sentenceBuffer.reset();
    this.player.stop();
    this.set({
      voiceChatOpen: true,
      muted: false,
      liveTranscript: '',
      liveReply: '',
      error: null,
      phase: 'listening',
    });
    void this.refreshStatus();
    void this.refreshMics();

    const settings = this.store.getState().settings;
    if (settings.voiceInputMode === 'vad') {
      await this.startVadLoop();
    }
  }

  updateSendContext(ctx: VoiceChatSendContext): void {
    this.sendCtx = ctx;
  }

  closeVoiceChat(): void {
    this.recorder.stop();
    this.player.stop();
    this.sentenceBuffer.reset();
    this.set({
      voiceChatOpen: false,
      phase: 'idle',
      level: 0,
      pttPressed: false,
      liveTranscript: '',
      liveReply: '',
    });
  }

  toggleMute(): void {
    const next = !this.state.muted;
    this.set({ muted: next });
    if (next) {
      this.recorder.setPaused(true);
      if (this.state.phase === 'listening') this.set({ phase: 'idle', level: 0 });
    } else if (this.state.voiceChatOpen) {
      const settings = this.store.getState().settings;
      if (settings.voiceInputMode === 'vad') {
        if (!this.recorder.active) void this.startVadLoop();
        else this.recorder.setPaused(false);
        this.set({ phase: 'listening' });
      }
    }
  }

  /** Mode Push-to-Talk : début de prise de parole. */
  async startPtt(): Promise<void> {
    if (!this.state.voiceChatOpen || this.state.pttPressed) return;
    this.interrupt();
    this.set({ pttPressed: true, phase: 'listening', error: null });
    const settings = this.store.getState().settings;
    try {
      await this.recorder.start({
        ...(settings.voiceMicDeviceId ? { deviceId: settings.voiceMicDeviceId } : {}),
        vad: false,
        onLevel: (level) => this.set({ level }),
      });
    } catch (e) {
      this.set({
        pttPressed: false,
        phase: 'error',
        error: e instanceof Error ? e.message : 'Accès au microphone refusé.',
      });
    }
  }

  /** Mode Push-to-Talk : relâchement → transcription + envoi au chat. */
  async stopPtt(): Promise<void> {
    if (!this.state.pttPressed) return;
    const wav = this.recorder.stopAndEncode();
    this.set({ pttPressed: false, level: 0 });
    if (!wav) {
      this.set({ phase: 'idle' });
      return;
    }
    await this.handleVoiceUtterance(wav);
  }

  /** Barge-in : coupe immédiatement la parole de Lumio et interrompt le tour en cours. */
  interrupt(): void {
    this.stopSpeaking();
    const sid = this.activeSessionId ?? this.store.getState().selectedId;
    if (sid) {
      const s = this.store.getState().sessions[sid];
      if (s?.status === 'working') void this.chat.interrupt(sid);
    }
    if (this.state.voiceChatOpen && !this.state.muted) {
      this.recorder.setPaused(false);
      this.set({ phase: 'listening' });
    }
  }

  private async startVadLoop(): Promise<void> {
    const settings = this.store.getState().settings;
    try {
      await this.recorder.start({
        ...(settings.voiceMicDeviceId ? { deviceId: settings.voiceMicDeviceId } : {}),
        vad: true,
        onLevel: (level) => this.set({ level }),
        onSpeechStart: () => {
          // Barge-in : si l'utilisateur parle pendant que Lumio parle, on coupe la lecture.
          if (this.player.isSpeaking) this.interrupt();
          this.set({ phase: 'listening' });
        },
        onUtterance: (wav) => {
          void this.handleVoiceUtterance(wav);
        },
      });
    } catch (e) {
      this.set({
        phase: 'error',
        error: e instanceof Error ? e.message : 'Accès au microphone refusé.',
      });
    }
  }

  private async handleVoiceUtterance(wavBase64: string): Promise<void> {
    this.recorder.setPaused(true);
    this.set({ phase: 'transcribing', error: null });
    const text = await this.transcribeWav(wavBase64);
    if (!text) {
      if (this.state.voiceChatOpen && !this.state.muted) {
        this.recorder.setPaused(false);
        this.set({ phase: 'listening' });
      } else {
        this.set({ phase: 'idle' });
      }
      return;
    }

    this.sentenceBuffer.reset();
    this.streamedForMessage = false;
    this.set({ liveTranscript: text, liveReply: '', phase: 'thinking' });

    await this.chat.send(
      text,
      this.sendCtx.model,
      this.sendCtx.provider,
      this.sendCtx.effort,
      [],
      true,
    );
    this.activeSessionId = this.store.getState().selectedId;
  }

  private async transcribeWav(audioBase64: string): Promise<string> {
    const settings = this.store.getState().settings;
    try {
      const r = await this.client.request(
        {
          type: 'voice.transcribe',
          audioBase64,
          language: settings.voiceLanguage,
          model: settings.voiceSttModel,
        },
        { timeoutMs: 60_000 },
      );
      if (r.command === 'voice.transcribe') return r.data.text.trim();
    } catch (e) {
      this.set({
        phase: 'error',
        error: e instanceof Error ? e.message : 'Erreur de transcription vocale.',
      });
    }
    return '';
  }

  private enqueueSentence(sentence: string, voiceIdOverride?: string, speedOverride?: number): void {
    const settings = this.store.getState().settings;
    const voiceId = voiceIdOverride ?? settings.voiceId;
    const speed = speedOverride ?? settings.voiceSpeed;

    // Si voix système sélectionnée OU moteur = system OU Piper non prêt → synthèse navigateur instantanée.
    const isSystemVoice = voiceId.startsWith('system:');
    const piperReady =
      Boolean(this.state.status?.piperInstalled) &&
      Boolean(this.state.status?.voices.find((v) => v.id === voiceId && v.installed));

    if (isSystemVoice || settings.voiceEngine === 'system' || !piperReady) {
      const voiceUri = isSystemVoice ? voiceId.slice('system:'.length) : undefined;
      this.player.enqueueSystem(sentence, voiceUri, speed);
      return;
    }

    const wavPromise = this.client
      .request(
        { type: 'voice.synthesize', text: sentence, voiceId, speed },
        { timeoutMs: 30_000 },
      )
      .then((r) => (r.command === 'voice.synthesize' ? r.data.audioBase64 : null))
      .catch(() => null);
    this.player.enqueueWav(wavPromise);
  }

  private onServerMessage(m: ServerMessage): void {
    if (m.type === 'voice.downloadProgress') {
      const key = `${m.progress.target}:${m.progress.id}`;
      const next = { ...this.state.downloads };
      if (m.progress.status === 'done') delete next[key];
      else next[key] = m.progress;
      this.set({ downloads: next });
      return;
    }

    if (m.type !== 'event') return;
    const ev = m.event;
    const settings = this.store.getState().settings;
    const shouldSpeak = this.state.voiceChatOpen || settings.voiceAutoSpeak;
    if (!shouldSpeak) return;

    const targetSession = this.activeSessionId ?? this.store.getState().selectedId;
    if (!targetSession || ev.sessionId !== targetSession) return;

    if (ev.type === 'message.delta') {
      this.streamedForMessage = true;
      if (this.state.voiceChatOpen) {
        this.set({ liveReply: this.state.liveReply + ev.text });
      }
      const sentences = this.sentenceBuffer.push(ev.text);
      for (const s of sentences) this.enqueueSentence(s);
    } else if (ev.type === 'message.completed') {
      if (this.streamedForMessage) {
        for (const s of this.sentenceBuffer.flush()) this.enqueueSentence(s);
        this.streamedForMessage = false;
      } else if (ev.text.trim()) {
        if (this.state.voiceChatOpen) this.set({ liveReply: ev.text });
        const cleaned = cleanSpeechText(ev.text);
        if (cleaned) this.enqueueSentence(cleaned);
      }
    } else if (ev.type === 'turn.completed') {
      for (const s of this.sentenceBuffer.flush()) this.enqueueSentence(s);
      this.streamedForMessage = false;
      if (this.state.voiceChatOpen && !this.player.isSpeaking && !this.state.muted) {
        this.recorder.setPaused(false);
        this.set({ phase: 'listening' });
      }
    }
  }
}
