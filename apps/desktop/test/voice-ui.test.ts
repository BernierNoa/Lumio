import { describe, expect, it, vi } from 'vitest';
import type { ServerMessage } from '@lumio/protocol';
import { createChatStore } from '../src/renderer/src/store';
import { rankSystemVoices } from '../src/renderer/src/voice/audio-player';
import { VoiceController } from '../src/renderer/src/voice/voice-controller';
import type { CoreClient } from '../src/renderer/src/core/client';
import type { ChatController } from '../src/renderer/src/chat/controller';

function makeHarness() {
  const store = createChatStore();
  const listeners = new Set<(m: ServerMessage) => void>();
  const requests: Array<Record<string, unknown>> = [];

  const fakeClient = {
    subscribe(fn: (m: ServerMessage) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async request(msg: Record<string, unknown>) {
      requests.push(msg);
      if (msg['type'] === 'voice.status') {
        return {
          type: 'reply',
          id: '1',
          command: 'voice.status',
          data: {
            status: {
              piperInstalled: true,
              piperPath: '/fake/piper',
              whisperInstalled: true,
              whisperPath: '/fake/whisper',
              supertonicInstalled: true,
              supertonicRuntimeInstalled: true,
              supertonicModelInstalled: true,
              apiKeys: { openai: false, elevenlabs: false, openaiCompat: false },
              voices: [
                {
                  id: 'supertonic:F1',
                  name: 'Camille',
                  engine: 'supertonic',
                  locale: 'fr-FR',
                  gender: 'female',
                  description: 'Chaleureuse',
                  sizeMb: 0,
                  installed: true,
                  sampleText: 'Bonjour !',
                },
                {
                  id: 'fr_FR-siwis-medium',
                  name: 'Siwis',
                  engine: 'piper',
                  locale: 'fr-FR',
                  gender: 'female',
                  description: 'Claire',
                  sizeMb: 63,
                  installed: true,
                  sampleText: 'Bonjour',
                },
              ],
              sttModels: [],
            },
          },
        };
      }
      if (msg['type'] === 'voice.setApiKey') {
        return {
          type: 'reply',
          id: '3',
          command: 'voice.setApiKey',
          data: {
            status: {
              piperInstalled: true,
              whisperInstalled: true,
              supertonicInstalled: true,
              supertonicRuntimeInstalled: true,
              supertonicModelInstalled: true,
              apiKeys: {
                openai: msg['provider'] === 'openai' && Boolean(msg['apiKey']),
                elevenlabs: false,
                openaiCompat: false,
              },
              voices: [],
              sttModels: [],
            },
          },
        };
      }
      if (msg['type'] === 'voice.synthesize') {
        return {
          type: 'reply',
          id: '2',
          command: 'voice.synthesize',
          data: { audioBase64: '', mimeType: 'audio/wav', durationMs: 10 },
        };
      }
      return { type: 'reply', id: '0', command: msg['type'], data: {} };
    },
  } as unknown as CoreClient;

  const fakeChat = {
    send: vi.fn(async () => undefined),
    interrupt: vi.fn(async () => undefined),
  } as unknown as ChatController;

  const voice = new VoiceController(fakeClient, store, fakeChat);
  return { store, voice, requests, emit: (m: ServerMessage) => listeners.forEach((l) => l(m)) };
}

describe('VoiceController', () => {
  it('charge le statut des voix et suit la progression des téléchargements', async () => {
    const { voice, emit } = makeHarness();
    const st = await voice.refreshStatus();
    expect(st?.piperInstalled).toBe(true);
    expect(st?.supertonicInstalled).toBe(true);
    expect(voice.getState().status?.voices[0]?.name).toBe('Camille');

    emit({
      type: 'voice.downloadProgress',
      progress: {
        target: 'piper-voice',
        id: 'fr_FR-tom-medium',
        status: 'downloading',
        percent: 65,
      },
    });
    expect(voice.getState().downloads['piper-voice:fr_FR-tom-medium']?.percent).toBe(65);

    emit({
      type: 'voice.downloadProgress',
      progress: {
        target: 'piper-voice',
        id: 'fr_FR-tom-medium',
        status: 'done',
        percent: 100,
      },
    });
    expect(voice.getState().downloads['piper-voice:fr_FR-tom-medium']).toBeUndefined();
    voice.dispose();
  });

  it('synthétise les phrases streamées lorsque voiceAutoSpeak est activé', async () => {
    const { store, voice, requests, emit } = makeHarness();
    await voice.refreshStatus();
    store.actions.setSettings({ ...store.getState().settings, voiceAutoSpeak: true });
    store.actions.select('sess-1');

    emit({
      type: 'event',
      event: {
        type: 'message.delta',
        sessionId: 'sess-1',
        seq: 1,
        ts: Date.now(),
        messageId: 'm1',
        text: 'Bonjour, ceci est un test vocal. ',
      },
    });

    const synthReq = requests.find((r) => r['type'] === 'voice.synthesize');
    expect(synthReq).toBeDefined();
    expect(synthReq?.['text']).toBe('Bonjour, ceci est un test vocal.');
    expect(synthReq?.['engine']).toBe('supertonic');
    voice.dispose();
  });

  it('enregistre une clé API TTS et classe les voix système naturelles en priorité', async () => {
    const { voice } = makeHarness();
    const ok = await voice.setApiKey('openai', 'sk-demo');
    expect(ok).toBe(true);
    expect(voice.getState().status?.apiKeys.openai).toBe(true);

    const ranked = rankSystemVoices([
      { name: 'eSpeak French', lang: 'fr-FR', voiceURI: 'espeak', localService: true } as SpeechSynthesisVoice,
      { name: 'Microsoft Denise Online (Natural)', lang: 'fr-FR', voiceURI: 'denise', localService: false } as SpeechSynthesisVoice,
      { name: 'Microsoft David', lang: 'en-US', voiceURI: 'david', localService: true } as SpeechSynthesisVoice,
    ]);
    expect(ranked[0]?.voice.voiceURI).toBe('denise');
    expect(ranked[0]?.natural).toBe(true);
    voice.dispose();
  });
});
