import { decodeServerMessage, encodeClientMessage, type ServerMessage } from '@lumio/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  ALL_CATALOG_VOICES,
  ELEVENLABS_VOICES,
  FakeAdapter,
  FakeVoiceService,
  LocalVoiceService,
  MemorySecretStore,
  OPENAI_VOICES,
  PIPER_VOICES,
  SUPERTONIC_VOICES,
  SentenceChunker,
  WHISPER_MODELS,
  cleanWhisperOutput,
  createSilentWav,
  detectSpeechLanguage,
  encodeFloat32ToWav,
  isWavBuffer,
  markdownToSpeech,
  startCore,
  synthesizeElevenLabs,
  synthesizeOpenAi,
  synthesizeOpenAiCompat,
  whisperArgs,
  type CoreHandle,
} from '../src/index';

describe('speech-text', () => {
  it('nettoie le Markdown pour une lecture orale naturelle', () => {
    const input = [
      '## Résumé',
      'Voici **Lumio** avec un [lien](https://example.com) et `code`.',
      '```ts',
      'const x = 1;',
      '```',
      '- Point un',
      '- Point deux',
    ].join('\n');
    const out = markdownToSpeech(input);
    expect(out).not.toContain('```');
    expect(out).not.toContain('const x = 1');
    expect(out).not.toContain('https://');
    expect(out).not.toContain('**');
    expect(out).toContain('Résumé');
    expect(out).toContain('lien');
    expect(out).toContain('Point un');
  });

  it('découpe le streaming en phrases sans lire les blocs de code', () => {
    const chunker = new SentenceChunker();
    const s1 = chunker.push('Bonjour, je suis Lumio. ');
    expect(s1).toEqual(['Bonjour, je suis Lumio.']);

    const s2 = chunker.push('Voici un exemple :\n```js\nconsole.log("hi");\n```\nEt voilà ! ');
    expect(s2.join(' ')).toContain('Voici un exemple');
    expect(s2.join(' ')).not.toContain('console.log');

    const rest = chunker.flush();
    expect(rest.join(' ')).not.toContain('console.log');
  });

  it('ne coupe pas prématurément sur une abréviation', () => {
    const chunker = new SentenceChunker();
    expect(chunker.push('Bonjour M. ')).toEqual([]);
    expect(chunker.push('Dupont, comment allez-vous ? ')).toEqual([
      'Bonjour M. Dupont, comment allez-vous ?',
    ]);
  });
});

describe('LocalVoiceService & utilitaires WAV', () => {
  it('génère et reconnaît un tampon WAV valide', () => {
    const wav = createSilentWav(200);
    expect(isWavBuffer(wav)).toBe(true);
    expect(isWavBuffer(Buffer.from('not-a-wav'))).toBe(false);
  });

  it('nettoie les marqueurs de silence whisper.cpp', () => {
    expect(cleanWhisperOutput('  [BLANK_AUDIO] Bonjour (silence) Lumio  ')).toBe('Bonjour Lumio');
  });

  it('expose le catalogue complet multi-moteurs et modèles Whisper', () => {
    const svc = new LocalVoiceService(':memory:');
    const st = svc.status();
    expect(st.voices.length).toBe(ALL_CATALOG_VOICES.length);
    expect(st.voices.filter((v) => v.engine === 'supertonic').length).toBe(SUPERTONIC_VOICES.length);
    expect(st.voices.filter((v) => v.engine === 'openai').length).toBe(OPENAI_VOICES.length);
    expect(st.voices.filter((v) => v.engine === 'elevenlabs').length).toBe(ELEVENLABS_VOICES.length);
    expect(st.voices.filter((v) => v.engine === 'piper').length).toBe(PIPER_VOICES.length);
    expect(st.sttModels.length).toBe(WHISPER_MODELS.length);
    expect(st.apiKeys).toEqual({ openai: false, elevenlabs: false, openaiCompat: false });
  });

  it('supprime les emojis et normalise les flèches pour la lecture orale', () => {
    const out = markdownToSpeech('🚀 Déploiement terminé → tout fonctionne !');
    expect(out).not.toContain('🚀');
    expect(out).not.toContain('→');
    expect(out).toContain('Déploiement terminé');
    expect(out).toContain('tout fonctionne');
  });

  it('détecte correctement la langue parlée et encode un WAV 44.1 kHz valide', () => {
    expect(detectSpeechLanguage('Bonjour, comment vas-tu aujourd’hui ?', 'auto')).toBe('fr');
    expect(detectSpeechLanguage('Hello, how are you doing today with this project?', 'auto')).toBe(
      'en',
    );
    expect(detectSpeechLanguage('Hello world', 'fr')).toBe('fr');
    const wav = encodeFloat32ToWav(new Float32Array(4410).fill(0.25), 44_100);
    expect(isWavBuffer(wav)).toBe(true);
    expect(wav.readUInt32LE(24)).toBe(44_100);
  });

  it('stocke les clés API TTS dans le SecretStore sans les exposer dans status()', async () => {
    const secrets = new MemorySecretStore();
    const svc = new LocalVoiceService(':memory:', undefined, secrets);
    const st1 = await svc.setApiKey('openai', 'sk-secret-1234');
    expect(st1.apiKeys.openai).toBe(true);
    expect(await secrets.get('voice:openai:apiKey')).toBe('sk-secret-1234');
    const st2 = await svc.setApiKey('openai', '');
    expect(st2.apiKeys.openai).toBe(false);
    expect(await secrets.get('voice:openai:apiKey')).toBeUndefined();
  });

  it('synthétise via OpenAI, ElevenLabs et serveur compatible OpenAI (fetch mocké)', async () => {
    const fakeMp3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]);
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(fakeMp3, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    };

    const oai = await synthesizeOpenAi({
      text: 'Bonjour',
      voice: 'marin',
      model: 'gpt-4o-mini-tts',
      instructions: 'Ton chaleureux',
      apiKey: 'sk-test',
      fetchFn: mockFetch,
    });
    expect(oai.mimeType).toBe('audio/mpeg');
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/audio/speech');
    expect(String(calls[0]?.init?.body)).toContain('"instructions":"Ton chaleureux"');

    const el = await synthesizeElevenLabs({
      text: 'Bonjour',
      voiceId: 'EXAVITQu4vr4xnSDxMaL',
      model: 'eleven_flash_v2_5',
      apiKey: 'xi-test',
      fetchFn: mockFetch,
    });
    expect(el.mimeType).toBe('audio/mpeg');
    expect(calls[1]?.url).toContain('/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL');

    const compat = await synthesizeOpenAiCompat({
      text: 'Bonjour',
      baseUrl: 'http://127.0.0.1:8880/v1',
      voice: 'ff_siwis',
      model: 'kokoro',
      fetchFn: mockFetch,
    });
    expect(compat.mimeType).toBe('audio/mpeg');
    expect(calls[2]?.url).toBe('http://127.0.0.1:8880/v1/audio/speech');
  });
});

describe('WebSocket voice.* (intégration core)', () => {
  let core: CoreHandle | undefined;
  let ws: WebSocket | undefined;

  afterEach(async () => {
    ws?.close();
    ws = undefined;
    await core?.close();
    core = undefined;
  });

  async function rpc(socket: WebSocket, msg: Record<string, unknown>): Promise<ServerMessage> {
    const id = String(msg['id']);
    return new Promise((resolve, reject) => {
      const onMsg = (raw: Buffer) => {
        const parsed = decodeServerMessage(raw.toString('utf8'));
        if ((parsed.type === 'reply' || parsed.type === 'error') && parsed.id === id) {
          socket.off('message', onMsg);
          resolve(parsed);
        }
      };
      socket.on('message', onMsg);
      socket.send(encodeClientMessage(msg as never), (err) => err && reject(err));
    });
  }

  it('gère voice.status, voice.synthesize, voice.transcribe, voice.download et voice.removeModel', async () => {
    const fakeVoice = new FakeVoiceService();
    core = await startCore({
      token: 'test-token-voice-0123456789',
      dataDir: ':memory:',
      adapters: { fake: new FakeAdapter({ fixture: [] }) },
      voice: fakeVoice,
      disableAgentScheduler: true,
    });

    ws = new WebSocket(`${core.url}?token=test-token-voice-0123456789`);
    await new Promise<void>((resolve) => ws!.once('open', resolve));

    const st = await rpc(ws, { id: '1', type: 'voice.status' });
    expect(st.type).toBe('reply');
    if (st.type === 'reply' && st.command === 'voice.status') {
      expect(st.data.status.piperInstalled).toBe(true);
      expect(st.data.status.supertonicInstalled).toBe(true);
      expect(st.data.status.voices.length).toBe(ALL_CATALOG_VOICES.length);
    }

    const keyReply = await rpc(ws, {
      id: '1b',
      type: 'voice.setApiKey',
      provider: 'openai',
      apiKey: 'sk-demo-key',
    });
    expect(keyReply.type).toBe('reply');
    if (keyReply.type === 'reply' && keyReply.command === 'voice.setApiKey') {
      expect(keyReply.data.status.apiKeys.openai).toBe(true);
    }

    const synth = await rpc(ws, {
      id: '2',
      type: 'voice.synthesize',
      text: 'Bonjour **Lumio** !',
      voiceId: 'fr_FR-tom-medium',
      engine: 'piper',
      speed: 1.1,
    });
    expect(synth.type).toBe('reply');
    if (synth.type === 'reply' && synth.command === 'voice.synthesize') {
      expect(synth.data.mimeType).toBe('audio/wav');
      expect(isWavBuffer(Buffer.from(synth.data.audioBase64, 'base64'))).toBe(true);
    }
    expect(fakeVoice.synthesizeCalls[0]?.voiceId).toBe('fr_FR-tom-medium');

    const wavB64 = createSilentWav(250).toString('base64');
    const stt = await rpc(ws, {
      id: '3',
      type: 'voice.transcribe',
      audioBase64: wavB64,
      language: 'fr',
    });
    expect(stt.type).toBe('reply');
    if (stt.type === 'reply' && stt.command === 'voice.transcribe') {
      expect(stt.data.text).toBe(fakeVoice.nextTranscript);
    }

    const badStt = await rpc(ws, {
      id: '4',
      type: 'voice.transcribe',
      audioBase64: Buffer.from('not-wav').toString('base64'),
    });
    expect(badStt.type).toBe('error');

    const progressEvents: ServerMessage[] = [];
    ws.on('message', (raw: Buffer) => {
      const m = decodeServerMessage(raw.toString('utf8'));
      if (m.type === 'voice.downloadProgress') progressEvents.push(m);
    });

    const dl = await rpc(ws, {
      id: '5',
      type: 'voice.download',
      target: 'piper-voice',
      itemId: 'fr_FR-upmc-medium',
    });
    expect(dl.type).toBe('reply');
    if (dl.type === 'reply' && dl.command === 'voice.download') {
      expect(dl.data.status.voices.find((v) => v.id === 'fr_FR-upmc-medium')?.installed).toBe(true);
    }
    expect(progressEvents.length).toBeGreaterThanOrEqual(1);

    const rm = await rpc(ws, {
      id: '6',
      type: 'voice.removeModel',
      target: 'piper-voice',
      itemId: 'fr_FR-upmc-medium',
    });
    expect(rm.type).toBe('reply');
    if (rm.type === 'reply' && rm.command === 'voice.removeModel') {
      expect(rm.data.status.voices.find((v) => v.id === 'fr_FR-upmc-medium')?.installed).toBe(
        false,
      );
    }
  });
});

describe('arguments whisper-cli', () => {
  const value = (args: string[], flag: string) =>
    args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;

  it('transmet toujours la langue, et le vocabulaire quand elle est connue', () => {
    const auto = whisperArgs('m', 'f', 32_044, 'auto');
    expect(value(auto, '-l')).toBe('auto');
    expect(auto).not.toContain('--prompt');
    expect(value(whisperArgs('m', 'f', 32_044, 'fr'), '--prompt')).toContain('Kanban');
  });

  it('adapte la fenêtre audio à la durée sans jamais tronquer', () => {
    const ac = (seconds: number) => value(whisperArgs('m', 'f', 44 + seconds * 32_000, 'fr'), '-ac');
    expect(ac(3)).toBe('768');
    expect(ac(20)).toBe('1128');
    expect(ac(29)).toBeUndefined();
    expect(ac(60)).toBeUndefined();
  });

  it('ignore une sortie faite de ponctuation seule', () => {
    expect(cleanWhisperOutput(' ...\n')).toBe('');
    expect(cleanWhisperOutput('Oui.')).toBe('Oui.');
  });
});
