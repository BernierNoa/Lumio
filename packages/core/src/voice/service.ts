import {
  ProtocolError,
  VOICE_AUDIO_MAX_BYTES,
  type VoiceDownloadProgress,
  type VoiceDownloadTarget,
  type VoiceLanguage,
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
import {
  PIPER_VOICES,
  WHISPER_MODELS,
  WHISPER_SOURCE_URL,
  findPiperVoice,
  findWhisperModel,
  piperBinaryAsset,
  whisperBinaryAsset,
} from './catalog';
import { markdownToSpeech } from './speech-text';

const execFileAsync = promisify(execFile);

export interface SynthesizeInput {
  text: string;
  voiceId?: string;
  speed?: number;
}

export interface SynthesizeResult {
  audioBase64: string;
  mimeType: 'audio/wav';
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
  removeModel(target: 'piper-voice' | 'whisper-model', itemId: string): VoiceStatus;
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

/** Nettoie les marqueurs de silence produits par whisper.cpp. */
export function cleanWhisperOutput(raw: string): string {
  return raw
    .replace(/\[(?:BLANK_AUDIO|MUSIC|APPLAUSE|SILENCE|INAUDIBLE)\]/gi, '')
    .replace(/\((?:silence|musique|bruit|inaudible|applaudissements)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Service Voix 100 % local et gratuit : Piper TTS (multi-voix neurales ONNX) + whisper.cpp (STT).
 * Aucune dépendance Electron, aucune clé API, aucun appel externe pendant la synthèse ou la transcription.
 */
export class LocalVoiceService implements VoiceServiceLike {
  private readonly listeners = new Set<ProgressListener>();
  private readonly rootDir: string | null;
  private readonly piperBinDir: string | null;
  private readonly piperVoicesDir: string | null;
  private readonly whisperBinDir: string | null;
  private readonly whisperModelsDir: string | null;
  private readonly tmpDir: string | null;
  private statusCache: { at: number; value: VoiceStatus } | null = null;
  private static readonly STATUS_TTL_MS = 30_000;

  constructor(
    dataDir: string,
    private readonly logger?: Logger,
  ) {
    if (dataDir === ':memory:') {
      this.rootDir = null;
      this.piperBinDir = null;
      this.piperVoicesDir = null;
      this.whisperBinDir = null;
      this.whisperModelsDir = null;
      this.tmpDir = null;
    } else {
      this.rootDir = join(dataDir, 'voice');
      this.piperBinDir = join(this.rootDir, 'piper', 'bin');
      this.piperVoicesDir = join(this.rootDir, 'piper', 'voices');
      this.whisperBinDir = join(this.rootDir, 'whisper', 'bin');
      this.whisperModelsDir = join(this.rootDir, 'whisper', 'models');
      this.tmpDir = join(this.rootDir, 'tmp');
    }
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
    const value: VoiceStatus = {
      piperInstalled: Boolean(piperPath),
      ...(piperPath ? { piperPath } : {}),
      whisperInstalled: Boolean(whisperPath),
      ...(whisperPath ? { whisperPath } : {}),
      voices: PIPER_VOICES.map((v) => {
        const paths = this.voicePaths(v.id);
        const installed = Boolean(paths && existsSync(paths.onnx) && existsSync(paths.config));
        return {
          id: v.id,
          name: v.name,
          engine: v.engine,
          locale: v.locale,
          gender: v.gender,
          description: v.description,
          sizeMb: v.sizeMb,
          installed,
          sampleText: v.sampleText,
        };
      }),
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

    const piperBin = this.resolvePiperBin();
    if (!piperBin) {
      throw new ProtocolError(
        'voice_unavailable',
        'Moteur Piper non installé. Télécharge-le depuis Réglages → Voix.',
      );
    }

    const voiceId = input.voiceId ?? PIPER_VOICES[0]!.id;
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

    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          piperBin,
          ['--model', paths.onnx, '--output_file', outFile, '--length_scale', lengthScale],
          { shell: false, stdio: ['pipe', 'ignore', 'pipe'] },
        );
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

    const modelId = input.model ?? 'base';
    const modelPath = this.whisperModelPath(modelId);
    if (!modelPath || !existsSync(modelPath)) {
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

    const args = ['-m', modelPath, '-f', inFile, '-nt', '--no-prints'];
    if (input.language && input.language !== 'auto') {
      args.push('-l', input.language);
    }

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

  removeModel(target: 'piper-voice' | 'whisper-model', itemId: string): VoiceStatus {
    if (target === 'piper-voice') {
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
  private readonly installedVoices = new Set<string>(['fr_FR-siwis-medium', 'fr_FR-tom-medium']);
  private readonly installedModels = new Set<string>(['base']);
  public readonly synthesizeCalls: SynthesizeInput[] = [];
  public readonly transcribeCalls: TranscribeInput[] = [];
  public nextTranscript = 'Bonjour Lumio, peux-tu m’aider ?';

  subscribeProgress(listener: ProgressListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  status(): VoiceStatus {
    return {
      piperInstalled: true,
      piperPath: '/fake/piper',
      whisperInstalled: true,
      whisperPath: '/fake/whisper-cli',
      voices: PIPER_VOICES.map((v) => ({
        id: v.id,
        name: v.name,
        engine: v.engine,
        locale: v.locale,
        gender: v.gender,
        description: v.description,
        sizeMb: v.sizeMb,
        installed: this.installedVoices.has(v.id),
        sampleText: v.sampleText,
      })),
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
    return {
      audioBase64: createSilentWav(ms).toString('base64'),
      mimeType: 'audio/wav',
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
    if (target === 'piper-voice') {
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

  removeModel(target: 'piper-voice' | 'whisper-model', itemId: string): VoiceStatus {
    if (target === 'piper-voice') this.installedVoices.delete(itemId);
    else this.installedModels.delete(itemId);
    return this.status();
  }
}
