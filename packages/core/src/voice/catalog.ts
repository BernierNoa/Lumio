import type { VoiceInfo, WhisperModelId, WhisperModelInfo } from '@lumio/protocol';

export interface PiperVoiceSpec extends Omit<VoiceInfo, 'installed'> {
  onnxUrl: string;
  configUrl: string;
  fileBase: string;
}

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
    name: 'UPMC',
    engine: 'piper',
    locale: 'fr-FR',
    gender: 'female',
    description: 'Voix française posée et studio',
    sizeMb: 63,
    sampleText: 'Bonjour, voici la voix UPMC, douce et posée pour des échanges calmes.',
    fileBase: 'fr_FR-upmc-medium',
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
