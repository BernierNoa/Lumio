import type {
  Effort,
  LumyAsk,
  Provider,
  ServerMessage,
  VoiceApiKeyProvider,
  VoiceDownloadProgress,
  VoiceDownloadTarget,
  VoiceEngine,
  VoiceRemoveTarget,
  VoiceStatus,
} from '@lumio/protocol';
import type { ChatController } from '../chat/controller';
import type { CoreClient } from '../core/client';
import type { ChatStore } from '../store';
import { VoiceRecorder } from './audio-capture';
import { VoicePlayer, rankSystemVoices } from './audio-player';
import { parseSpokenAnswer } from './spoken-answer';
import { matchWakeWord } from './wake-word';
import { StreamSentenceBuffer, cleanSpeechText } from './speech-stream';

export type VoicePhase = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking' | 'error';

export interface SystemVoiceOption {
  id: string;
  voiceURI: string;
  name: string;
  lang: string;
  natural?: boolean;
}

export interface MicDevice {
  deviceId: string;
  label: string;
}

/** Question de Lumy en attente d'un oui ou d'un non. */
export interface VoiceAsk {
  id: string;
  text: string;
  /** Faux : seul « non » est possible ici, l'accord se donne à l'écran. */
  canApprove: boolean;
  /** Conversation concernée, à ouvrir pour répondre à l'écran (null : onglet Lumy). */
  sessionId: string | null;
  /** Le micro écoute la réponse en ce moment. */
  listening: boolean;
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
  previewingVoiceId: string | null;
  /** Annonce spontanée de Lumy en cours de lecture. */
  announcement: string | null;
  ask: VoiceAsk | null;
  /** Mot d'éveil activé sur cet appareil (jamais partagé : activer un PC n'ouvre pas le micro du téléphone). */
  wakeEnabled: boolean;
  /** Le micro de veille est ouvert. */
  wakeListening: boolean;
  wakeError: string | null;
  /** Conversation ouverte à la voix : mains libres même en « appuyer pour parler ». */
  woken: boolean;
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
  previewingVoiceId: null,
  announcement: null,
  ask: null,
  wakeEnabled: false,
  wakeListening: false,
  wakeError: null,
  woken: false,
  downloads: {},
  error: null,
};

const ANNOUNCE_POLL_MS = 300;
const ANNOUNCE_MAX_AGE_MS = 2 * 60_000;
/** Micro ouvert : silence toléré avant de renoncer à la réponse vocale. */
const ANSWER_SILENCE_MS = 20_000;
/** Micro fermé : durée pendant laquelle un clic sur l'orbe répond à la question. */
const ASK_VISIBLE_MS = 60_000;
/** Au-delà, une phrase incomprise est une vraie phrase pour Lumy, pas un oui ou un non mal entendu. */
const SHORT_ANSWER_WORDS = 3;

const WAKE_KEY = 'lumio.wakeWord';
/** Un appel suivi d'une demande tient largement dedans ; au-delà, c'est une conversation de fond. */
const WAKE_MAX_MS = 15_000;
const WAKE_SILENCE_MS = 800;
/** Conversation ouverte à la voix : refermée après ce silence. */
const WOKEN_IDLE_MS = 30_000;
const WAKE_MAX_FAILURES = 3;

function readWakeEnabled(): boolean {
  try {
    return window.localStorage.getItem(WAKE_KEY) === '1';
  } catch {
    return false;
  }
}

interface Announcement {
  text: string;
  at: number;
  ask?: LumyAsk;
  sessionId?: string;
}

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
  private announcements: Announcement[] = [];
  private announceTimer: ReturnType<typeof setInterval> | null = null;
  private askTimer: ReturnType<typeof setTimeout> | null = null;
  /** Micro ouvert uniquement pour une réponse, hors conversation vocale : refermé dès la question réglée. */
  private oneShot = false;
  /** L'utilisateur a coupé la question pour y répondre tout de suite. */
  private answerNow = false;
  private askRetried = false;
  /** Micro de veille, distinct de celui des conversations. */
  private readonly wakeRecorder = new VoiceRecorder();
  private wakeStarting = false;
  private wakeBusy = false;
  /** Dernier énoncé entendu pendant une transcription : le plus récent seul compte. */
  private wakeNext: string | null = null;
  private wakeFailures = 0;
  /** Une seule fenêtre de Lumio écoute à la fois. */
  private wakeLock: 'none' | 'asked' | 'held' = 'none';
  private releaseWakeLock: (() => void) | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private onWake: ((rest: string) => Promise<void>) | null = null;
  private readonly unsubSettings: () => void;
  private disposed = false;

  constructor(
    private readonly client: CoreClient,
    private readonly store: ChatStore,
    private readonly chat: ChatController,
  ) {
    this.player = new VoicePlayer((speaking) => {
      const active = this.state.voiceChatOpen || this.state.lumyVoiceActive;
      const vad = this.vadMode;
      if (this.state.ask) {
        if (!speaking) return this.onAskSpoken();
        // Micro fermé pendant la question : son écho ne doit jamais passer pour une réponse.
        this.recorder.setPaused(true);
        this.clearAskTimer();
        this.set({ phase: 'speaking', ask: { ...this.state.ask, listening: false } });
        return;
      }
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
        this.set({
          speakingMessageId: null,
          previewingVoiceId: null,
          announcement: null,
          phase: 'thinking',
        });
      } else {
        this.recorder.setBargeIn(false);
        this.set({
          speakingMessageId: null,
          previewingVoiceId: null,
          announcement: null,
          phase: active ? (this.state.muted ? 'idle' : 'listening') : 'idle',
        });
        if (active && !this.state.muted) {
          this.recorder.setPaused(false);
        }
      }
    });

    this.unsubClient = this.client.subscribe((m) => this.onServerMessage(m));
    this.unsubSettings = this.store.subscribe((s, prev) => {
      if (s.link !== prev.link) this.syncWake();
      if (s.settings.voiceMicDeviceId !== prev.settings.voiceMicDeviceId) this.restartWake();
    });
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
    this.disposed = true;
    this.clearAnnouncements();
    this.closeVoiceChat();
    this.syncWake();
    this.unsubSettings();
    this.unsubClient?.();
  }

  private set(patch: Partial<VoiceUiState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
    // Le niveau du micro change dix fois par seconde et n'influe sur rien ici.
    if (Object.keys(patch).every((k) => k === 'level')) return;
    this.syncWake();
    this.syncIdle();
  }

  // ---------- mot d'éveil « Hey Lumy » ----------

  /** Appelé au démarrage : sans gestionnaire, le micro de veille ne s'ouvre jamais. */
  enableWake(handler: (rest: string) => Promise<void>): void {
    this.onWake = handler;
    this.set({ wakeEnabled: readWakeEnabled() });
  }

  setWakeEnabled(on: boolean): void {
    try {
      if (on) window.localStorage.setItem(WAKE_KEY, '1');
      else window.localStorage.removeItem(WAKE_KEY);
    } catch {
      /* Stockage indisponible : le choix vaut pour cette session. */
    }
    this.wakeFailures = 0;
    this.set({ wakeEnabled: on, wakeError: null });
  }

  /** Whisper et le modèle choisi sont installés sur la machine. */
  get canWake(): boolean {
    const { status } = this.state;
    const model = this.store.getState().settings.voiceSttModel;
    return !!status?.whisperInstalled && status.sttModels.some((m) => m.id === model && m.installed);
  }

  private get wakeWanted(): boolean {
    const s = this.state;
    return (
      !this.disposed &&
      s.wakeEnabled &&
      s.wakeError === null &&
      this.onWake !== null &&
      this.store.getState().link === 'open' &&
      this.canWake &&
      !this.conversing &&
      !s.dictating &&
      !s.ask
    );
  }

  /** Ouvre, met en pause ou ferme le micro de veille selon ce que fait la voix. */
  private syncWake(): void {
    this.syncWakeLock();
    const wanted = this.wakeWanted && this.wakeLock === 'held';
    if (!wanted) {
      this.wakeNext = null;
      if (this.wakeRecorder.active) this.wakeRecorder.stop();
    } else if (!this.wakeRecorder.active) {
      if (!this.wakeStarting) void this.startWake();
      return;
    } else this.wakeRecorder.setPaused(this.player.isSpeaking);
    // Reste vrai pendant une annonce : l'analyse est en pause, mais le micro est bien ouvert.
    if (this.state.wakeListening !== wanted) this.set({ wakeListening: wanted });
  }

  private syncWakeLock(): void {
    const enabled = this.state.wakeEnabled && !this.disposed;
    if (!enabled) {
      // Rendu : la place n'est redemandée qu'une fois l'ancienne demande close (`finally`).
      if (this.wakeLock === 'held') this.wakeLock = this.releaseWakeLock ? 'asked' : 'none';
      this.releaseWakeLock?.();
      this.releaseWakeLock = null;
      return;
    }
    if (this.wakeLock !== 'none') return;
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    if (!locks) {
      this.wakeLock = 'held';
      return;
    }
    this.wakeLock = 'asked';
    void locks
      .request('lumio-wake-word', () => {
        // Désactivé pendant l'attente : la place est rendue aussitôt.
        if (!this.state.wakeEnabled || this.disposed) return;
        return new Promise<void>((release) => {
          this.releaseWakeLock = release;
          this.wakeLock = 'held';
          this.syncWake();
        });
      })
      .catch(() => undefined)
      .finally(() => {
        this.wakeLock = 'none';
        this.syncWake();
      });
  }

  private restartWake(): void {
    if (this.wakeRecorder.active) this.wakeRecorder.stop();
    if (this.state.wakeError) this.set({ wakeError: null });
    else this.syncWake();
  }

  private async startWake(): Promise<void> {
    this.wakeStarting = true;
    const { voiceMicDeviceId } = this.store.getState().settings;
    try {
      await this.wakeRecorder.start({
        ...(voiceMicDeviceId ? { deviceId: voiceMicDeviceId } : {}),
        vad: true,
        silenceMs: WAKE_SILENCE_MS,
        maxMs: WAKE_MAX_MS,
        onUtterance: (wav) => void this.hearWake(wav),
      });
    } catch (e) {
      this.set({ wakeError: e instanceof Error ? e.message : 'Accès au microphone refusé.' });
    } finally {
      this.wakeStarting = false;
    }
    // Une conversation a pu commencer pendant l'ouverture du micro : il est alors refermé ici.
    if (this.wakeRecorder.active || this.wakeWanted) this.syncWake();
  }

  private async hearWake(wav: string): Promise<void> {
    if (this.wakeBusy) {
      this.wakeNext = wav;
      return;
    }
    this.wakeBusy = true;
    try {
      for (let next: string | null = wav; next && this.wakeWanted; ) {
        this.wakeNext = null;
        const { voiceLanguage, voiceSttModel } = this.store.getState().settings;
        const r = await this.client.request(
          {
            type: 'voice.transcribe',
            audioBase64: next,
            language: voiceLanguage,
            model: voiceSttModel,
            background: true,
          },
          { timeoutMs: 60_000 },
        );
        this.wakeFailures = 0;
        // Tout ce qui ne s'adresse pas à Lumy est oublié ici, sans être affiché ni enregistré.
        const rest = r.command === 'voice.transcribe' ? matchWakeWord(r.data.text) : null;
        if (rest !== null && this.wakeWanted) {
          await this.onWake?.(rest);
          return;
        }
        next = this.wakeNext;
      }
    } catch (e) {
      this.wakeFailures++;
      if (this.wakeFailures >= WAKE_MAX_FAILURES)
        this.set({ wakeError: e instanceof Error ? e.message : String(e) });
    } finally {
      this.wakeBusy = false;
    }
  }

  /** « Hey Lumy » entendu : ouvre la conversation, avec la demande si elle suivait l'appel. */
  async wakeUp(sessionId: string, rest: string, ctx?: Partial<VoiceChatSendContext>): Promise<void> {
    if (this.conversing) return;
    await this.startLumyVoice(sessionId, ctx, true);
    if (!this.state.lumyVoiceActive || !this.recorder.active) return;
    if (rest) await this.sendTranscript(rest);
    else this.say('Oui ?');
  }

  /** Conversation ouverte à la voix : personne n'est là pour cliquer, elle se referme seule. */
  private syncIdle(): void {
    const waiting =
      this.state.woken && !this.state.muted && ['listening', 'idle', 'error'].includes(this.state.phase);
    if (!waiting) {
      if (this.idleTimer) clearTimeout(this.idleTimer);
      this.idleTimer = null;
    } else this.idleTimer ??= setTimeout(() => this.onIdle(), WOKEN_IDLE_MS);
  }

  private onIdle(): void {
    this.idleTimer = null;
    if (this.recorder.hearing || this.state.ask) this.syncIdle();
    else this.stopLumyVoice();
  }

  /** Le micro détecte lui-même la parole (sinon : appuyer pour parler). */
  private get vadMode(): boolean {
    return this.state.woken || this.store.getState().settings.voiceInputMode === 'vad';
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
      const list: SystemVoiceOption[] = rankSystemVoices(raw).map(({ voice: v, natural }) => ({
        id: `system:${v.voiceURI}`,
        voiceURI: v.voiceURI,
        name: v.name,
        lang: v.lang,
        natural,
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

  async setApiKey(provider: VoiceApiKeyProvider, apiKey: string): Promise<boolean> {
    try {
      const r = await this.client.request({ type: 'voice.setApiKey', provider, apiKey });
      if (r.command === 'voice.setApiKey') {
        this.set({ status: r.data.status, error: null });
        return true;
      }
      return false;
    } catch (e) {
      this.set({ error: e instanceof Error ? e.message : String(e) });
      return false;
    }
  }

  async removeModel(target: VoiceRemoveTarget, itemId: string): Promise<void> {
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
    opts?: {
      voiceId?: string;
      engine?: VoiceEngine;
      speed?: number;
      messageId?: string;
      previewVoiceId?: string;
    },
  ): void {
    const cleaned = cleanSpeechText(text);
    if (!cleaned) return;
    this.player.stop();
    if (opts?.messageId) this.set({ speakingMessageId: opts.messageId });
    if (opts?.previewVoiceId) this.set({ previewingVoiceId: opts.previewVoiceId, error: null });
    this.enqueueSentence(cleaned, {
      ...(opts?.voiceId !== undefined ? { voiceId: opts.voiceId } : {}),
      ...(opts?.engine !== undefined ? { engine: opts.engine } : {}),
      ...(opts?.speed !== undefined ? { speed: opts.speed } : {}),
      isPreview: Boolean(opts?.previewVoiceId),
    });
  }

  /** Annonce spontanée de Lumy : attend que ni l'utilisateur ni Lumio ne parlent, sans jamais couper. */
  announce(text: string, opts: { ask?: LumyAsk; sessionId?: string } = {}): void {
    // Une question est dite telle quelle : le nettoyage retirerait des morceaux de la commande à autoriser.
    const cleaned = opts.ask ? text.replace(/\s+/g, ' ').trim() : cleanSpeechText(text);
    if (!cleaned) return;
    this.announcements.push({ ...opts, text: cleaned, at: Date.now() });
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
      !this.state.ask &&
      !this.player.isSpeaking &&
      !dictating &&
      !pttPressed &&
      !this.recorder.hearing &&
      phase !== 'transcribing';
    if (!quiet) return;
    const { text, ask, sessionId } = this.announcements.shift()!;
    this.askRetried = false;
    this.answerNow = false;
    this.set({
      announcement: text,
      ask: ask ? { ...ask, text, sessionId: sessionId ?? null, listening: false } : null,
    });
    this.enqueueSentence(text);
  }

  private clearAnnouncements(): void {
    this.announcements = [];
    if (this.announceTimer) clearInterval(this.announceTimer);
    this.announceTimer = null;
  }

  // ---------- réponse à une question de Lumy ----------

  private get conversing(): boolean {
    return this.state.voiceChatOpen || this.state.lumyVoiceActive;
  }

  private get handsFree(): boolean {
    return this.conversing && this.vadMode;
  }

  private clearAskTimer(): void {
    if (this.askTimer) clearTimeout(this.askTimer);
    this.askTimer = null;
  }

  private armAskTimer(): void {
    this.clearAskTimer();
    this.askTimer = setTimeout(
      () => this.endAsk(),
      this.state.ask?.listening ? ANSWER_SILENCE_MS : ASK_VISIBLE_MS,
    );
  }

  /** La question vient d'être dite : écoute la réponse si le micro peut l'être, sinon attend un clic. */
  private onAskSpoken(): void {
    const { ask, muted } = this.state;
    if (!ask) return;
    const listening = this.handsFree && !muted;
    this.set({
      announcement: null,
      speakingMessageId: null,
      phase: listening ? 'listening' : this.turnActive ? 'thinking' : 'idle',
      ask: { ...ask, listening },
    });
    if (listening) {
      this.recorder.setBargeIn(false);
      this.recorder.setPaused(false);
    }
    this.armAskTimer();
    const open =
      this.answerNow || this.oneShot || this.store.getState().settings.lumyPresence.autoListen;
    if (!this.conversing && open) void this.listenForAnswer();
  }

  /** Ouvre le micro pour répondre à la question en cours (clic sur l'orbe). */
  async listenForAnswer(): Promise<void> {
    const ask = this.state.ask;
    if (!ask) return;
    if (this.player.isSpeaking) {
      this.answerNow = true;
      this.player.stop();
      return;
    }
    if (this.handsFree) {
      this.set({ muted: false });
      if (!this.recorder.active) await this.startVadLoop();
      return this.onAskSpoken();
    }
    if (this.conversing) return this.startPtt();
    if (this.state.dictating) return;
    this.oneShot = true;
    if (!this.recorder.active) await this.startVadLoop();
    // Réglée pendant l'ouverture du micro (réponse à l'écran, autre appareil).
    if (this.state.ask?.id !== ask.id || !this.recorder.active) {
      this.oneShot = false;
      if (!this.state.dictating && !this.conversing) this.recorder.stop();
      return;
    }
    this.recorder.setPaused(false);
    this.set({ phase: 'listening', ask: { ...this.state.ask, listening: true } });
    this.armAskTimer();
  }

  /** Ferme la question côté voix (elle reste ouverte à l'écran) et rend le micro à ce qui se passait avant. */
  private endAsk(): void {
    if (!this.state.ask) return;
    this.clearAskTimer();
    this.set({ ask: null, announcement: null });
    if (this.oneShot) this.recorder.stop();
    this.oneShot = false;
    this.answerNow = false;
    if (this.player.isSpeaking) this.player.stop();
    if (this.turnActive && this.conversing) {
      this.recorder.setPaused(true);
      this.set({ phase: 'thinking' });
    } else if (this.handsFree && !this.state.muted) {
      this.recorder.setPaused(false);
      this.set({ phase: 'listening' });
    } else this.set({ phase: 'idle', level: 0 });
  }

  /** Question réglée ailleurs : ne plus la poser. */
  askClosed(askId: string): void {
    this.announcements = this.announcements.filter((a) => a.ask?.id !== askId);
    if (this.state.ask?.id === askId) this.endAsk();
  }

  /** Répond à la question en cours (boutons de l'orbe, ou voix : la réponse est alors confirmée à voix haute). */
  async answerAsk(decision: 'approved' | 'rejected', aloud = false): Promise<void> {
    const ask = this.state.ask;
    if (!ask) return;
    this.endAsk();
    try {
      await this.client.request({ type: 'lumy.ask.answer', askId: ask.id, decision });
      if (aloud) this.say(decision === 'approved' ? 'D’accord, c’est parti.' : 'D’accord, je n’en fais rien.');
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.set({ error: message });
      if (aloud) this.say(message);
    }
  }

  private say(text: string): void {
    this.set({ announcement: text });
    this.enqueueSentence(text);
  }

  /** Réponse entendue. Renvoie le texte s'il ne s'agit pas d'une réponse mais d'un message pour Lumy. */
  private async handleAnswer(wavBase64: string): Promise<string | null> {
    const asked = this.state.ask;
    this.clearAskTimer();
    this.recorder.setPaused(true);
    this.set({ phase: 'transcribing', error: null });
    const text = await this.transcribeWav(wavBase64);
    // La question a changé pendant la transcription : ce « oui » n'est pas pour la suivante.
    if (!asked || this.state.ask?.id !== asked.id) return null;
    const answer = parseSpokenAnswer(text);
    if (answer === 'no') await this.answerAsk('rejected', true);
    else if (answer === 'yes' && asked.canApprove) await this.answerAsk('approved', true);
    else if (answer === 'yes') {
      this.endAsk();
      this.say('Celle-ci se valide à l’écran.');
    } else if (
      this.conversing &&
      !this.turnActive &&
      text.split(/\s+/).length > SHORT_ANSWER_WORDS
    ) {
      this.endAsk();
      return text;
    } else if (!this.askRetried) {
      this.askRetried = true;
      this.say(asked.canApprove ? 'Je n’ai pas compris : oui, ou non ?' : 'Je n’ai pas compris.');
    } else {
      this.endAsk();
      this.say('Je te laisse répondre à l’écran.');
    }
    return null;
  }

  /**
   * Action principale de l'orbe : coupe la parole, interrompt le tour vocal, arrête l'écoute ou la démarre.
   * Couper une annonce hors conversation vocale n'interrompt aucune session. En « appuyer pour parler », un clic
   * ouvre le micro et le suivant envoie (la touche Espace n'agit que dans l'onglet Lumy).
   */
  toggleLumyVoice(sessionId: string, ctx?: Partial<VoiceChatSendContext>): void {
    const { lumyVoiceActive, phase, ask } = this.state;
    if (ask && !this.state.pttPressed) {
      // Second clic pendant l'écoute : referme le micro.
      if (ask.listening) this.endAsk();
      else void this.listenForAnswer();
    } else if (!this.vadMode) {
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

  previewVoice(
    voiceId: string,
    opts?: string | { sampleText?: string; engine?: VoiceEngine },
  ): void {
    const sampleText = typeof opts === 'string' ? opts : opts?.sampleText;
    const engine = typeof opts === 'string' ? undefined : opts?.engine;
    const catalogVoice = this.state.status?.voices.find((v) => v.id === voiceId);
    const text =
      sampleText ??
      catalogVoice?.sampleText ??
      'Bonjour ! Je suis Lumio, prêt à discuter avec toi.';
    this.set({ previewingVoiceId: voiceId, error: null });
    this.speakText(text, {
      voiceId,
      ...(engine !== undefined ? { engine } : {}),
      previewVoiceId: voiceId,
    });
  }

  stopSpeaking(): void {
    this.sentenceBuffer.reset();
    this.player.stop();
    this.set({ speakingMessageId: null, previewingVoiceId: null });
  }

  /** Dictée rapide dans le compositeur texte. */
  async startDictation(): Promise<void> {
    if (this.state.dictating) return;
    this.endAsk();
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
    this.endAsk();
    this.sendCtx = ctx;
    this.activeSessionId = ctx.sessionId ?? this.store.getState().selectedId;
    this.sentenceBuffer.reset();
    this.player.stop();
    this.set({
      voiceChatOpen: true,
      lumyVoiceActive: false,
      woken: false,
      muted: false,
      liveTranscript: '',
      liveReply: '',
      error: null,
      phase: 'listening',
    });
    void this.refreshStatus();
    void this.refreshMics();

    if (this.vadMode) {
      await this.startVadLoop();
    }
  }

  /** Démarre la voix directe intégrée dans la présence JARVIS de Lumy (sans modale par-dessus). */
  async startLumyVoice(
    sessionId: string,
    ctx?: Partial<VoiceChatSendContext>,
    woken = false,
  ): Promise<void> {
    this.endAsk();
    this.sendCtx = { ...this.sendCtx, ...ctx, sessionId };
    this.activeSessionId = sessionId;
    this.sentenceBuffer.reset();
    this.player.stop();
    this.set({
      voiceChatOpen: false,
      lumyVoiceActive: true,
      woken,
      muted: false,
      liveTranscript: '',
      liveReply: '',
      error: null,
      phase: 'listening',
    });
    void this.refreshStatus();
    void this.refreshMics();

    if (this.vadMode) {
      await this.startVadLoop();
    }
  }

  stopLumyVoice(): void {
    if (!this.state.lumyVoiceActive) return;
    this.endAsk();
    this.turnActive = false;
    this.recorder.stop();
    this.player.stop();
    this.sentenceBuffer.reset();
    this.set({
      lumyVoiceActive: false,
      woken: false,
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
    this.endAsk();
    this.turnActive = false;
    this.recorder.stop();
    this.player.stop();
    this.sentenceBuffer.reset();
    this.set({
      voiceChatOpen: false,
      lumyVoiceActive: false,
      woken: false,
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
      if (this.vadMode) {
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
    if (this.state.ask) {
      // Répondre à une question n'interrompt pas le tour qui l'attend.
      this.player.stop();
      this.clearAskTimer();
    } else this.interrupt();
    this.set({
      pttPressed: true,
      phase: 'listening',
      error: null,
      ask: this.state.ask && { ...this.state.ask, listening: true },
    });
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
      this.set({ phase: 'idle', ask: this.state.ask && { ...this.state.ask, listening: false } });
      if (this.state.ask) this.armAskTimer();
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
          // Prolongé, jamais annulé : un bruit trop bref ne donne aucun énoncé et laisserait le micro ouvert.
          if (this.state.ask) return this.armAskTimer();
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
    let text: string;
    if (this.state.ask) {
      const message = await this.handleAnswer(wavBase64);
      if (message === null) return;
      text = message;
    } else {
      this.recorder.setPaused(true);
      this.set({ phase: 'transcribing', error: null });
      text = await this.transcribeWav(wavBase64);
    }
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
    await this.sendTranscript(text);
  }

  private async sendTranscript(text: string): Promise<void> {
    this.recorder.setPaused(true);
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
    const listens = !this.state.muted && this.vadMode;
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

  private inferEngineFromVoiceId(voiceId: string): VoiceEngine | undefined {
    if (voiceId.startsWith('system:')) return 'system';
    if (voiceId.startsWith('supertonic:')) return 'supertonic';
    if (voiceId.startsWith('openai:')) return 'openai';
    if (voiceId.startsWith('elevenlabs:')) return 'elevenlabs';
    return undefined;
  }

  private isEngineReady(engine: VoiceEngine, voiceId: string): { ready: boolean; reason?: string } {
    const status = this.state.status;
    switch (engine) {
      case 'system':
        return { ready: true };
      case 'supertonic':
        if (status === null || status.supertonicInstalled) return { ready: true };
        return { ready: false, reason: 'Supertonic 3 HD n’est pas encore installé.' };
      case 'piper':
        if (
          status?.piperInstalled &&
          status.voices.some((v) => v.id === voiceId && v.installed)
        ) {
          return { ready: true };
        }
        return { ready: false, reason: 'Cette voix Piper n’est pas encore installée.' };
      case 'openai':
        if (status?.apiKeys?.openai) return { ready: true };
        return { ready: false, reason: 'Clé API OpenAI manquante.' };
      case 'elevenlabs':
        if (status?.apiKeys?.elevenlabs) return { ready: true };
        return { ready: false, reason: 'Clé API ElevenLabs manquante.' };
      case 'openai-compat':
        return { ready: true };
    }
  }

  private enqueueSentence(
    sentence: string,
    opts?: { voiceId?: string; engine?: VoiceEngine; speed?: number; isPreview?: boolean },
  ): void {
    const settings = this.store.getState().settings;
    let voiceId = opts?.voiceId ?? settings.voiceId;
    const speed = opts?.speed ?? settings.voiceSpeed;
    let engine: VoiceEngine =
      opts?.engine ??
      (opts?.voiceId ? this.inferEngineFromVoiceId(opts.voiceId) : undefined) ??
      (voiceId.startsWith('system:') ? 'system' : settings.voiceEngine);

    if (engine === 'system' || voiceId.startsWith('system:')) {
      const voiceUri = voiceId.startsWith('system:') ? voiceId.slice('system:'.length) : undefined;
      this.player.enqueueSystem(sentence, voiceUri, speed);
      return;
    }

    const readiness = this.isEngineReady(engine, voiceId);
    if (!readiness.ready) {
      if (opts?.isPreview) {
        this.set({
          error: readiness.reason ?? `Moteur ${engine} indisponible.`,
          previewingVoiceId: null,
        });
        return;
      }
      const status = this.state.status;
      if (status?.supertonicInstalled) {
        engine = 'supertonic';
        const fallbackVoice = status.voices.find((v) => v.engine === 'supertonic' && v.installed);
        if (fallbackVoice) voiceId = fallbackVoice.id;
      } else {
        const fallbackPiper = status?.piperInstalled
          ? status.voices.find((v) => v.engine === 'piper' && v.installed)
          : undefined;
        if (fallbackPiper) {
          engine = 'piper';
          voiceId = fallbackPiper.id;
        } else {
          this.player.enqueueSystem(sentence, undefined, speed);
          return;
        }
      }
    }

    const audioPromise = this.client
      .request(
        {
          type: 'voice.synthesize',
          text: sentence,
          voiceId,
          engine,
          speed,
          language: settings.voiceLanguage,
        },
        { timeoutMs: 30_000 },
      )
      .then((r) =>
        r.command === 'voice.synthesize'
          ? { audioBase64: r.data.audioBase64, mimeType: r.data.mimeType }
          : null,
      )
      .catch((e) => {
        if (opts?.isPreview) {
          this.set({
            error: e instanceof Error ? e.message : String(e),
            previewingVoiceId: null,
          });
        }
        return null;
      });
    this.player.enqueueAudio(audioPromise);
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
