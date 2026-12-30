import { describe, expect, it } from 'vitest';
import {
  AppSettings,
  ClientMessageSchema,
  DEFAULT_SETTINGS,
  ServerMessageSchema,
  VOICE_TTS_MAX_CHARS,
} from '../src/index';

describe('protocole voice', () => {
  it('valide les réglages voix par défaut dans AppSettings', () => {
    const parsed = AppSettings.parse(DEFAULT_SETTINGS);
    expect(parsed.voiceId).toBe('supertonic:F1');
    expect(parsed.voiceEngine).toBe('supertonic');
    expect(parsed.voiceSpeed).toBe(1);
    expect(parsed.voiceInputMode).toBe('vad');
    expect(parsed.voiceSttModel).toBe('small');
    expect(parsed.voiceConcisePrompt).toBe(true);
    expect(parsed.voiceSupertonicSteps).toBe(5);
    expect(parsed.voiceOpenAiModel).toBe('gpt-4o-mini-tts');
    expect(parsed.voiceElevenLabsModel).toBe('eleven_flash_v2_5');
    expect(parsed.voiceCompatUrl).toBe('http://127.0.0.1:8880/v1');
  });

  it('rejette une vitesse hors bornes', () => {
    expect(AppSettings.shape.voiceSpeed.safeParse(0.2).success).toBe(false);
    expect(AppSettings.shape.voiceSpeed.safeParse(2.5).success).toBe(false);
    expect(AppSettings.shape.voiceSpeed.safeParse(1.25).success).toBe(true);
  });

  it('valide les commandes voice.*', () => {
    expect(ClientMessageSchema.parse({ id: '1', type: 'voice.status' })).toMatchObject({
      type: 'voice.status',
    });
    expect(
      ClientMessageSchema.parse({
        id: '2',
        type: 'voice.synthesize',
        text: 'Bonjour Lumio',
        voiceId: 'fr_FR-tom-medium',
        speed: 1.1,
      }),
    ).toMatchObject({ type: 'voice.synthesize', voiceId: 'fr_FR-tom-medium' });
    expect(
      ClientMessageSchema.parse({
        id: '3',
        type: 'voice.transcribe',
        audioBase64: 'UklGRg==',
        language: 'fr',
        model: 'base',
      }),
    ).toMatchObject({ type: 'voice.transcribe', language: 'fr' });
    expect(
      ClientMessageSchema.parse({
        id: '4',
        type: 'voice.download',
        target: 'supertonic',
        itemId: 'supertonic-3',
      }),
    ).toMatchObject({
      type: 'voice.download',
      target: 'supertonic',
      itemId: 'supertonic-3',
    });
    expect(
      ClientMessageSchema.parse({
        id: '5',
        type: 'voice.setApiKey',
        provider: 'openai',
        apiKey: 'sk-test-key',
      }),
    ).toMatchObject({
      type: 'voice.setApiKey',
      provider: 'openai',
      apiKey: 'sk-test-key',
    });
    expect(
      ClientMessageSchema.parse({
        id: '6',
        type: 'voice.removeModel',
        target: 'supertonic',
        itemId: 'supertonic-3',
      }),
    ).toMatchObject({
      type: 'voice.removeModel',
      target: 'supertonic',
    });
  });

  it('rejette un texte TTS trop long ou vide', () => {
    expect(
      ClientMessageSchema.safeParse({ id: '1', type: 'voice.synthesize', text: '' }).success,
    ).toBe(false);
    expect(
      ClientMessageSchema.safeParse({
        id: '2',
        type: 'voice.synthesize',
        text: 'a'.repeat(VOICE_TTS_MAX_CHARS + 1),
      }).success,
    ).toBe(false);
  });

  it('valide le push voice.downloadProgress et les réponses voice.*', () => {
    const progress = ServerMessageSchema.parse({
      type: 'voice.downloadProgress',
      progress: {
        target: 'piper-voice',
        id: 'fr_FR-siwis-medium',
        status: 'downloading',
        percent: 42,
      },
    });
    expect(progress.type).toBe('voice.downloadProgress');

    const synth = ServerMessageSchema.parse({
      type: 'reply',
      id: 'r1',
      command: 'voice.synthesize',
      data: { audioBase64: 'UklGRg==', mimeType: 'audio/wav', durationMs: 320 },
    });
    expect(synth.type).toBe('reply');

    const synthMp3 = ServerMessageSchema.parse({
      type: 'reply',
      id: 'r2',
      command: 'voice.synthesize',
      data: { audioBase64: '//uQxAAA', mimeType: 'audio/mpeg', durationMs: 280 },
    });
    expect(synthMp3.type).toBe('reply');
  });
});
