import {
  ProtocolError,
  VOICE_AUDIO_MAX_BYTES,
  type AppSettings,
  type VoiceApiKeyProvider,
  type VoiceAudioMime,
  type VoiceDownloadProgress,
  type VoiceDownloadTarget,
  type VoiceEngine,
  type VoiceLanguage,
  type VoiceRemoveTarget,
  type VoiceStatus,
  type WhisperModelId,
} from '@lumio/protocol';
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import type { Logger } from '../logger';
import { decodeBase64Strict } from '../media';
import type { SecretStore } from '../secrets';
import {
  ELEVENLABS_VOICES,
  OPENAI_VOICES,
  PIPER_VOICES,
  SUPERTONIC_VOICES,
  WHISPER_MODELS,
  WHISPER_SOURCE_URL,
  findElevenLabsVoice,
  findOpenAiVoice,
  findPiperVoice,
  findSupertonicVoice,
  findWhisperModel,
  piperBinaryAsset,
  whisperBinaryAsset,
} from './catalog';
import { synthesizeElevenLabs, synthesizeOpenAi, synthesizeOpenAiCompat } from './cloud';
import { markdownToSpeech } from './speech-text';
import { SupertonicEngine } from './supertonic';

const execFileAsync = promisify(execFile);

export interface SynthesizeInput {
  text: string;
  voiceId?: string;
  speed?: number;
  engine?: VoiceEngine;
  language?: VoiceLanguage;
  settings?: Partial<AppSettings>;
}

export interface SynthesizeResult {
  audioBase64: string;
  mimeType: VoiceAudioMime;
  durationMs: number;
}

export interface TranscribeInput {
  audioBase64: string;
  language?: VoiceLanguage;
  model?: WhisperModelId;
}

export interface TranscribeResult {
  text: string;
  durationMs: number;
}

export type ProgressListener = (progress: VoiceDownloadProgress) => void;

export interface VoiceServiceLike {
  status(): VoiceStatus;
  synthesize(input: SynthesizeInput): Promise<SynthesizeResult>;
  transcribe(input: TranscribeInput): Promise<TranscribeResult>;
  download(target: VoiceDownloadTarget, itemId: string): Promise<VoiceStatus>;
  removeModel(target: VoiceRemoveTarget, itemId: string): VoiceStatus;
  setApiKey(provider: VoiceApiKeyProvider, apiKey: string): Promise<VoiceStatus>;
  refreshApiKeys?(): Promise<void>;
  subscribeProgress(listener: ProgressListener): () => void;
}

/** Vérifie l'en-tête RIFF/WAVE d'un tampon WAV. */
export function isWavBuffer(buf: Buffer): boolean {
  return (
    buf.length >= 44 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  );
}

/** Génère un WAV PCM 16 kHz mono 16 bits valide (utile pour les tests et le mode fake). */
export function createSilentWav(durationMs = 150): Buffer {
  const sampleRate = 16_000;
  const numSamples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

/** Recherche récursivement un binaire par nom dans un dossier extrait. */
function findFileRecursive(dir: string, names: readonly string[], maxDepth = 4): string | null {
  if (maxDepth < 0 || !existsSync(dir)) return null;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isFile() && names.includes(entry.name)) return full;
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, names, maxDepth - 1);
      if (found) return found;
    }
  }
  return null;
}

/** Vérifie si un exécutable est présent dans le PATH système. */
function findInPath(names: readonly string[]): string | null {
  const pathEnv = process.env['PATH'] ?? '';
  const sep = process.platform === 'win32' ? ';' : ':';
  for (const dir of pathEnv.split(sep)) {
    if (!dir) continue;
    for (const name of names) {
      const full = join(dir, name);
      try {
        if (existsSync(full) && statSync(full).isFile()) return full;
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

/** Vocabulaire d'amorce : sans lui, Whisper écorche les noms et le jargon de l'application. */
const WHISPER_PROMPTS: Partial<Record<string, string>> = {
  fr: 'Lumy, Lumio, Kanban, carte, release en brouillon, CI, branche, commit, pull request, quota, session, bug, réglages.',
  en: 'Lumy, Lumio, Kanban, card, draft release, CI, branch, commit, pull request, quota, session, bug, settings.',
};

/** Arguments de whisper-cli pour un WAV PCM 16 kHz mono 16 bits. */
export function whisperArgs(
  modelPath: string,
  inFile: string,
  wavBytes: number,
  language = 'auto',
): string[] {
  // Sans `-l`, whisper-cli suppose que la parole est en anglais.
  const args = ['-m', modelPath, '-f', inFile, '-nt', '--no-prints', '-l', language];
  const prompt = WHISPER_PROMPTS[language];
  if (prompt) args.push('--prompt', prompt);
  // Whisper encode 30 s (1500 trames) même pour une phrase : la fenêtre suit la durée réelle.
  const seconds = Math.max(0, wavBytes - 44) / 32_000;
  const audioCtx = Math.max(768, Math.ceil(seconds * 50) + 128);
  if (audioCtx < 1500) args.push('-ac', String(audioCtx));
  return args;
}

/** Nettoie les marqueurs de silence produits par whisper.cpp. */
export function cleanWhisperOutput(raw: string): string {
  return raw
    .replace(/\[(?:BLANK_AUDIO|MUSIC|APPLAUSE|SILENCE|INAUDIBLE)\]/gi, '')
    .replace(/\((?:silence|musique|bruit|inaudible|applaudissements)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s.…,!?-]+$/, '');
}

const SECRET_KEYS: Record<VoiceApiKeyProvider, string> = {
  openai: 'voice:openai:apiKey',
  elevenlabs: 'voice:elevenlabs:apiKey',
  'openai-compat': 'voice:openai-compat:apiKey',
};

function inferEngineFromVoiceId(voiceId?: string): VoiceEngine | undefined {
  if (!voiceId) return undefined;
  if (voiceId.startsWith('supertonic:')) return 'supertonic';
  if (voiceId.startsWith('openai:')) return 'openai';
  if (voiceId.startsWith('elevenlabs:')) return 'elevenlabs';
  if (voiceId.startsWith('compat:')) return 'openai-compat';
  return undefined;
}

/**
 * Service Voix multi-moteurs : Supertonic 3 ONNX, Piper TTS, OpenAI, ElevenLabs, OpenAI-compat + whisper.cpp (STT).
 * Aucune dépendance Electron.
 */
export class LocalVoiceService implements VoiceServiceLike {
  private readonly listeners = new Set<ProgressListener>();
  private readonly rootDir: string | null;
  private readonly piperBinDir: string | null;
  private readonly piperVoicesDir: string | null;
  private readonly whisperBinDir: string | null;
  private readonly whisperModelsDir: string | null;
  private readonly tmpDir: string | null;
  private readonly supertonic: SupertonicEngine | null;
  private statusCache: { at: number; value: VoiceStatus } | null = null;
  private apiKeyCache: { openai: string; elevenlabs: string; openaiCompat: string } = {
    openai: '',
    elevenlabs: '',
    openaiCompat: '',
  };
  private static readonly STATUS_TTL_MS = 30_000;

  constructor(
    dataDir: string,
    private readonly logger?: Logger,
    private readonly secrets?: SecretStore,
  ) {
    if (dataDir === ':memory:') {
      this.rootDir = null;
      this.piperBinDir = null;
      this.piperVoicesDir = null;
      this.whisperBinDir = null;
      this.whisperModelsDir = null;
      this.tmpDir = null;
      this.supertonic = null;
    } else {
      this.rootDir = join(dataDir, 'voice');
      this.piperBinDir = join(this.rootDir, 'piper', 'bin');
      this.piperVoicesDir = join(this.rootDir, 'piper', 'voices');
      this.whisperBinDir = join(this.rootDir, 'whisper', 'bin');
      this.whisperModelsDir = join(this.rootDir, 'whisper', 'models');
      this.tmpDir = join(this.rootDir, 'tmp');
      this.supertonic = new SupertonicEngine(this.rootDir, logger);
    }
  }

  async refreshApiKeys(): Promise<void> {
    if (!this.secrets) return;
    const [openai, elevenlabs, openaiCompat] = await Promise.all([
      this.secrets.get(SECRET_KEYS.openai),
      this.secrets.get(SECRET_KEYS.elevenlabs),
      this.secrets.get(SECRET_KEYS['openai-compat']),
    ]);
    this.apiKeyCache = {
      openai: openai ?? '',
      elevenlabs: elevenlabs ?? '',
      openaiCompat: openaiCompat ?? '',
    };
    this.statusCache = null;
  }

  async setApiKey(provider: VoiceApiKeyProvider, apiKey: string): Promise<VoiceStatus> {
    const trimmed = apiKey.trim();
    if (this.secrets) {
      if (trimmed) {
        await this.secrets.set(SECRET_KEYS[provider], trimmed);
      } else {
        await this.secrets.delete(SECRET_KEYS[provider]);
      }
    }
    if (provider === 'openai') this.apiKeyCache.openai = trimmed;
    else if (provider === 'elevenlabs') this.apiKeyCache.elevenlabs = trimmed;
    else if (provider === 'openai-compat') this.apiKeyCache.openaiCompat = trimmed;
    this.statusCache = null;
    return this.status();
  }

  subscribeProgress(listener: ProgressListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitProgress(progress: VoiceDownloadProgress): void {
    for (const l of this.listeners) l(progress);
  }

  private resolvePiperBin(): string | null {
    const names = process.platform === 'win32' ? ['piper.exe'] : ['piper'];
    if (this.piperBinDir) {
      const local = findFileRecursive(this.piperBinDir, names);
      if (local) return local;
    }
    return findInPath(names);
  }

  private resolveWhisperBin(): string | null {
    const names =
      process.platform === 'win32'
        ? ['whisper-cli.exe', 'main.exe']
        : ['whisper-cli', 'whisper-cpp', 'whisper'];
    if (this.whisperBinDir) {
      const local = findFileRecursive(this.whisperBinDir, names);
      if (local) return local;
    }
    return findInPath(names);
  }

  private voicePaths(id: string): { onnx: string; config: string } | null {
    if (!this.piperVoicesDir) return null;
    const spec = findPiperVoice(id);
    if (!spec) return null;
    return {
      onnx: join(this.piperVoicesDir, `${spec.fileBase}.onnx`),
      config: join(this.piperVoicesDir, `${spec.fileBase}.onnx.json`),
    };
  }

  private whisperModelPath(id: WhisperModelId): string | null {
    if (!this.whisperModelsDir) return null;
    const spec = findWhisperModel(id);
    if (!spec) return null;
    return join(this.whisperModelsDir, spec.fileName);
  }

  status(): VoiceStatus {
    if (this.statusCache && Date.now() - this.statusCache.at < LocalVoiceService.STATUS_TTL_MS) {
      return this.statusCache.value;
    }
    const piperPath = this.resolvePiperBin();
    const whisperPath = this.resolveWhisperBin();
    const supertonicRuntimeInstalled = this.supertonic?.isRuntimeInstalled() ?? false;
    const supertonicModelInstalled = this.supertonic?.isModelInstalled() ?? false;
    const supertonicInstalled = supertonicRuntimeInstalled && supertonicModelInstalled;
    const apiKeys = {
      openai: Boolean(this.apiKeyCache.openai),
      elevenlabs: Boolean(this.apiKeyCache.elevenlabs),
      openaiCompat: Boolean(this.apiKeyCache.openaiCompat),
    };

    const value: VoiceStatus = {
      piperInstalled: Boolean(piperPath),
      ...(piperPath ? { piperPath } : {}),
      whisperInstalled: Boolean(whisperPath),
      ...(whisperPath ? { whisperPath } : {}),
      supertonicInstalled,
      supertonicRuntimeInstalled,
      supertonicModelInstalled,
      apiKeys,
      voices: [
        ...SUPERTONIC_VOICES.map((v) => ({
          id: v.id,
          name: v.name,
          engine: v.engine,
          locale: v.locale,
          gender: v.gender,
          quality: v.quality,
          multilingual: v.multilingual,
          badge: v.badge,
          description: v.description,
          sizeMb: v.sizeMb,
          installed: supertonicInstalled,
          sampleText: v.sampleText,
        })),
        ...OPENAI_VOICES.map((v) => ({
          id: v.id,
          name: v.name,
          engine: v.engine,
          locale: v.locale,
          gender: v.gender,
          quality: v.quality,
          multilingual: v.multilingual,
          requiresApiKey: v.requiresApiKey,
          badge: v.badge,
          description: v.description,
          sizeMb: v.sizeMb,
          installed: apiKeys.openai,
          sampleText: v.sampleText,
        })),
        ...ELEVENLABS_VOICES.map((v) => ({
          id: v.id,
          name: v.name,
          engine: v.engine,
          locale: v.locale,
          gender: v.gender,
          quality: v.quality,
          multilingual: v.multilingual,
          requiresApiKey: v.requiresApiKey,
          badge: v.badge,
          description: v.description,
          sizeMb: v.sizeMb,
          installed: apiKeys.elevenlabs,
          sampleText: v.sampleText,
        })),
        ...PIPER_VOICES.map((v) => {
          const paths = this.voicePaths(v.id);
          const installed = Boolean(paths && existsSync(paths.onnx) && existsSync(paths.config));
          return {
            id: v.id,
            name: v.name,
            engine: v.engine,
            locale: v.locale,
            gender: v.gender,
            ...(v.quality ? { quality: v.quality } : {}),
            description: v.description,
            sizeMb: v.sizeMb,
            installed,
            sampleText: v.sampleText,
          };
        }),
      ],
      sttModels: WHISPER_MODELS.map((m) => {
        const p = this.whisperModelPath(m.id);
        return {
          id: m.id,
          name: m.name,
          sizeMb: m.sizeMb,
          description: m.description,
          installed: Boolean(p && existsSync(p)),
        };
      }),
    };
    this.statusCache = { at: Date.now(), value };
    return value;
  }

  async synthesize(input: SynthesizeInput): Promise<SynthesizeResult> {
    const t0 = Date.now();
    const cleaned = markdownToSpeech(input.text);
    if (!cleaned) {
      return {
        audioBase64: createSilentWav(60).toString('base64'),
        mimeType: 'audio/wav',
        durationMs: Date.now() - t0,
      };
    }

    const effectiveEngine: VoiceEngine =
      input.engine ?? inferEngineFromVoiceId(input.voiceId) ?? 'piper';

    if (effectiveEngine === 'supertonic') {
      if (!this.supertonic) {
        throw new ProtocolError('voice_unavailable', 'Stockage disque indisponible pour Supertonic.');
      }
      const spec = findSupertonicVoice(input.voiceId ?? 'supertonic:F1') ?? SUPERTONIC_VOICES[0]!;
      return this.supertonic.synthesize({
        text: cleaned,
        styleId: spec.styleId,
        speed: input.speed ?? 1.0,
        language: input.language,
        totalStep: input.settings?.voiceSupertonicSteps ?? 5,
      });
    }

    if (effectiveEngine === 'openai') {
      await this.refreshApiKeys();
      const spec = findOpenAiVoice(input.voiceId ?? 'openai:marin');
      const remoteVoice =
        spec?.remoteId ??
        (input.voiceId?.startsWith('openai:') ? input.voiceId.slice('openai:'.length) : 'marin');
      return synthesizeOpenAi({
        text: cleaned,
        voice: remoteVoice,
        model: input.settings?.voiceOpenAiModel ?? 'gpt-4o-mini-tts',
        speed: input.speed ?? 1.0,
        instructions: input.settings?.voiceOpenAiInstructions,
        apiKey: this.apiKeyCache.openai,
      });
    }

    if (effectiveEngine === 'elevenlabs') {
      await this.refreshApiKeys();
      const spec = findElevenLabsVoice(input.voiceId ?? 'elevenlabs:EXAVITQu4vr4xnSDxMaL');
      const remoteVoiceId =
        spec?.remoteId ??
        (input.voiceId?.startsWith('elevenlabs:')
          ? input.voiceId.slice('elevenlabs:'.length)
          : input.settings?.voiceElevenLabsCustomId?.trim() || 'EXAVITQu4vr4xnSDxMaL');
      return synthesizeElevenLabs({
        text: cleaned,
        voiceId: remoteVoiceId,
        model: input.settings?.voiceElevenLabsModel ?? 'eleven_flash_v2_5',
        speed: input.speed ?? 1.0,
        apiKey: this.apiKeyCache.elevenlabs,
      });
    }

    if (effectiveEngine === 'openai-compat') {
      await this.refreshApiKeys();
      const baseUrl = input.settings?.voiceCompatUrl ?? 'http://127.0.0.1:8880/v1';
      if (!baseUrl.trim()) {
        throw new ProtocolError(
          'voice_unavailable',
          'URL du serveur TTS compatible OpenAI non configurée.',
        );
      }
      const voiceName =
        (input.voiceId?.startsWith('compat:') ? input.voiceId.slice('compat:'.length) : '') ||
        input.settings?.voiceCompatVoice ||
        'ff_siwis';
      return synthesizeOpenAiCompat({
        text: cleaned,
        baseUrl,
        voice: voiceName,
        model: input.settings?.voiceCompatModel ?? 'kokoro',
        speed: input.speed ?? 1.0,
        apiKey: this.apiKeyCache.openaiCompat,
      });
    }

    return this.synthesizePiper(cleaned, input, t0);
  }

  private async synthesizePiper(
    cleaned: string,
    input: SynthesizeInput,
    t0: number,
  ): Promise<SynthesizeResult> {
    const piperBin = this.resolvePiperBin();
    if (!piperBin) {
      throw new ProtocolError(
        'voice_unavailable',
        'Moteur Piper non installé. Télécharge-le depuis Réglages → Voix.',
      );
    }

    const voiceId = input.voiceId ?? PIPER_VOICES[0]!.id;
    const spec = findPiperVoice(voiceId);
    const paths = this.voicePaths(voiceId);
    if (!paths || !existsSync(paths.onnx) || !existsSync(paths.config)) {
      throw new ProtocolError(
        'voice_unavailable',
        `La voix « ${voiceId} » n'est pas installée. Télécharge-la depuis Réglages → Voix.`,
      );
    }

    if (!this.tmpDir) {
      throw new ProtocolError('voice_unavailable', 'Dossier temporaire voix indisponible.');
    }
    mkdirSync(this.tmpDir, { recursive: true });
    const outFile = join(this.tmpDir, `tts-${randomBytes(8).toString('hex')}.wav`);
    const speed = Math.min(1.6, Math.max(0.6, input.speed ?? 1));
    const lengthScale = (1 / speed).toFixed(3);
    const args = [
      '--model',
      paths.onnx,
      '--output_file',
      outFile,
      '--length_scale',
      lengthScale,
      '--noise_scale',
      '0.667',
      '--noise_w',
      '0.8',
      '--sentence_silence',
      '0.25',
    ];
    if (spec?.speakerId !== undefined) {
      args.push('--speaker', String(spec.speakerId));
    }

    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(piperBin, args, { shell: false, stdio: ['pipe', 'ignore', 'pipe'] });
        let stderr = '';
        const timer = setTimeout(() => {
          child.kill();
          reject(new ProtocolError('voice_error', 'Délai dépassé lors de la synthèse vocale.'));
        }, 30_000);

        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          reject(new ProtocolError('voice_error', `Impossible de lancer Piper : ${err.message}`));
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else
            reject(
              new ProtocolError(
                'voice_error',
                `Piper a échoué (code ${code ?? -1}) : ${stderr.slice(0, 300)}`,
              ),
            );
        });
        child.stdin.end(`${cleaned}\n`, 'utf8');
      });

      const wav = readFileSync(outFile);
      return {
        audioBase64: wav.toString('base64'),
        mimeType: 'audio/wav',
        durationMs: Date.now() - t0,
      };
    } finally {
      try {
        if (existsSync(outFile)) unlinkSync(outFile);
      } catch {
        /* ignore */
      }
    }
  }

  async transcribe(input: TranscribeInput): Promise<TranscribeResult> {
    const t0 = Date.now();
    const wav = decodeBase64Strict(input.audioBase64);
    if (wav.length > VOICE_AUDIO_MAX_BYTES) {
      throw new ProtocolError('voice_error', 'Enregistrement audio trop volumineux (max 10 Mo).');
    }
    if (!isWavBuffer(wav)) {
      throw new ProtocolError('voice_error', 'Format audio invalide : WAV PCM 16 kHz attendu.');
    }

    const whisperBin = this.resolveWhisperBin();
    if (!whisperBin) {
      throw new ProtocolError(
        'voice_unavailable',
        'Moteur Whisper local non installé. Télécharge-le depuis Réglages → Voix.',
      );
    }

    const modelId = input.model ?? 'small';
    // Modèle choisi absent (ex. nouveau défaut pas encore téléchargé) : un autre modèle installé sert.
    const modelPath = [modelId, 'small' as const, 'base' as const, 'tiny' as const]
      .map((id) => this.whisperModelPath(id))
      .find((p): p is string => !!p && existsSync(p));
    if (!modelPath) {
      throw new ProtocolError(
        'voice_unavailable',
        `Modèle Whisper « ${modelId} » non installé. Télécharge-le depuis Réglages → Voix.`,
      );
    }

    if (!this.tmpDir) {
      throw new ProtocolError('voice_unavailable', 'Dossier temporaire voix indisponible.');
    }
    mkdirSync(this.tmpDir, { recursive: true });
    const inFile = join(this.tmpDir, `stt-${randomBytes(8).toString('hex')}.wav`);
    writeFileSync(inFile, wav);

    const args = whisperArgs(modelPath, inFile, wav.length, input.language);

    try {
      const { stdout } = await execFileAsync(whisperBin, args, {
        timeout: 60_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      return {
        text: cleanWhisperOutput(stdout),
        durationMs: Date.now() - t0,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new ProtocolError('voice_error', `Erreur de transcription Whisper : ${msg}`);
    } finally {
      try {
        if (existsSync(inFile)) unlinkSync(inFile);
      } catch {
        /* ignore */
      }
    }
  }

  async download(target: VoiceDownloadTarget, itemId: string): Promise<VoiceStatus> {
    if (!this.rootDir) {
      throw new ProtocolError('voice_unavailable', 'Stockage disque indisponible pour la voix.');
    }
    try {
      if (target === 'piper-voice') {
        const spec = findPiperVoice(itemId);
        if (!spec || !this.piperVoicesDir) {
          throw new ProtocolError('invalid_message', `Voix inconnue : ${itemId}`);
        }
        mkdirSync(this.piperVoicesDir, { recursive: true });
        await this.downloadFile(spec.onnxUrl, join(this.piperVoicesDir, `${spec.fileBase}.onnx`), {
          target,
          id: itemId,
          startPct: 0,
          endPct: 92,
        });
        await this.downloadFile(
          spec.configUrl,
          join(this.piperVoicesDir, `${spec.fileBase}.onnx.json`),
          { target, id: itemId, startPct: 92, endPct: 100 },
        );
      } else if (target === 'whisper-model') {
        const spec = findWhisperModel(itemId);
        if (!spec || !this.whisperModelsDir) {
          throw new ProtocolError('invalid_message', `Modèle Whisper inconnu : ${itemId}`);
        }
        mkdirSync(this.whisperModelsDir, { recursive: true });
        await this.downloadFile(spec.url, join(this.whisperModelsDir, spec.fileName), {
          target,
          id: itemId,
          startPct: 0,
          endPct: 100,
        });
      } else if (target === 'piper-bin') {
        const asset = piperBinaryAsset();
        if (!asset || !this.piperBinDir) {
          throw new ProtocolError(
            'voice_unavailable',
            `Téléchargement automatique de Piper non disponible sur ${process.platform}/${process.arch}.`,
          );
        }
        await this.downloadAndExtract(asset.url, asset.archive, this.piperBinDir, target, itemId);
        const bin = this.resolvePiperBin();
        if (bin && process.platform !== 'win32') chmodSync(bin, 0o755);
      } else if (target === 'whisper-bin') {
        const asset = whisperBinaryAsset();
        if (!this.whisperBinDir) {
          throw new ProtocolError(
            'voice_unavailable',
            'Stockage disque indisponible pour la voix.',
          );
        }
        if (asset) {
          await this.downloadAndExtract(
            asset.url,
            asset.archive,
            this.whisperBinDir,
            target,
            itemId,
          );
        } else {
          await this.buildWhisperFromSource(this.whisperBinDir, target, itemId);
        }
      } else if (target === 'supertonic') {
        if (!this.supertonic) {
          throw new ProtocolError('voice_unavailable', 'Stockage disque indisponible pour Supertonic.');
        }
        await this.supertonic.install(
          async (url, dest, onBytes) => {
            await this.downloadFileRaw(url, dest, onBytes);
          },
          (progress) => this.emitProgress(progress),
        );
      }

      this.statusCache = null;
      this.emitProgress({ target, id: itemId, status: 'done', percent: 100 });
      return this.status();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger?.warn('échec téléchargement voix', { target, itemId, error: message });
      this.emitProgress({ target, id: itemId, status: 'error', percent: 0, message });
      throw e instanceof ProtocolError ? e : new ProtocolError('voice_error', message);
    }
  }

  removeModel(target: VoiceRemoveTarget, itemId: string): VoiceStatus {
    if (target === 'supertonic') {
      this.supertonic?.uninstallSync();
    } else if (target === 'piper-voice') {
      const paths = this.voicePaths(itemId);
      if (!paths) throw new ProtocolError('invalid_message', `Voix inconnue : ${itemId}`);
      for (const f of [paths.onnx, paths.config]) {
        if (existsSync(f)) unlinkSync(f);
      }
    } else {
      const p = this.whisperModelPath(itemId as WhisperModelId);
      if (!p) throw new ProtocolError('invalid_message', `Modèle Whisper inconnu : ${itemId}`);
      if (existsSync(p)) unlinkSync(p);
    }
    this.statusCache = null;
    return this.status();
  }

  private async downloadFileRaw(
    url: string,
    destPath: string,
    onBytes?: (received: number, total?: number) => void,
  ): Promise<void> {
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok || !res.body) {
      throw new ProtocolError('voice_error', `Téléchargement impossible (HTTP ${res.status}).`);
    }
    const total = Number(res.headers.get('content-length') ?? 0);
    const partPath = `${destPath}.part`;
    let received = 0;
    let lastEmit = 0;

    const out = createWriteStream(partPath);
    const nodeStream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);

    try {
      await new Promise<void>((resolve, reject) => {
        nodeStream.on('data', (chunk: Buffer) => {
          received += chunk.length;
          const now = Date.now();
          if (onBytes && now - lastEmit > 150) {
            lastEmit = now;
            onBytes(received, total > 0 ? total : undefined);
          }
        });
        nodeStream.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        nodeStream.pipe(out);
      });
      renameSync(partPath, destPath);
    } catch (e) {
      try {
        if (existsSync(partPath)) unlinkSync(partPath);
      } catch {
        /* ignore */
      }
      throw e;
    }
  }

  private async downloadFile(
    url: string,
    destPath: string,
    opts: { target: VoiceDownloadTarget; id: string; startPct: number; endPct: number },
  ): Promise<void> {
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok || !res.body) {
      throw new ProtocolError('voice_error', `Téléchargement impossible (HTTP ${res.status}).`);
    }
    const total = Number(res.headers.get('content-length') ?? 0);
    const partPath = `${destPath}.part`;
    let received = 0;
    let lastEmit = 0;

    this.emitProgress({
      target: opts.target,
      id: opts.id,
      status: 'downloading',
      percent: opts.startPct,
    });

    const out = createWriteStream(partPath);
    const nodeStream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);

    try {
      await new Promise<void>((resolve, reject) => {
        nodeStream.on('data', (chunk: Buffer) => {
          received += chunk.length;
          const now = Date.now();
          if (total > 0 && now - lastEmit > 150) {
            lastEmit = now;
            const ratio = Math.min(1, received / total);
            const percent = Math.round(opts.startPct + ratio * (opts.endPct - opts.startPct));
            this.emitProgress({ target: opts.target, id: opts.id, status: 'downloading', percent });
          }
        });
        nodeStream.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        nodeStream.pipe(out);
      });
      renameSync(partPath, destPath);
    } catch (e) {
      try {
        if (existsSync(partPath)) unlinkSync(partPath);
      } catch {
        /* ignore */
      }
      throw e;
    }
  }

  /**
   * Linux/macOS : télécharge les sources de whisper.cpp et compile `whisper-cli` (lié statiquement, donc autonome)
   * dans le dossier des binaires de Lumio. Demande cmake et un compilateur C++ ; sinon, message actionnable.
   */
  private async buildWhisperFromSource(
    binDir: string,
    target: VoiceDownloadTarget,
    id: string,
  ): Promise<void> {
    const missing = ['cmake', process.platform === 'darwin' ? 'clang++' : 'g++'].filter(
      (n) => !findInPath([n]),
    );
    if (missing.length > 0) {
      const hint =
        process.platform === 'darwin'
          ? 'brew install cmake (et xcode-select --install)'
          : 'apt install cmake g++ make (ou l’équivalent de ta distribution)';
      throw new ProtocolError(
        'voice_unavailable',
        `Compilation de whisper.cpp impossible : ${missing.join(', ')} introuvable. Installe-les (${hint}), ou place whisper-cli dans le PATH, puis réessaie.`,
      );
    }
    mkdirSync(binDir, { recursive: true });
    const work = join(binDir, `.build-${randomBytes(4).toString('hex')}`);
    try {
      mkdirSync(work, { recursive: true });
      await this.downloadAndExtract(WHISPER_SOURCE_URL, 'tar.gz', work, target, id);
      const src = readdirSync(work).find((n) => n.startsWith('whisper.cpp-'));
      if (!src) throw new Error('archive des sources whisper.cpp inattendue');
      const srcDir = join(work, src);
      const opts = { cwd: srcDir, timeout: 30 * 60_000, maxBuffer: 16 * 1024 * 1024 };
      this.emitProgress({ target, id, status: 'extracting', percent: 92 });
      await execFileAsync(
        'cmake',
        [
          '-B',
          'build',
          '-DCMAKE_BUILD_TYPE=Release',
          '-DBUILD_SHARED_LIBS=OFF',
          '-DWHISPER_BUILD_TESTS=OFF',
        ],
        opts,
      );
      this.emitProgress({ target, id, status: 'extracting', percent: 95 });
      await execFileAsync(
        'cmake',
        [
          '--build',
          'build',
          '--config',
          'Release',
          '--target',
          'whisper-cli',
          '-j',
          String(Math.max(1, availableParallelism())),
        ],
        opts,
      );
      const built = findFileRecursive(join(srcDir, 'build'), ['whisper-cli']);
      if (!built) throw new Error('whisper-cli introuvable après la compilation');
      const dest = join(binDir, 'whisper-cli');
      copyFileSync(built, dest);
      chmodSync(dest, 0o755);
    } catch (e) {
      if (e instanceof ProtocolError) throw e;
      const detail =
        e instanceof Error
          ? ((e as { stderr?: string }).stderr || e.message).toString()
          : String(e);
      throw new ProtocolError(
        'voice_error',
        `Compilation de whisper.cpp échouée : ${detail.trim().split('\n').slice(-3).join(' ').slice(0, 300)}`,
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  private async downloadAndExtract(
    url: string,
    archive: 'zip' | 'tar.gz',
    destDir: string,
    target: VoiceDownloadTarget,
    id: string,
  ): Promise<void> {
    mkdirSync(destDir, { recursive: true });
    const archivePath = join(destDir, `archive.${archive}`);
    try {
      await this.downloadFile(url, archivePath, { target, id, startPct: 0, endPct: 85 });
      this.emitProgress({ target, id, status: 'extracting', percent: 90 });
      if (archive === 'zip') {
        if (process.platform === 'win32') {
          await execFileAsync(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
            ],
            { timeout: 120_000 },
          );
        } else {
          await execFileAsync('unzip', ['-o', archivePath, '-d', destDir], { timeout: 120_000 });
        }
      } else {
        await execFileAsync('tar', ['-xzf', archivePath, '-C', destDir], { timeout: 120_000 });
      }
    } finally {
      try {
        if (existsSync(archivePath)) rmSync(archivePath, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

/** Implémentation factice déterministe pour Vitest et `LUMIO_ENGINE=fake`. */
export class FakeVoiceService implements VoiceServiceLike {
  private readonly listeners = new Set<ProgressListener>();
  private readonly installedVoices = new Set<string>([
    'supertonic:F1',
    'supertonic:M1',
    'fr_FR-siwis-medium',
    'fr_FR-tom-medium',
  ]);
  private readonly installedModels = new Set<string>(['base']);
  private supertonicInstalled = true;
  private readonly apiKeys = { openai: false, elevenlabs: false, openaiCompat: false };
  public readonly synthesizeCalls: SynthesizeInput[] = [];
  public readonly transcribeCalls: TranscribeInput[] = [];
  public nextTranscript = 'Bonjour Lumio, peux-tu m’aider ?';

  subscribeProgress(listener: ProgressListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async refreshApiKeys(): Promise<void> {
    /* no-op */
  }

  async setApiKey(provider: VoiceApiKeyProvider, apiKey: string): Promise<VoiceStatus> {
    const has = Boolean(apiKey.trim());
    if (provider === 'openai') this.apiKeys.openai = has;
    else if (provider === 'elevenlabs') this.apiKeys.elevenlabs = has;
    else if (provider === 'openai-compat') this.apiKeys.openaiCompat = has;
    return this.status();
  }

  status(): VoiceStatus {
    return {
      piperInstalled: true,
      piperPath: '/fake/piper',
      whisperInstalled: true,
      whisperPath: '/fake/whisper-cli',
      supertonicInstalled: this.supertonicInstalled,
      supertonicRuntimeInstalled: this.supertonicInstalled,
      supertonicModelInstalled: this.supertonicInstalled,
      apiKeys: { ...this.apiKeys },
      voices: [
        ...SUPERTONIC_VOICES.map((v) => ({
          id: v.id,
          name: v.name,
          engine: v.engine,
          locale: v.locale,
          gender: v.gender,
          quality: v.quality,
          multilingual: v.multilingual,
          badge: v.badge,
          description: v.description,
          sizeMb: v.sizeMb,
          installed: this.supertonicInstalled && this.installedVoices.has(v.id),
          sampleText: v.sampleText,
        })),
        ...OPENAI_VOICES.map((v) => ({
          id: v.id,
          name: v.name,
          engine: v.engine,
          locale: v.locale,
          gender: v.gender,
          quality: v.quality,
          multilingual: v.multilingual,
          requiresApiKey: v.requiresApiKey,
          badge: v.badge,
          description: v.description,
          sizeMb: v.sizeMb,
          installed: this.apiKeys.openai,
          sampleText: v.sampleText,
        })),
        ...ELEVENLABS_VOICES.map((v) => ({
          id: v.id,
          name: v.name,
          engine: v.engine,
          locale: v.locale,
          gender: v.gender,
          quality: v.quality,
          multilingual: v.multilingual,
          requiresApiKey: v.requiresApiKey,
          badge: v.badge,
          description: v.description,
          sizeMb: v.sizeMb,
          installed: this.apiKeys.elevenlabs,
          sampleText: v.sampleText,
        })),
        ...PIPER_VOICES.map((v) => ({
          id: v.id,
          name: v.name,
          engine: v.engine,
          locale: v.locale,
          gender: v.gender,
          ...(v.quality ? { quality: v.quality } : {}),
          description: v.description,
          sizeMb: v.sizeMb,
          installed: this.installedVoices.has(v.id),
          sampleText: v.sampleText,
        })),
      ],
      sttModels: WHISPER_MODELS.map((m) => ({
        id: m.id,
        name: m.name,
        sizeMb: m.sizeMb,
        description: m.description,
        installed: this.installedModels.has(m.id),
      })),
    };
  }

  async synthesize(input: SynthesizeInput): Promise<SynthesizeResult> {
    this.synthesizeCalls.push(input);
    const cleaned = markdownToSpeech(input.text);
    const ms = Math.max(80, Math.min(800, cleaned.length * 10));
    const engine = input.engine ?? inferEngineFromVoiceId(input.voiceId) ?? 'piper';
    const isCloud = engine === 'openai' || engine === 'elevenlabs' || engine === 'openai-compat';
    return {
      audioBase64: createSilentWav(ms).toString('base64'),
      mimeType: isCloud ? 'audio/mpeg' : 'audio/wav',
      durationMs: 12,
    };
  }

  async transcribe(input: TranscribeInput): Promise<TranscribeResult> {
    const wav = decodeBase64Strict(input.audioBase64);
    if (!isWavBuffer(wav)) {
      throw new ProtocolError('voice_error', 'Format audio invalide : WAV PCM 16 kHz attendu.');
    }
    this.transcribeCalls.push(input);
    return { text: this.nextTranscript, durationMs: 15 };
  }

  async download(target: VoiceDownloadTarget, itemId: string): Promise<VoiceStatus> {
    for (const l of this.listeners) {
      l({ target, id: itemId, status: 'downloading', percent: 50 });
    }
    if (target === 'supertonic') {
      this.supertonicInstalled = true;
      for (const v of SUPERTONIC_VOICES) this.installedVoices.add(v.id);
    } else if (target === 'piper-voice') {
      if (!findPiperVoice(itemId)) throw new ProtocolError('invalid_message', 'Voix inconnue');
      this.installedVoices.add(itemId);
    } else if (target === 'whisper-model') {
      if (!findWhisperModel(itemId)) throw new ProtocolError('invalid_message', 'Modèle inconnu');
      this.installedModels.add(itemId);
    }
    for (const l of this.listeners) {
      l({ target, id: itemId, status: 'done', percent: 100 });
    }
    return this.status();
  }

  removeModel(target: VoiceRemoveTarget, itemId: string): VoiceStatus {
    if (target === 'supertonic') {
      this.supertonicInstalled = false;
    } else if (target === 'piper-voice') {
      this.installedVoices.delete(itemId);
    } else {
      this.installedModels.delete(itemId);
    }
    return this.status();
  }
}
