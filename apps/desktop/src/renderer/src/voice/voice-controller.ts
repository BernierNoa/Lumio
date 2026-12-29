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
  /** Session vocale intégrée dans la présence JARVIS de Lumy (sans recouvrir par VoiceChatOverlay). */
  lumyVoiceActive: boolean;
  dictating: boolean;
  muted: boolean;
  pttPressed: boolean;
  level: number;
  liveTranscript: string;
  liveReply: string;
  speakingMessageId: string | null;
  /** Annonce spontanée de Lumy en cours de lecture. */
  announcement: string | null;
  downloads: Record<string, VoiceDownloadProgress>;
  error: string | null;
}

const INITIAL_STATE: VoiceUiState = {
  status: null,
  systemVoices: [],
  mics: [],
  phase: 'idle',
  voiceChatOpen: false,
  lumyVoiceActive: false,
  dictating: false,
  muted: false,
  pttPressed: false,
  level: 0,
  liveTranscript: '',
  liveReply: '',
  speakingMessageId: null,
  announcement: null,
  downloads: {},
  error: null,
};

const ANNOUNCE_POLL_MS = 300;
const ANNOUNCE_MAX_AGE_MS = 2 * 60_000;

export interface VoiceChatSendContext {
  model: string;
  provider?: Provider;
  effort?: Effort | null;
  /** Session cible explicite (ex. conversation principale de Lumy). */
  sessionId?: string | null;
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
  /** Tour vocal en cours côté agent (couvre les silences entre deux phrases synthétisées). */
  private turnActive = false;
  /** Tour interrompu : ses derniers messages ne doivent plus être lus. */
  private ignoreTurn = false;
  /** Annonces spontanées en attente d'un moment où personne ne parle. */
  private announcements: Array<{ text: string; at: number }> = [];
  private announceTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly client: CoreClient,
    private readonly store: ChatStore,
    private readonly chat: ChatController,
  ) {
    this.player = new VoicePlayer((speaking) => {
      const active = this.state.voiceChatOpen || this.state.lumyVoiceActive;
      const vad = this.store.getState().settings.voiceInputMode === 'vad';
      if (speaking) {
        this.set({ phase: 'speaking' });
        // Annonce au milieu d'un tour : micro fermé, sinon répondre « oui » interromprait ce tour.
        if (active && vad && !(this.state.announcement && this.turnActive)) {
          // Micro rouvert pendant la parole : l'utilisateur peut couper Lumio à la voix.
          this.recorder.setBargeIn(true);
          if (!this.state.muted) this.recorder.setPaused(false);
        }
      } else if (active && vad && this.turnActive && !this.state.muted) {
        // Silence entre deux phrases : le tour continue, l'écoute reste en mode interruption.
        this.set({ speakingMessageId: null, announcement: null, phase: 'thinking' });
      } else {
        this.recorder.setBargeIn(false);
        this.set({
          speakingMessageId: null,
          announcement: null,
          phase: active ? (this.state.muted ? 'idle' : 'listening') : 'idle',
        });
        if (active && !this.state.muted) {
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
    this.clearAnnouncements();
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
  speakText(text: string, opts?: { voiceId?: string; speed?: number; messageId?: string }): void {
    const cleaned = cleanSpeechText(text);
    if (!cleaned) return;
    this.player.stop();
    if (opts?.messageId) this.set({ speakingMessageId: opts.messageId });
    this.enqueueSentence(cleaned, opts?.voiceId, opts?.speed);
  }

  /** Annonce spontanée de Lumy : attend que ni l'utilisateur ni Lumio ne parlent, sans jamais couper. */
  announce(text: string): void {
    const cleaned = cleanSpeechText(text);
    if (!cleaned) return;
    this.announcements.push({ text: cleaned, at: Date.now() });
    if (!this.state.status) void this.refreshStatus();
    this.announceTimer ??= setInterval(() => this.flushAnnouncements(), ANNOUNCE_POLL_MS);
  }

  private flushAnnouncements(): void {
    // Une annonce trop ancienne n'a plus d'intérêt : elle reste lisible dans la boîte de réception.
    this.announcements = this.announcements.filter((a) => Date.now() - a.at < ANNOUNCE_MAX_AGE_MS);
    if (!this.announcements.length) return this.clearAnnouncements();
    const { phase, dictating, pttPressed } = this.state;
    // Permis pendant que Lumy réfléchit : elle attend peut-être justement l'accord qu'on annonce.
    const quiet =
      !this.player.isSpeaking &&
      !dictating &&
      !pttPressed &&
      !this.recorder.hearing &&
      phase !== 'transcribing';
    if (!quiet) return;
    const { text } = this.announcements.shift()!;
    this.set({ announcement: text });
    this.enqueueSentence(text);
  }

  private clearAnnouncements(): void {
    this.announcements = [];
    if (this.announceTimer) clearInterval(this.announceTimer);
    this.announceTimer = null;
  }

  /**
   * Action principale de l'orbe : coupe la parole, interrompt le tour vocal, arrête l'écoute ou la démarre.
   * Couper une annonce hors conversation vocale n'interrompt aucune session. En « appuyer pour parler », un clic
   * ouvre le micro et le suivant envoie (la touche Espace n'agit que dans l'onglet Lumy).
   */
  toggleLumyVoice(sessionId: string, ctx?: Partial<VoiceChatSendContext>): void {
    const { lumyVoiceActive, phase } = this.state;
    if (this.store.getState().settings.voiceInputMode === 'ptt') {
      if (this.state.pttPressed) void this.stopPtt();
      else if (!lumyVoiceActive && phase === 'speaking') this.stopSpeaking();
      else if (!lumyVoiceActive) void this.startLumyVoice(sessionId, ctx).then(() => this.startPtt());
      else if (phase === 'speaking' || phase === 'thinking' || phase === 'transcribing') this.interrupt();
      else void this.startPtt();
    } else if (!lumyVoiceActive) {
      if (phase === 'speaking') this.stopSpeaking();
      else void this.startLumyVoice(sessionId, ctx);
    } else if (phase === 'speaking' || phase === 'thinking' || phase === 'transcribing') this.interrupt();
    else this.stopLumyVoice();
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
    this.activeSessionId = ctx.sessionId ?? this.store.getState().selectedId;
    this.sentenceBuffer.reset();
    this.player.stop();
    this.set({
      voiceChatOpen: true,
      lumyVoiceActive: false,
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

  /** Démarre la voix directe intégrée dans la présence JARVIS de Lumy (sans modale par-dessus). */
  async startLumyVoice(sessionId: string, ctx?: Partial<VoiceChatSendContext>): Promise<void> {
    this.sendCtx = { ...this.sendCtx, ...ctx, sessionId };
    this.activeSessionId = sessionId;
    this.sentenceBuffer.reset();
    this.player.stop();
    this.set({
      voiceChatOpen: false,
      lumyVoiceActive: true,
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

  stopLumyVoice(): void {
    if (!this.state.lumyVoiceActive) return;
    this.turnActive = false;
    this.recorder.stop();
    this.player.stop();
    this.sentenceBuffer.reset();
    this.set({
      lumyVoiceActive: false,
      phase: 'idle',
      level: 0,
      pttPressed: false,
    });
  }

  updateSendContext(ctx: VoiceChatSendContext): void {
    this.sendCtx = ctx;
    if (ctx.sessionId) this.activeSessionId = ctx.sessionId;
  }

  closeVoiceChat(): void {
    this.turnActive = false;
    this.recorder.stop();
    this.player.stop();
    this.sentenceBuffer.reset();
    this.set({
      voiceChatOpen: false,
      lumyVoiceActive: false,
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
    const active = this.state.voiceChatOpen || this.state.lumyVoiceActive;
    if (next) {
      this.recorder.setPaused(true);
      if (this.state.phase === 'listening') this.set({ phase: 'idle', level: 0 });
    } else if (active) {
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
    const active = this.state.voiceChatOpen || this.state.lumyVoiceActive;
    if (!active || this.state.pttPressed) return;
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
    this.turnActive = false;
    this.stopSpeaking();
    const sid = this.activeSessionId ?? this.store.getState().selectedId;
    if (sid) {
      const s = this.store.getState().sessions[sid];
      if (s?.status === 'working') {
        this.ignoreTurn = true;
        void this.chat.interrupt(sid);
      }
    }
    const active = this.state.voiceChatOpen || this.state.lumyVoiceActive;
    if (active && !this.state.muted) {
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
          if (this.player.isSpeaking || this.turnActive) this.interrupt();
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
    const active = this.state.voiceChatOpen || this.state.lumyVoiceActive;
    if (!text) {
      if (active && !this.state.muted) {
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

    // Après une interruption, le cœur refuse un message tant que le tour coupé n'est pas clos.
    await this.waitForIdle(this.sendCtx.sessionId ?? this.store.getState().selectedId);
    this.ignoreTurn = false;
    this.turnActive = true;
    let sent: boolean | void;
    if (this.sendCtx.sessionId) {
      this.activeSessionId = this.sendCtx.sessionId;
      sent = await this.chat.sendCode(this.sendCtx.sessionId, text, [], [], true);
    } else {
      sent = await this.chat.send(
        text,
        this.sendCtx.model,
        this.sendCtx.provider,
        this.sendCtx.effort,
        [],
        true,
      );
      this.activeSessionId = this.store.getState().selectedId;
    }
    if (sent === false) this.recoverFromError('Message non envoyé : réessaie.');
  }

  private async waitForIdle(sessionId: string | null | undefined, timeoutMs = 3_000): Promise<void> {
    const busy = () =>
      sessionId ? this.store.getState().sessions[sessionId]?.status === 'working' : false;
    const until = Date.now() + timeoutMs;
    while (busy() && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  }

  /** Le tour ne se terminera pas : rend la main à l'utilisateur et affiche la cause. */
  private recoverFromError(message: string): void {
    this.turnActive = false;
    this.ignoreTurn = false;
    this.streamedForMessage = false;
    this.sentenceBuffer.reset();
    this.set({ error: message });
    const active = this.state.voiceChatOpen || this.state.lumyVoiceActive;
    // Une phrase encore en lecture : la fin de lecture rouvrira le micro.
    if (!active || this.player.isSpeaking) return;
    this.recorder.setBargeIn(false);
    if (!this.state.muted) this.recorder.setPaused(false);
    const listens = !this.state.muted && this.store.getState().settings.voiceInputMode === 'vad';
    this.set({ phase: listens ? 'listening' : 'idle' });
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

  private enqueueSentence(
    sentence: string,
    voiceIdOverride?: string,
    speedOverride?: number,
  ): void {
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
      .request({ type: 'voice.synthesize', text: sentence, voiceId, speed }, { timeoutMs: 30_000 })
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
    const liveVoice = this.state.voiceChatOpen || this.state.lumyVoiceActive;
    const shouldSpeak = liveVoice || settings.voiceAutoSpeak;
    if (!shouldSpeak) return;

    const targetSession = this.activeSessionId ?? this.store.getState().selectedId;
    if (!targetSession || ev.sessionId !== targetSession) return;

    if (ev.type === 'error') {
      if (liveVoice) this.recoverFromError(ev.message);
      return;
    }
    if (this.ignoreTurn) {
      if (ev.type === 'turn.completed') this.ignoreTurn = false;
      return;
    }

    if (ev.type === 'message.delta') {
      this.streamedForMessage = true;
      if (liveVoice) {
        this.set({ liveReply: this.state.liveReply + ev.text });
      }
      const sentences = this.sentenceBuffer.push(ev.text);
      for (const s of sentences) this.enqueueSentence(s);
    } else if (ev.type === 'message.completed') {
      if (this.streamedForMessage) {
        for (const s of this.sentenceBuffer.flush()) this.enqueueSentence(s);
        this.streamedForMessage = false;
      } else if (ev.text.trim()) {
        if (liveVoice) this.set({ liveReply: ev.text });
        const cleaned = cleanSpeechText(ev.text);
        if (cleaned) this.enqueueSentence(cleaned);
      }
    } else if (ev.type === 'turn.completed') {
      this.turnActive = false;
      for (const s of this.sentenceBuffer.flush()) this.enqueueSentence(s);
      this.streamedForMessage = false;
      if (liveVoice && !this.player.isSpeaking && !this.state.muted) {
        this.recorder.setBargeIn(false);
        this.recorder.setPaused(false);
        this.set({ phase: 'listening' });
      }
    }
  }
}
