import type { VoiceInfo, WhisperModelId, WhisperModelInfo } from '@lumio/protocol';

export interface PiperVoiceSpec extends Omit<VoiceInfo, 'installed'> {
  onnxUrl: string;
  configUrl: string;
  fileBase: string;
  speakerId?: number;
}

export interface SupertonicVoiceSpec extends Omit<VoiceInfo, 'installed'> {
  styleId: (typeof SUPERTONIC_STYLE_IDS)[number];
}

export interface CloudVoiceSpec extends Omit<VoiceInfo, 'installed'> {
  remoteId: string;
}

export const HF_SUPERTONIC = 'https://huggingface.co/Supertone/supertonic-3/resolve/main';
export const SUPERTONIC_ONNX_FILES = [
  'duration_predictor.onnx',
  'text_encoder.onnx',
  'vector_estimator.onnx',
  'vocoder.onnx',
  'tts.json',
  'unicode_indexer.json',
] as const;
export const SUPERTONIC_STYLE_IDS = [
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'M1',
  'M2',
  'M3',
  'M4',
  'M5',
] as const;
export const ORT_VERSION = '1.21.0';

export interface WhisperModelSpec extends Omit<WhisperModelInfo, 'installed'> {
  url: string;
  fileName: string;
}

export interface BinaryReleaseAsset {
  url: string;
  archive: 'zip' | 'tar.gz';
  binaryName: string;
}

const HF_PIPER = 'https://huggingface.co/rhasspy/piper-voices/resolve/main';
const HF_WHISPER = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';

/** Catalogue de voix neurales Piper 100 % locales et gratuites (FR + EN). */
export const PIPER_VOICES: readonly PiperVoiceSpec[] = [
  {
    id: 'fr_FR-siwis-medium',
    name: 'Siwis',
    engine: 'piper',
    locale: 'fr-FR',
    gender: 'female',
    description: 'Voix française claire et naturelle (recommandée)',
    sizeMb: 63,
    sampleText: 'Bonjour ! Je suis Lumio avec la voix Siwis, prête à discuter avec toi.',
    fileBase: 'fr_FR-siwis-medium',
    onnxUrl: `${HF_PIPER}/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx`,
    configUrl: `${HF_PIPER}/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx.json`,
  },
  {
    id: 'fr_FR-upmc-medium',
    name: 'Jessica (UPMC)',
    engine: 'piper',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'standard',
    description: 'Voix française posée et studio',
    sizeMb: 63,
    sampleText: 'Bonjour, voici la voix Jessica, douce et posée pour des échanges calmes.',
    fileBase: 'fr_FR-upmc-medium',
    speakerId: 0,
    onnxUrl: `${HF_PIPER}/fr/fr_FR/upmc/medium/fr_FR-upmc-medium.onnx`,
    configUrl: `${HF_PIPER}/fr/fr_FR/upmc/medium/fr_FR-upmc-medium.onnx.json`,
  },
  {
    id: 'fr_FR-upmc-medium#pierre',
    name: 'Pierre (UPMC)',
    engine: 'piper',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'standard',
    description: 'Voix française masculine posée et studio',
    sizeMb: 63,
    sampleText: 'Bonjour, je suis Pierre, une voix française masculine posée et studio.',
    fileBase: 'fr_FR-upmc-medium',
    speakerId: 1,
    onnxUrl: `${HF_PIPER}/fr/fr_FR/upmc/medium/fr_FR-upmc-medium.onnx`,
    configUrl: `${HF_PIPER}/fr/fr_FR/upmc/medium/fr_FR-upmc-medium.onnx.json`,
  },
  {
    id: 'fr_FR-tom-medium',
    name: 'Tom',
    engine: 'piper',
    locale: 'fr-FR',
    gender: 'male',
    description: 'Voix française masculine chaleureuse',
    sizeMb: 63,
    sampleText: 'Salut ! Je suis Tom, une voix française masculine chaleureuse pour Lumio.',
    fileBase: 'fr_FR-tom-medium',
    onnxUrl: `${HF_PIPER}/fr/fr_FR/tom/medium/fr_FR-tom-medium.onnx`,
    configUrl: `${HF_PIPER}/fr/fr_FR/tom/medium/fr_FR-tom-medium.onnx.json`,
  },
  {
    id: 'fr_FR-gilles-low',
    name: 'Gilles',
    engine: 'piper',
    locale: 'fr-FR',
    gender: 'male',
    description: 'Voix française masculine rapide et légère',
    sizeMb: 30,
    sampleText: 'Bonjour, je suis Gilles, la voix la plus légère et rapide en français.',
    fileBase: 'fr_FR-gilles-low',
    onnxUrl: `${HF_PIPER}/fr/fr_FR/gilles/low/fr_FR-gilles-low.onnx`,
    configUrl: `${HF_PIPER}/fr/fr_FR/gilles/low/fr_FR-gilles-low.onnx.json`,
  },
  {
    id: 'en_US-lessac-medium',
    name: 'Lessac',
    engine: 'piper',
    locale: 'en-US',
    gender: 'female',
    description: 'Natural US English female voice',
    sizeMb: 63,
    sampleText: 'Hello! I am Lumio speaking with the Lessac voice.',
    fileBase: 'en_US-lessac-medium',
    onnxUrl: `${HF_PIPER}/en/en_US/lessac/medium/en_US-lessac-medium.onnx`,
    configUrl: `${HF_PIPER}/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json`,
  },
  {
    id: 'en_US-ryan-medium',
    name: 'Ryan',
    engine: 'piper',
    locale: 'en-US',
    gender: 'male',
    description: 'Clear US English male voice',
    sizeMb: 63,
    sampleText: 'Hi there! This is Ryan, a clear male English voice for Lumio.',
    fileBase: 'en_US-ryan-medium',
    onnxUrl: `${HF_PIPER}/en/en_US/ryan/medium/en_US-ryan-medium.onnx`,
    configUrl: `${HF_PIPER}/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json`,
  },
  {
    id: 'en_GB-alba-medium',
    name: 'Alba',
    engine: 'piper',
    locale: 'en-GB',
    gender: 'female',
    description: 'British English female voice',
    sizeMb: 63,
    sampleText: 'Hello! I am Alba, ready to chat with a British accent.',
    fileBase: 'en_GB-alba-medium',
    onnxUrl: `${HF_PIPER}/en/en_GB/alba/medium/en_GB-alba-medium.onnx`,
    configUrl: `${HF_PIPER}/en/en_GB/alba/medium/en_GB-alba-medium.onnx.json`,
  },
  {
    id: 'en_US-amy-medium',
    name: 'Amy',
    engine: 'piper',
    locale: 'en-US',
    gender: 'female',
    description: 'Clear US English female voice',
    sizeMb: 63,
    sampleText: 'Hello! I am Amy, a clear US English female voice for Lumio.',
    fileBase: 'en_US-amy-medium',
    onnxUrl: `${HF_PIPER}/en/en_US/amy/medium/en_US-amy-medium.onnx`,
    configUrl: `${HF_PIPER}/en/en_US/amy/medium/en_US-amy-medium.onnx.json`,
  },
  {
    id: 'en_GB-cori-high',
    name: 'Cori HD',
    engine: 'piper',
    locale: 'en-GB',
    gender: 'female',
    quality: 'hd',
    description: 'High-definition British English female voice',
    sizeMb: 115,
    sampleText: 'Hello! I am Cori, a high-definition British English voice for Lumio.',
    fileBase: 'en_GB-cori-high',
    onnxUrl: `${HF_PIPER}/en/en_GB/cori/high/en_GB-cori-high.onnx`,
    configUrl: `${HF_PIPER}/en/en_GB/cori/high/en_GB-cori-high.onnx.json`,
  },
];

/** Catalogue de 10 voix studio 44.1 kHz multilingues (Supertonic 3 ONNX local). */
export const SUPERTONIC_VOICES: readonly SupertonicVoiceSpec[] = [
  {
    id: 'supertonic:F1',
    name: 'Camille',
    engine: 'supertonic',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    sizeMb: 0,
    badge: '44.1 kHz · Local HD',
    styleId: 'F1',
    description: 'Voix française chaleureuse, naturelle et équilibrée (recommandée)',
    sampleText: 'Bonjour ! Je suis Camille, ta voix haute définition locale pour Lumio.',
  },
  {
    id: 'supertonic:F2',
    name: 'Claire',
    engine: 'supertonic',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    sizeMb: 0,
    badge: '44.1 kHz · Local HD',
    styleId: 'F2',
    description: 'Voix féminine vive, lumineuse et dynamique',
    sampleText: 'Bonjour ! Je suis Claire, ta voix haute définition locale pour Lumio.',
  },
  {
    id: 'supertonic:F3',
    name: 'Léa',
    engine: 'supertonic',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    sizeMb: 0,
    badge: '44.1 kHz · Local HD',
    styleId: 'F3',
    description: 'Voix féminine douce, posée et apaisante',
    sampleText: 'Bonjour ! Je suis Léa, ta voix haute définition locale pour Lumio.',
  },
  {
    id: 'supertonic:F4',
    name: 'Élise',
    engine: 'supertonic',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    sizeMb: 0,
    badge: '44.1 kHz · Local HD',
    styleId: 'F4',
    description: 'Voix féminine expressive et très articulée',
    sampleText: 'Bonjour ! Je suis Élise, ta voix haute définition locale pour Lumio.',
  },
  {
    id: 'supertonic:F5',
    name: 'Chloé',
    engine: 'supertonic',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    sizeMb: 0,
    badge: '44.1 kHz · Local HD',
    styleId: 'F5',
    description: 'Voix féminine moderne, claire et fluide',
    sampleText: 'Bonjour ! Je suis Chloé, ta voix haute définition locale pour Lumio.',
  },
  {
    id: 'supertonic:M1',
    name: 'Lucas',
    engine: 'supertonic',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    sizeMb: 0,
    badge: '44.1 kHz · Local HD',
    styleId: 'M1',
    description: 'Voix masculine chaleureuse et naturelle (recommandée)',
    sampleText: 'Bonjour ! Je suis Lucas, ta voix haute définition locale pour Lumio.',
  },
  {
    id: 'supertonic:M2',
    name: 'Hugo',
    engine: 'supertonic',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    sizeMb: 0,
    badge: '44.1 kHz · Local HD',
    styleId: 'M2',
    description: 'Voix masculine grave, posée et rassurante',
    sampleText: 'Bonjour ! Je suis Hugo, ta voix haute définition locale pour Lumio.',
  },
  {
    id: 'supertonic:M3',
    name: 'Théo',
    engine: 'supertonic',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    sizeMb: 0,
    badge: '44.1 kHz · Local HD',
    styleId: 'M3',
    description: 'Voix masculine dynamique et directe',
    sampleText: 'Bonjour ! Je suis Théo, ta voix haute définition locale pour Lumio.',
  },
  {
    id: 'supertonic:M4',
    name: 'Julien',
    engine: 'supertonic',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    sizeMb: 0,
    badge: '44.1 kHz · Local HD',
    styleId: 'M4',
    description: 'Voix masculine calme, nette et studio',
    sampleText: 'Bonjour ! Je suis Julien, ta voix haute définition locale pour Lumio.',
  },
  {
    id: 'supertonic:M5',
    name: 'Maxime',
    engine: 'supertonic',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    sizeMb: 0,
    badge: '44.1 kHz · Local HD',
    styleId: 'M5',
    description: 'Voix masculine expressive et fluide',
    sampleText: 'Bonjour ! Je suis Maxime, ta voix haute définition locale pour Lumio.',
  },
];

/** Voix OpenAI TTS (cloud, nécessite une clé API OpenAI). */
export const OPENAI_VOICES: readonly CloudVoiceSpec[] = [
  {
    id: 'openai:marin',
    remoteId: 'marin',
    name: 'Marin',
    engine: 'openai',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Studio Cloud',
    description: 'Voix féminine naturelle et expressive (recommandée)',
    sampleText: 'Bonjour ! Je suis Marin, ta voix studio OpenAI pour Lumio.',
  },
  {
    id: 'openai:cedar',
    remoteId: 'cedar',
    name: 'Cedar',
    engine: 'openai',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Studio Cloud',
    description: 'Voix masculine posée et chaleureuse (recommandée)',
    sampleText: 'Bonjour ! Je suis Cedar, ta voix studio OpenAI pour Lumio.',
  },
  {
    id: 'openai:coral',
    remoteId: 'coral',
    name: 'Coral',
    engine: 'openai',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Studio Cloud',
    description: 'Voix féminine claire et chaleureuse',
    sampleText: 'Bonjour ! Je suis Coral, ta voix studio OpenAI pour Lumio.',
  },
  {
    id: 'openai:nova',
    remoteId: 'nova',
    name: 'Nova',
    engine: 'openai',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Studio Cloud',
    description: 'Voix féminine vive et dynamique',
    sampleText: 'Bonjour ! Je suis Nova, ta voix studio OpenAI pour Lumio.',
  },
  {
    id: 'openai:ash',
    remoteId: 'ash',
    name: 'Ash',
    engine: 'openai',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Studio Cloud',
    description: 'Voix masculine nette et équilibrée',
    sampleText: 'Bonjour ! Je suis Ash, ta voix studio OpenAI pour Lumio.',
  },
  {
    id: 'openai:sage',
    remoteId: 'sage',
    name: 'Sage',
    engine: 'openai',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Studio Cloud',
    description: 'Voix féminine calme et réfléchie',
    sampleText: 'Bonjour ! Je suis Sage, ta voix studio OpenAI pour Lumio.',
  },
  {
    id: 'openai:alloy',
    remoteId: 'alloy',
    name: 'Alloy',
    engine: 'openai',
    locale: 'fr-FR',
    gender: 'neutral',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Studio Cloud',
    description: 'Voix neutre polyvalente et fluide',
    sampleText: 'Bonjour ! Je suis Alloy, ta voix studio OpenAI pour Lumio.',
  },
  {
    id: 'openai:echo',
    remoteId: 'echo',
    name: 'Echo',
    engine: 'openai',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Studio Cloud',
    description: 'Voix masculine douce et posée',
    sampleText: 'Bonjour ! Je suis Echo, ta voix studio OpenAI pour Lumio.',
  },
  {
    id: 'openai:onyx',
    remoteId: 'onyx',
    name: 'Onyx',
    engine: 'openai',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Studio Cloud',
    description: 'Voix masculine grave et assurée',
    sampleText: 'Bonjour ! Je suis Onyx, ta voix studio OpenAI pour Lumio.',
  },
  {
    id: 'openai:shimmer',
    remoteId: 'shimmer',
    name: 'Shimmer',
    engine: 'openai',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Studio Cloud',
    description: 'Voix féminine lumineuse et apaisante',
    sampleText: 'Bonjour ! Je suis Shimmer, ta voix studio OpenAI pour Lumio.',
  },
];

/** Voix ElevenLabs (cloud ultra-réaliste, nécessite une clé API ElevenLabs). */
export const ELEVENLABS_VOICES: readonly CloudVoiceSpec[] = [
  {
    id: 'elevenlabs:EXAVITQu4vr4xnSDxMaL',
    remoteId: 'EXAVITQu4vr4xnSDxMaL',
    name: 'Sarah',
    engine: 'elevenlabs',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Ultra-réaliste',
    description: 'Voix féminine douce et naturelle',
    sampleText: 'Bonjour ! Je suis Sarah, ta voix ElevenLabs pour Lumio.',
  },
  {
    id: 'elevenlabs:pFZP5JQG7iQjIQuC4Bku',
    remoteId: 'pFZP5JQG7iQjIQuC4Bku',
    name: 'Lily',
    engine: 'elevenlabs',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Ultra-réaliste',
    description: 'Voix féminine expressive et chaleureuse',
    sampleText: 'Bonjour ! Je suis Lily, ta voix ElevenLabs pour Lumio.',
  },
  {
    id: 'elevenlabs:Xb7hH8MSUJpSbSDYk0k2',
    remoteId: 'Xb7hH8MSUJpSbSDYk0k2',
    name: 'Alice',
    engine: 'elevenlabs',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Ultra-réaliste',
    description: 'Voix féminine claire et professionnelle',
    sampleText: 'Bonjour ! Je suis Alice, ta voix ElevenLabs pour Lumio.',
  },
  {
    id: 'elevenlabs:cgSgspJ2msm6clMCkdW9',
    remoteId: 'cgSgspJ2msm6clMCkdW9',
    name: 'Jessica',
    engine: 'elevenlabs',
    locale: 'fr-FR',
    gender: 'female',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Ultra-réaliste',
    description: 'Voix féminine moderne et dynamique',
    sampleText: 'Bonjour ! Je suis Jessica, ta voix ElevenLabs pour Lumio.',
  },
  {
    id: 'elevenlabs:onwK4e9ZLuTAKqWW03F9',
    remoteId: 'onwK4e9ZLuTAKqWW03F9',
    name: 'Daniel',
    engine: 'elevenlabs',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Ultra-réaliste',
    description: 'Voix masculine posée et chaleureuse',
    sampleText: 'Bonjour ! Je suis Daniel, ta voix ElevenLabs pour Lumio.',
  },
  {
    id: 'elevenlabs:JBFqnCBsd6RMkjVDRZzb',
    remoteId: 'JBFqnCBsd6RMkjVDRZzb',
    name: 'George',
    engine: 'elevenlabs',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Ultra-réaliste',
    description: 'Voix masculine grave et studio',
    sampleText: 'Bonjour ! Je suis George, ta voix ElevenLabs pour Lumio.',
  },
  {
    id: 'elevenlabs:TX3LPaxmHKxFdv7VOQHJ',
    remoteId: 'TX3LPaxmHKxFdv7VOQHJ',
    name: 'Liam',
    engine: 'elevenlabs',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Ultra-réaliste',
    description: 'Voix masculine énergique et naturelle',
    sampleText: 'Bonjour ! Je suis Liam, ta voix ElevenLabs pour Lumio.',
  },
  {
    id: 'elevenlabs:cjVigY5qzO86Huf0OWal',
    remoteId: 'cjVigY5qzO86Huf0OWal',
    name: 'Eric',
    engine: 'elevenlabs',
    locale: 'fr-FR',
    gender: 'male',
    quality: 'hd',
    multilingual: true,
    requiresApiKey: true,
    sizeMb: 0,
    badge: 'Ultra-réaliste',
    description: 'Voix masculine fluide et conversationnelle',
    sampleText: 'Bonjour ! Je suis Eric, ta voix ElevenLabs pour Lumio.',
  },
];

export const ALL_CATALOG_VOICES: readonly Omit<VoiceInfo, 'installed'>[] = [
  ...SUPERTONIC_VOICES,
  ...OPENAI_VOICES,
  ...ELEVENLABS_VOICES,
  ...PIPER_VOICES,
];

/** Modèles whisper.cpp GGML multilingues 100 % locaux et gratuits. */
export const WHISPER_MODELS: readonly WhisperModelSpec[] = [
  {
    id: 'tiny',
    name: 'Whisper Tiny',
    sizeMb: 75,
    description: 'Très rapide, idéal sur CPU léger (précision correcte)',
    fileName: 'ggml-tiny.bin',
    url: `${HF_WHISPER}/ggml-tiny.bin`,
  },
  {
    id: 'base',
    name: 'Whisper Base',
    sizeMb: 142,
    description: 'Meilleur équilibre vitesse / précision en français (recommandé)',
    fileName: 'ggml-base.bin',
    url: `${HF_WHISPER}/ggml-base.bin`,
  },
  {
    id: 'small',
    name: 'Whisper Small',
    sizeMb: 466,
    description: 'Haute précision multilingue, plus gourmand en CPU',
    fileName: 'ggml-small.bin',
    url: `${HF_WHISPER}/ggml-small.bin`,
  },
];

export function findPiperVoice(id: string): PiperVoiceSpec | undefined {
  return PIPER_VOICES.find((v) => v.id === id);
}

export function findSupertonicVoice(id: string): SupertonicVoiceSpec | undefined {
  return SUPERTONIC_VOICES.find((v) => v.id === id);
}

export function findOpenAiVoice(id: string): CloudVoiceSpec | undefined {
  return OPENAI_VOICES.find((v) => v.id === id);
}

export function findElevenLabsVoice(id: string): CloudVoiceSpec | undefined {
  return ELEVENLABS_VOICES.find((v) => v.id === id);
}

export function findWhisperModel(id: WhisperModelId | string): WhisperModelSpec | undefined {
  return WHISPER_MODELS.find((m) => m.id === id);
}

const PIPER_RELEASE = 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2';
const WHISPER_RELEASE = 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.5';

export function piperBinaryAsset(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): BinaryReleaseAsset | null {
  if (platform === 'win32') {
    return {
      url: `${PIPER_RELEASE}/piper_windows_amd64.zip`,
      archive: 'zip',
      binaryName: 'piper.exe',
    };
  }
  if (platform === 'linux') {
    if (arch === 'arm64') {
      return {
        url: `${PIPER_RELEASE}/piper_linux_aarch64.tar.gz`,
        archive: 'tar.gz',
        binaryName: 'piper',
      };
    }
    return {
      url: `${PIPER_RELEASE}/piper_linux_x86_64.tar.gz`,
      archive: 'tar.gz',
      binaryName: 'piper',
    };
  }
  if (platform === 'darwin') {
    return {
      url:
        arch === 'arm64'
          ? `${PIPER_RELEASE}/piper_macos_aarch64.tar.gz`
          : `${PIPER_RELEASE}/piper_macos_x64.tar.gz`,
      archive: 'tar.gz',
      binaryName: 'piper',
    };
  }
  return null;
}

/** Archive des sources (Linux/macOS : aucun binaire précompilé publié, whisper-cli est compilé sur place). */
export const WHISPER_SOURCE_URL =
  'https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v1.7.5.tar.gz';

export function whisperBinaryAsset(
  platform: NodeJS.Platform = process.platform,
): BinaryReleaseAsset | null {
  if (platform === 'win32') {
    return {
      url: `${WHISPER_RELEASE}/whisper-bin-x64.zip`,
      archive: 'zip',
      binaryName: 'whisper-cli.exe',
    };
  }
  return null;
}
