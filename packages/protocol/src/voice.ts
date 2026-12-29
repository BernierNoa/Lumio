import { z } from 'zod';

/** Moteurs de synthèse vocale supportés (locaux et API). */
export const VoiceEngine = z.enum([
  'supertonic',
  'openai',
  'elevenlabs',
  'openai-compat',
  'piper',
  'system',
]);
export type VoiceEngine = z.infer<typeof VoiceEngine>;

export const VoiceApiKeyProvider = z.enum(['openai', 'elevenlabs', 'openai-compat']);
export type VoiceApiKeyProvider = z.infer<typeof VoiceApiKeyProvider>;

export const VoiceAudioMime = z.enum(['audio/wav', 'audio/mpeg']);
export type VoiceAudioMime = z.infer<typeof VoiceAudioMime>;

export const VoiceQuality = z.enum(['hd', 'standard', 'light']);
export type VoiceQuality = z.infer<typeof VoiceQuality>;

export const VoiceOpenAiModel = z.enum(['gpt-4o-mini-tts', 'tts-1-hd', 'tts-1']);
export type VoiceOpenAiModel = z.infer<typeof VoiceOpenAiModel>;

export const VoiceElevenLabsModel = z.enum(['eleven_flash_v2_5', 'eleven_multilingual_v2']);
export type VoiceElevenLabsModel = z.infer<typeof VoiceElevenLabsModel>;

export const VoiceGender = z.enum(['female', 'male', 'neutral']);
export type VoiceGender = z.infer<typeof VoiceGender>;

/** Mode de prise de parole en chat vocal : Appuyer pour parler (ptt) ou Mains-libres (vad). */
export const VoiceInputMode = z.enum(['ptt', 'vad']);
export type VoiceInputMode = z.infer<typeof VoiceInputMode>;

export const VoiceLanguage = z.enum(['auto', 'fr', 'en']);
export type VoiceLanguage = z.infer<typeof VoiceLanguage>;

/** Modèles whisper.cpp locaux (GGML) téléchargeables à la demande. */
export const WhisperModelId = z.enum(['tiny', 'base', 'small']);
export type WhisperModelId = z.infer<typeof WhisperModelId>;

export const VoiceId = z.string().min(1).max(120);
export type VoiceId = z.infer<typeof VoiceId>;

export const VoiceInfo = z.object({
  id: VoiceId,
  name: z.string().min(1).max(80),
  engine: VoiceEngine,
  locale: z.string().min(2).max(20),
  gender: VoiceGender,
  description: z.string().max(200),
  sizeMb: z.number().nonnegative(),
  installed: z.boolean(),
  sampleText: z.string().max(300),
  quality: VoiceQuality.optional(),
  multilingual: z.boolean().optional(),
  badge: z.string().max(40).optional(),
  requiresApiKey: z.boolean().optional(),
});
export type VoiceInfo = z.infer<typeof VoiceInfo>;

export const WhisperModelInfo = z.object({
  id: WhisperModelId,
  name: z.string().min(1).max(80),
  sizeMb: z.number().nonnegative(),
  description: z.string().max(200),
  installed: z.boolean(),
});
export type WhisperModelInfo = z.infer<typeof WhisperModelInfo>;

export const VoiceApiKeysStatus = z.object({
  openai: z.boolean(),
  elevenlabs: z.boolean(),
  openaiCompat: z.boolean(),
});
export type VoiceApiKeysStatus = z.infer<typeof VoiceApiKeysStatus>;

export const VoiceStatus = z.object({
  piperInstalled: z.boolean(),
  piperPath: z.string().optional(),
  whisperInstalled: z.boolean(),
  whisperPath: z.string().optional(),
  supertonicInstalled: z.boolean().default(false),
  supertonicRuntimeInstalled: z.boolean().default(false),
  supertonicModelInstalled: z.boolean().default(false),
  apiKeys: VoiceApiKeysStatus.default({ openai: false, elevenlabs: false, openaiCompat: false }),
  voices: z.array(VoiceInfo),
  sttModels: z.array(WhisperModelInfo),
});
export type VoiceStatus = z.infer<typeof VoiceStatus>;

export const VoiceDownloadTarget = z.enum([
  'supertonic',
  'piper-bin',
  'whisper-bin',
  'piper-voice',
  'whisper-model',
]);
export type VoiceDownloadTarget = z.infer<typeof VoiceDownloadTarget>;

export const VoiceRemoveTarget = z.enum(['supertonic', 'piper-voice', 'whisper-model']);
export type VoiceRemoveTarget = z.infer<typeof VoiceRemoveTarget>;

export const VoiceDownloadProgress = z.object({
  target: VoiceDownloadTarget,
  id: z.string().min(1).max(120),
  status: z.enum(['downloading', 'extracting', 'done', 'error']),
  percent: z.number().min(0).max(100),
  message: z.string().max(300).optional(),
});
export type VoiceDownloadProgress = z.infer<typeof VoiceDownloadProgress>;

/** Limites de taille pour le transfert audio WAV 16 kHz mono via WebSocket. */
export const VOICE_AUDIO_MAX_BYTES = 10 * 1024 * 1024;
export const VOICE_AUDIO_BASE64_MAX_CHARS = Math.ceil((VOICE_AUDIO_MAX_BYTES * 4) / 3) + 16;
export const VOICE_TTS_MAX_CHARS = 4000;
