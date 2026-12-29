import { ProtocolError, type VoiceDownloadProgress, type VoiceLanguage } from '@lumio/protocol';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Logger } from '../logger';
import {
  HF_SUPERTONIC,
  ORT_VERSION,
  SUPERTONIC_ONNX_FILES,
  SUPERTONIC_STYLE_IDS,
} from './catalog';

const execFileAsync = promisify(execFile);

export type DownloadFileFn = (
  url: string,
  destPath: string,
  onBytes?: (received: number, total?: number) => void,
) => Promise<void>;

export type EmitProgressFn = (progress: VoiceDownloadProgress) => void;

interface OrtTensor {
  data: Float32Array | BigInt64Array | Int32Array;
  dims: readonly number[];
}

interface OrtSession {
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  release?(): Promise<void>;
}

interface OrtModule {
  InferenceSession: {
    create(path: string, options?: Record<string, unknown>): Promise<OrtSession>;
  };
  Tensor: new (
    type: 'float32' | 'int64' | 'int32',
    data: Float32Array | BigInt64Array | Int32Array,
    dims: readonly number[],
  ) => OrtTensor;
}

interface TtsConfig {
  ae: {
    sample_rate: number;
    base_chunk_size: number;
  };
  ttl: {
    chunk_compress_factor: number;
    latent_dim: number;
  };
}

interface VoiceStyleJson {
  style_ttl: {
    dims: number[];
    data: number[][][];
  };
  style_dp: {
    dims: number[];
    data: number[][][];
  };
}

interface StyleTensors {
  ttlData: Float32Array;
  ttlDims: number[];
  dpData: Float32Array;
  dpDims: number[];
}

const SUPERTONIC_SAMPLE_RATE = 44_100;
const MAX_CHUNK_CHARS = 280;
const SILENCE_BETWEEN_CHUNKS_MS = 220;
const FADE_MS = 8;

const FR_HINT_RE =
  /[àâäéèêëîïôöùûüÿçœæ]|\b(?:je|tu|il|elle|nous|vous|ils|elles|le|la|les|un|une|des|et|est|sont|pour|dans|avec|sur|pas|que|qui|quoi|bonjour|salut|merci|oui|non|très|bien)\b/i;
const EN_HINT_RE =
  /\b(?:the|and|is|are|was|were|have|has|had|you|they|we|this|that|with|for|from|not|but|what|when|where|hello|hi|thanks|yes|no|very|good)\b/i;

/** Détecte la langue parlée ('fr' ou 'en') à partir de la préférence ou d'une heuristique légère. */
export function detectSpeechLanguage(text: string, preferred?: VoiceLanguage): 'fr' | 'en' {
  if (preferred === 'fr' || preferred === 'en') return preferred;
  const frMatches = text.match(new RegExp(FR_HINT_RE.source, 'gi'))?.length ?? 0;
  const enMatches = text.match(new RegExp(EN_HINT_RE.source, 'gi'))?.length ?? 0;
  if (enMatches > frMatches && enMatches >= 2) return 'en';
  return 'fr';
}

function stripEmojis(text: string): string {
  return text.replace(/\p{Extended_Pictographic}|\uFE0E|\uFE0F|\u200D/gu, '');
}

function preprocessSupertonicText(text: string, lang: 'fr' | 'en'): string {
  let s = text.normalize('NFKD');
  s = stripEmojis(s);
  s = s
    .replace(/[—–‑]/g, '-')
    .replace(/[«»“”„]/g, '"')
    .replace(/[‘’‚´`]/g, "'")
    .replace(/[[\]|/#→←_]/g, ' ')
    .replace(/[♥☆♡©\\]/g, '')
    .replace(/@/g, lang === 'fr' ? ' arobase ' : ' at ')
    .replace(/…/g, '...')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (s && !/[.!?;:,'")\]}…]$/.test(s)) {
    s += '.';
  }
  return `<${lang}>${s}</${lang}>`;
}

function splitTextIntoChunks(text: string, maxChars = MAX_CHUNK_CHARS): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const sentences = clean.split(/(?<=[.!?…])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (!sentence) continue;
    if (sentence.length > maxChars) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      // Découpe sur les virgules ou espaces si une phrase dépasse maxChars
      const words = sentence.split(/\s+/);
      let part = '';
      for (const w of words) {
        if (part.length + w.length + 1 > maxChars && part) {
          chunks.push(part.trim());
          part = w;
        } else {
          part = part ? `${part} ${w}` : w;
        }
      }
      if (part) chunks.push(part.trim());
      continue;
    }

    if (current.length + sentence.length + 1 > maxChars && current) {
      chunks.push(current.trim());
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) chunks.push(current.trim());
  return chunks;
}

function gaussianRandom(): number {
  let u1 = 0;
  let u2 = 0;
  while (u1 === 0) u1 = Math.random();
  while (u2 === 0) u2 = Math.random();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/** Encode un tableau Float32 mono 44.1 kHz en buffer WAV PCM 16 bits avec normalisation douce et fondu. */
export function encodeFloat32ToWav(
  samples: Float32Array,
  sampleRate = SUPERTONIC_SAMPLE_RATE,
): Buffer {
  const out = new Float32Array(samples.length);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]!);
    if (abs > peak) peak = abs;
  }
  const gain = peak > 0.01 ? Math.min(3.0, 0.85 / peak) : 1.0;

  const fadeSamples = Math.min(Math.floor((sampleRate * FADE_MS) / 1000), Math.floor(samples.length / 4));
  for (let i = 0; i < samples.length; i++) {
    let v = samples[i]! * gain;
    if (fadeSamples > 0) {
      if (i < fadeSamples) {
        v *= i / fadeSamples;
      } else if (i >= samples.length - fadeSamples) {
        v *= (samples.length - 1 - i) / fadeSamples;
      }
    }
    out[i] = Math.max(-1, Math.min(1, v));
  }

  const dataBytes = out.length * 2;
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

  for (let i = 0; i < out.length; i++) {
    const s = Math.max(-1, Math.min(1, out[i]!));
    buf.writeInt16LE(s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), 44 + i * 2);
  }
  return buf;
}

export class SupertonicEngine {
  readonly supertonicDir: string;
  readonly runtimeDir: string;
  readonly onnxDir: string;
  readonly stylesDir: string;

  private ort: OrtModule | null = null;
  private dpSession: OrtSession | null = null;
  private textEncSession: OrtSession | null = null;
  private vectorEstSession: OrtSession | null = null;
  private vocoderSession: OrtSession | null = null;
  private ttsConfig: TtsConfig | null = null;
  private unicodeIndexer: number[] | null = null;
  private readonly styleCache = new Map<string, StyleTensors>();

  constructor(
    rootDir: string,
    private readonly logger?: Logger,
  ) {
    this.supertonicDir = join(rootDir, 'supertonic');
    this.runtimeDir = join(this.supertonicDir, 'runtime');
    this.onnxDir = join(this.supertonicDir, 'onnx');
    this.stylesDir = join(this.supertonicDir, 'voice_styles');
  }

  isRuntimeInstalled(): boolean {
    const commonPkg = join(this.runtimeDir, 'node_modules', 'onnxruntime-common', 'package.json');
    const nodePkg = join(this.runtimeDir, 'node_modules', 'onnxruntime-node', 'package.json');
    return existsSync(commonPkg) && existsSync(nodePkg);
  }

  isModelInstalled(): boolean {
    for (const file of SUPERTONIC_ONNX_FILES) {
      if (!existsSync(join(this.onnxDir, file))) return false;
    }
    for (const id of SUPERTONIC_STYLE_IDS) {
      if (!existsSync(join(this.stylesDir, `${id}.json`))) return false;
    }
    return true;
  }

  isInstalled(): boolean {
    return this.isRuntimeInstalled() && this.isModelInstalled();
  }

  async install(downloadFileFn: DownloadFileFn, emitProgressFn: EmitProgressFn): Promise<void> {
    mkdirSync(this.supertonicDir, { recursive: true });
    mkdirSync(this.runtimeDir, { recursive: true });
    mkdirSync(this.onnxDir, { recursive: true });
    mkdirSync(this.stylesDir, { recursive: true });

    const itemId = 'supertonic-3';
    const pkgJsonPath = join(this.runtimeDir, 'package.json');
    if (!existsSync(pkgJsonPath)) {
      writeFileSync(
        pkgJsonPath,
        JSON.stringify({ name: 'lumio-supertonic-runtime', private: true }, null, 2),
      );
    }

    // 1. Runtime ONNX (onnxruntime-common + onnxruntime-node)
    if (!this.isRuntimeInstalled()) {
      const commonDir = join(this.runtimeDir, 'node_modules', 'onnxruntime-common');
      const nodeDir = join(this.runtimeDir, 'node_modules', 'onnxruntime-node');
      mkdirSync(commonDir, { recursive: true });
      mkdirSync(nodeDir, { recursive: true });

      const commonTgz = join(this.runtimeDir, `onnxruntime-common-${ORT_VERSION}.tgz`);
      const nodeTgz = join(this.runtimeDir, `onnxruntime-node-${ORT_VERSION}.tgz`);

      emitProgressFn({
        target: 'supertonic',
        id: itemId,
        status: 'downloading',
        percent: 5,
        message: 'Téléchargement du runtime ONNX…',
      });

      await downloadFileFn(
        `https://registry.npmjs.org/onnxruntime-common/-/onnxruntime-common-${ORT_VERSION}.tgz`,
        commonTgz,
      );
      await execFileAsync('tar', ['-xzf', commonTgz, '-C', commonDir, '--strip-components=1']);
      rmSync(commonTgz, { force: true });

      await downloadFileFn(
        `https://registry.npmjs.org/onnxruntime-node/-/onnxruntime-node-${ORT_VERSION}.tgz`,
        nodeTgz,
      );

      const platformBin = `package/bin/napi-v3/${process.platform}/${process.arch}`;
      try {
        await execFileAsync('tar', [
          '-xzf',
          nodeTgz,
          '-C',
          nodeDir,
          '--strip-components=1',
          'package/package.json',
          'package/dist',
          platformBin,
        ]);
      } catch {
        // Fallback d'extraction complet si le filtre partiel échoue
        await execFileAsync('tar', ['-xzf', nodeTgz, '-C', nodeDir, '--strip-components=1']);
      }
      rmSync(nodeTgz, { force: true });
    }

    // 2. Fichiers ONNX + config
    const totalFiles = SUPERTONIC_ONNX_FILES.length + SUPERTONIC_STYLE_IDS.length;
    let doneFiles = 0;

    for (const file of SUPERTONIC_ONNX_FILES) {
      const dest = join(this.onnxDir, file);
      if (!existsSync(dest)) {
        const pct = Math.min(95, 15 + Math.round((doneFiles / totalFiles) * 80));
        emitProgressFn({
          target: 'supertonic',
          id: itemId,
          status: 'downloading',
          percent: pct,
          message: `Téléchargement de ${file}…`,
        });
        await downloadFileFn(`${HF_SUPERTONIC}/onnx/${file}`, dest);
      }
      doneFiles++;
    }

    // 3. Styles vocaux F1..M5
    for (const styleId of SUPERTONIC_STYLE_IDS) {
      const dest = join(this.stylesDir, `${styleId}.json`);
      if (!existsSync(dest)) {
        const pct = Math.min(98, 15 + Math.round((doneFiles / totalFiles) * 80));
        emitProgressFn({
          target: 'supertonic',
          id: itemId,
          status: 'downloading',
          percent: pct,
          message: `Téléchargement du style vocal ${styleId}…`,
        });
        await downloadFileFn(`${HF_SUPERTONIC}/voice_styles/${styleId}.json`, dest);
      }
      doneFiles++;
    }

    emitProgressFn({
      target: 'supertonic',
      id: itemId,
      status: 'done',
      percent: 100,
      message: 'Supertonic 3 prêt',
    });
  }

  async uninstall(): Promise<void> {
    await this.dispose();
    rmSync(this.supertonicDir, { recursive: true, force: true });
  }

  uninstallSync(): void {
    void this.dispose();
    rmSync(this.supertonicDir, { recursive: true, force: true });
  }

  async dispose(): Promise<void> {
    const sessions = [this.dpSession, this.textEncSession, this.vectorEstSession, this.vocoderSession];
    this.dpSession = null;
    this.textEncSession = null;
    this.vectorEstSession = null;
    this.vocoderSession = null;
    this.ttsConfig = null;
    this.unicodeIndexer = null;
    this.styleCache.clear();
    this.ort = null;
    for (const s of sessions) {
      try {
        await s?.release?.();
      } catch {
        /* ignore */
      }
    }
  }

  private async ensureLoaded(): Promise<void> {
    if (!this.isInstalled()) {
      throw new ProtocolError(
        'voice_unavailable',
        'Supertonic 3 n’est pas installé. Téléchargez-le depuis les paramètres Voix.',
      );
    }

    if (!this.ort) {
      const req = createRequire(join(this.runtimeDir, 'package.json'));
      this.ort = req('onnxruntime-node') as OrtModule;
    }

    if (!this.ttsConfig) {
      this.ttsConfig = JSON.parse(readFileSync(join(this.onnxDir, 'tts.json'), 'utf-8')) as TtsConfig;
    }

    if (!this.unicodeIndexer) {
      this.unicodeIndexer = JSON.parse(
        readFileSync(join(this.onnxDir, 'unicode_indexer.json'), 'utf-8'),
      ) as number[];
    }

    if (!this.dpSession) {
      this.dpSession = await this.ort.InferenceSession.create(
        join(this.onnxDir, 'duration_predictor.onnx'),
      );
    }
    if (!this.textEncSession) {
      this.textEncSession = await this.ort.InferenceSession.create(
        join(this.onnxDir, 'text_encoder.onnx'),
      );
    }
    if (!this.vectorEstSession) {
      this.vectorEstSession = await this.ort.InferenceSession.create(
        join(this.onnxDir, 'vector_estimator.onnx'),
      );
    }
    if (!this.vocoderSession) {
      this.vocoderSession = await this.ort.InferenceSession.create(
        join(this.onnxDir, 'vocoder.onnx'),
      );
    }
  }

  private loadStyle(styleId: string): StyleTensors {
    const cached = this.styleCache.get(styleId);
    if (cached) return cached;

    const stylePath = join(this.stylesDir, `${styleId}.json`);
    if (!existsSync(stylePath)) {
      throw new ProtocolError('voice_error', `Style vocal Supertonic introuvable : ${styleId}`);
    }
    const raw = JSON.parse(readFileSync(stylePath, 'utf-8')) as VoiceStyleJson;
    const ttlFlat = new Float32Array(raw.style_ttl.data.flat(2));
    const dpFlat = new Float32Array(raw.style_dp.data.flat(2));
    const entry: StyleTensors = {
      ttlData: ttlFlat,
      ttlDims: raw.style_ttl.dims,
      dpData: dpFlat,
      dpDims: raw.style_dp.dims,
    };
    this.styleCache.set(styleId, entry);
    return entry;
  }

  private textToIds(text: string): BigInt64Array {
    const indexer = this.unicodeIndexer!;
    const chars = Array.from(text);
    const ids = new BigInt64Array(chars.length);
    for (let i = 0; i < chars.length; i++) {
      const code = chars[i]!.charCodeAt(0);
      const mapped = code < indexer.length ? indexer[code] : undefined;
      ids[i] = BigInt(mapped !== undefined && mapped >= 0 ? mapped : 0);
    }
    return ids;
  }

  async synthesize(options: {
    text: string;
    styleId: string;
    speed?: number;
    language?: VoiceLanguage;
    totalStep?: number;
  }): Promise<{ audioBase64: string; mimeType: 'audio/wav'; durationMs: number }> {
    await this.ensureLoaded();
    const ort = this.ort!;
    const cfg = this.ttsConfig!;
    const style = this.loadStyle(options.styleId);
    const speed = Math.max(0.5, Math.min(2.0, options.speed ?? 1.0));
    const totalStep = options.totalStep ?? 5;
    const lang = detectSpeechLanguage(options.text, options.language);

    const chunks = splitTextIntoChunks(options.text);
    if (chunks.length === 0) {
      throw new ProtocolError('voice_error', 'Texte vide pour la synthèse Supertonic');
    }

    const sampleRate = cfg.ae.sample_rate || SUPERTONIC_SAMPLE_RATE;
    const silenceSamples = Math.floor((sampleRate * SILENCE_BETWEEN_CHUNKS_MS) / 1000);
    const pcmParts: Float32Array[] = [];
    let totalSamples = 0;

    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      const processed = preprocessSupertonicText(chunks[cIdx]!, lang);
      const textIds = this.textToIds(processed);
      const seqLen = textIds.length;

      const textMaskData = new Float32Array(seqLen).fill(1);
      const textIdsTensor = new ort.Tensor('int64', textIds, [1, seqLen]);
      const textMaskTensor = new ort.Tensor('float32', textMaskData, [1, 1, seqLen]);
      const styleDpTensor = new ort.Tensor('float32', style.dpData, style.dpDims);
      const styleTtlTensor = new ort.Tensor('float32', style.ttlData, style.ttlDims);

      const dpOut = await this.dpSession!.run({
        text_ids: textIdsTensor,
        style_dp: styleDpTensor,
        text_mask: textMaskTensor,
      });
      const durTensor = dpOut['duration']!;
      const rawDur = (durTensor.data as Float32Array)[0] ?? 1.0;
      const durationSec = Math.max(0.1, rawDur / speed);

      const textEncOut = await this.textEncSession!.run({
        text_ids: textIdsTensor,
        style_ttl: styleTtlTensor,
        text_mask: textMaskTensor,
      });
      const textEmbTensor = textEncOut['text_emb']!;

      const chunkSize = cfg.ae.base_chunk_size * cfg.ttl.chunk_compress_factor;
      const latentLen = Math.max(1, Math.ceil((durationSec * sampleRate) / chunkSize));
      const latentDim = cfg.ttl.latent_dim * cfg.ttl.chunk_compress_factor;

      const noisyData = new Float32Array(latentDim * latentLen);
      for (let i = 0; i < noisyData.length; i++) {
        noisyData[i] = gaussianRandom();
      }
      const latentMaskData = new Float32Array(latentLen).fill(1);
      const latentMaskTensor = new ort.Tensor('float32', latentMaskData, [1, 1, latentLen]);
      const totalStepTensor = new ort.Tensor('float32', new Float32Array([totalStep]), [1]);

      let currentLatent = noisyData;
      for (let step = 0; step < totalStep; step++) {
        const vecOut = await this.vectorEstSession!.run({
          noisy_latent: new ort.Tensor('float32', currentLatent, [1, latentDim, latentLen]),
          text_emb: textEmbTensor,
          style_ttl: styleTtlTensor,
          text_mask: textMaskTensor,
          latent_mask: latentMaskTensor,
          total_step: totalStepTensor,
          current_step: new ort.Tensor('float32', new Float32Array([step]), [1]),
        });
        currentLatent = vecOut['denoised_latent']!.data as Float32Array<ArrayBuffer>;
      }

      const vocOut = await this.vocoderSession!.run({
        latent: new ort.Tensor('float32', currentLatent, [1, latentDim, latentLen]),
      });
      const wavData = vocOut['wav_tts']!.data as Float32Array;
      const expectedSamples = Math.min(
        wavData.length,
        Math.max(1, Math.floor(durationSec * sampleRate)),
      );
      const slice = wavData.subarray(0, expectedSamples);
      pcmParts.push(slice);
      totalSamples += slice.length;

      if (cIdx < chunks.length - 1) {
        const silence = new Float32Array(silenceSamples);
        pcmParts.push(silence);
        totalSamples += silenceSamples;
      }
    }

    const merged = new Float32Array(totalSamples);
    let offset = 0;
    for (const part of pcmParts) {
      merged.set(part, offset);
      offset += part.length;
    }

    const wavBuf = encodeFloat32ToWav(merged, sampleRate);
    const durationMs = Math.round((merged.length / sampleRate) * 1000);
    this.logger?.debug?.('supertonic synthesize ok', {
      styleId: options.styleId,
      lang,
      chunks: chunks.length,
      durationMs,
    });

    return {
      audioBase64: wavBuf.toString('base64'),
      mimeType: 'audio/wav',
      durationMs,
    };
  }
}
