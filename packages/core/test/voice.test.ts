import { decodeServerMessage, encodeClientMessage, type ServerMessage } from '@lumio/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  FakeAdapter,
  FakeVoiceService,
  LocalVoiceService,
  PIPER_VOICES,
  SentenceChunker,
  WHISPER_MODELS,
  cleanWhisperOutput,
  createSilentWav,
  isWavBuffer,
  markdownToSpeech,
  startCore,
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

  it('expose le catalogue complet de voix locales et modèles Whisper', () => {
    const svc = new LocalVoiceService(':memory:');
    const st = svc.status();
    expect(st.voices.length).toBe(PIPER_VOICES.length);
    expect(st.sttModels.length).toBe(WHISPER_MODELS.length);
    expect(st.voices.every((v) => v.engine === 'piper')).toBe(true);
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
      expect(st.data.status.voices.length).toBe(PIPER_VOICES.length);
    }

    const synth = await rpc(ws, {
      id: '2',
      type: 'voice.synthesize',
      text: 'Bonjour **Lumio** !',
      voiceId: 'fr_FR-tom-medium',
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
