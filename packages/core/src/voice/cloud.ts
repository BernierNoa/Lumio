import { ProtocolError, type VoiceAudioMime } from '@lumio/protocol';

const CLOUD_TIMEOUT_MS = 30_000;

export interface CloudSynthesizeResult {
  audioBase64: string;
  mimeType: VoiceAudioMime;
  durationMs: number;
}

function estimateMp3DurationMs(text: string, speed: number): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const wpm = 150 * Math.max(0.5, Math.min(2.0, speed));
  return Math.max(300, Math.round((words / wpm) * 60_000));
}

function isWavBytes(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  );
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    const txt = await res.text();
    return txt.slice(0, 200);
  } catch {
    return '';
  }
}

export async function synthesizeOpenAi(params: {
  text: string;
  voice: string;
  model: string;
  speed?: number;
  instructions?: string;
  apiKey: string;
  fetchFn?: typeof fetch;
}): Promise<CloudSynthesizeResult> {
  const { text, voice, model, speed = 1.0, instructions, apiKey, fetchFn = fetch } = params;
  if (!apiKey.trim()) {
    throw new ProtocolError('voice_unavailable', 'Clé API OpenAI manquante pour la synthèse vocale.');
  }

  const body: Record<string, unknown> = {
    model,
    voice,
    input: text,
    speed: Math.max(0.25, Math.min(4.0, speed)),
    response_format: 'mp3',
  };
  if (model === 'gpt-4o-mini-tts' && instructions?.trim()) {
    body['instructions'] = instructions.trim();
  }

  const res = await fetchFn('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS),
  });

  if (res.status === 401 || res.status === 403) {
    throw new ProtocolError('voice_unavailable', 'Clé API OpenAI invalide ou non autorisée.');
  }
  if (!res.ok) {
    const detail = await readErrorBody(res);
    throw new ProtocolError(
      'voice_error',
      `Erreur OpenAI TTS (${res.status})${detail ? ` : ${detail}` : ''}`,
    );
  }

  const buf = Buffer.from(await res.arrayBuffer());
  return {
    audioBase64: buf.toString('base64'),
    mimeType: 'audio/mpeg',
    durationMs: estimateMp3DurationMs(text, speed),
  };
}

export async function synthesizeElevenLabs(params: {
  text: string;
  voiceId: string;
  model: string;
  speed?: number;
  apiKey: string;
  fetchFn?: typeof fetch;
}): Promise<CloudSynthesizeResult> {
  const { text, voiceId, model, speed = 1.0, apiKey, fetchFn = fetch } = params;
  if (!apiKey.trim()) {
    throw new ProtocolError(
      'voice_unavailable',
      'Clé API ElevenLabs manquante pour la synthèse vocale.',
    );
  }

  const clampedSpeed = Math.max(0.7, Math.min(1.2, speed));
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`;

  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey.trim(),
      Accept: 'audio/mpeg',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text,
      model_id: model,
      voice_settings: {
        stability: 0.45,
        similarity_boost: 0.78,
        style: 0.15,
        use_speaker_boost: true,
        speed: clampedSpeed,
      },
    }),
    signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS),
  });

  if (res.status === 401 || res.status === 403) {
    throw new ProtocolError('voice_unavailable', 'Clé API ElevenLabs invalide ou non autorisée.');
  }
  if (!res.ok) {
    const detail = await readErrorBody(res);
    throw new ProtocolError(
      'voice_error',
      `Erreur ElevenLabs TTS (${res.status})${detail ? ` : ${detail}` : ''}`,
    );
  }

  const buf = Buffer.from(await res.arrayBuffer());
  return {
    audioBase64: buf.toString('base64'),
    mimeType: 'audio/mpeg',
    durationMs: estimateMp3DurationMs(text, clampedSpeed),
  };
}

export async function synthesizeOpenAiCompat(params: {
  text: string;
  baseUrl: string;
  voice: string;
  model: string;
  speed?: number;
  apiKey?: string;
  fetchFn?: typeof fetch;
}): Promise<CloudSynthesizeResult> {
  const { text, baseUrl, voice, model, speed = 1.0, apiKey, fetchFn = fetch } = params;

  let parsed: URL;
  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    throw new ProtocolError('voice_error', `URL OpenAI-compat invalide : ${baseUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ProtocolError(
      'voice_error',
      `Protocole non supporté pour l'URL OpenAI-compat : ${parsed.protocol}`,
    );
  }

  const normalizedBase = baseUrl.trim().replace(/\/+$/, '');
  const endpoint = normalizedBase.endsWith('/audio/speech')
    ? normalizedBase
    : `${normalizedBase}/audio/speech`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey?.trim()) {
    headers['Authorization'] = `Bearer ${apiKey.trim()}`;
  }

  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      voice,
      input: text,
      speed: Math.max(0.25, Math.min(4.0, speed)),
      response_format: 'mp3',
    }),
    signal: AbortSignal.timeout(CLOUD_TIMEOUT_MS),
  });

  if (res.status === 401 || res.status === 403) {
    throw new ProtocolError(
      'voice_unavailable',
      'Authentification refusée par le serveur TTS compatible OpenAI.',
    );
  }
  if (!res.ok) {
    const detail = await readErrorBody(res);
    throw new ProtocolError(
      'voice_error',
      `Erreur serveur TTS compatible OpenAI (${res.status})${detail ? ` : ${detail}` : ''}`,
    );
  }

  const buf = Buffer.from(await res.arrayBuffer());
  const ct = res.headers.get('content-type')?.toLowerCase() ?? '';
  const mimeType: VoiceAudioMime = ct.includes('wav') || isWavBytes(buf) ? 'audio/wav' : 'audio/mpeg';

  return {
    audioBase64: buf.toString('base64'),
    mimeType,
    durationMs: estimateMp3DurationMs(text, speed),
  };
}
