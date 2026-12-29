import type {
  VoiceDownloadProgress,
  VoiceElevenLabsModel,
  VoiceEngine,
  VoiceInfo,
  VoiceInputMode,
  VoiceLanguage,
  VoiceOpenAiModel,
  WhisperModelId,
} from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useEffect, useState } from 'react';
import { useChat, useRuntime, useVoice } from '../chat/runtime';
import { IconCheck, IconDownload, IconStop, IconTrash, IconVolume } from '../shell/icons';

const selectCls = 'h-9 rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg';
const inputCls =
  'h-9 w-full rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg placeholder:text-fg-2/60 focus:border-accent focus:outline-none';

/** Téléchargement réellement en cours (une erreur laisse l'entrée affichée mais permet de réessayer). */
const dlBusy = (dl: VoiceDownloadProgress | undefined): boolean =>
  dl !== undefined && dl.status !== 'error';

const dlLabel = (dl: VoiceDownloadProgress | undefined, idle: string): string => {
  if (!dl) return idle;
  if (dl.status === 'error') return 'Réessayer';
  if (dl.status === 'extracting') return 'Installation…';
  return `${dl.percent} %`;
};

interface EngineMeta {
  id: VoiceEngine;
  title: string;
  subtitle: string;
  badge?: string;
}

const ENGINES: EngineMeta[] = [
  {
    id: 'supertonic',
    title: 'Supertonic 3 HD',
    subtitle: 'Local · Gratuit · 44.1 kHz',
    badge: 'Recommandé',
  },
  {
    id: 'openai',
    title: 'OpenAI TTS',
    subtitle: 'Studio Cloud · Clé API',
  },
  {
    id: 'elevenlabs',
    title: 'ElevenLabs',
    subtitle: 'Ultra-réaliste · Clé API',
  },
  {
    id: 'openai-compat',
    title: 'Serveur local / GPU',
    subtitle: 'API OpenAI · Kokoro / Qwen3 / RTX',
  },
  {
    id: 'piper',
    title: 'Piper',
    subtitle: 'Local léger · CPU modeste',
  },
  {
    id: 'system',
    title: 'Système (OS)',
    subtitle: 'Secours sans téléchargement',
  },
];

interface VoiceCardProps {
  voice: VoiceInfo;
  selected: boolean;
  previewing: boolean;
  canPreview?: boolean;
  previewDisabledReason?: string;
  onSelect: () => void;
  onPreview: () => void;
  extraAction?: React.ReactNode;
}

function VoiceCard({
  voice: v,
  selected,
  previewing,
  canPreview = true,
  previewDisabledReason,
  onSelect,
  onPreview,
  extraAction,
}: VoiceCardProps) {
  return (
    <div
      data-testid={`voice-card-${v.id}`}
      className={`flex flex-col justify-between gap-3 rounded-xl border p-3.5 transition ${
        selected
          ? 'border-accent bg-panel-3 ring-1 ring-accent/30'
          : 'border-line bg-panel-2 hover:border-line-strong'
      }`}
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-fg">{v.name}</span>
          <span className="rounded-md bg-panel-3 px-1.5 py-0.5 font-mono text-[11px] text-fg-2">
            {v.locale}
            {v.sizeMb > 0 ? ` · ${v.sizeMb} Mo` : ''}
          </span>
        </div>
        <p className="mt-1 text-xs text-fg-2">{v.description}</p>
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button
            variant={selected ? 'primary' : 'ghost'}
            className="h-7 px-2.5 text-xs"
            onClick={onSelect}
          >
            {selected ? 'Active' : 'Choisir'}
          </Button>
          <Button
            variant="ghost"
            className="h-7 px-2 text-xs"
            disabled={!canPreview}
            title={!canPreview ? previewDisabledReason : previewing ? 'Arrêter' : `Écouter ${v.name}`}
            aria-label={previewing ? `Arrêter ${v.name}` : `Écouter ${v.name}`}
            onClick={onPreview}
          >
            {previewing ? <IconStop /> : <IconVolume />}
          </Button>
        </div>
        {extraAction}
      </div>
    </div>
  );
}

interface ApiKeyRowProps {
  label: string;
  placeholder: string;
  hasKey: boolean;
  onSave: (key: string) => Promise<unknown>;
  onClear: () => Promise<unknown>;
}

function ApiKeyRow({ label, placeholder, hasKey, onSave, onClear }: ApiKeyRowProps) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await onSave(trimmed);
      setDraft('');
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setSaving(true);
    try {
      await onClear();
      setDraft('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-line bg-panel-2 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-fg">{label}</span>
        {hasKey ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-ok/15 px-2 py-0.5 text-[11px] font-medium text-ok">
            <IconCheck /> Clé enregistrée (safeStorage)
          </span>
        ) : (
          <span className="rounded-full bg-panel-3 px-2 py-0.5 text-[11px] text-fg-2">
            Aucune clé enregistrée
          </span>
        )}
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <input
          type="password"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={hasKey ? '•••••••••••••••••••• (remplacer la clé)' : placeholder}
          aria-label={label}
          className={`${inputCls} flex-1`}
        />
        <Button
          variant="primary"
          className="h-9 px-3 text-xs"
          disabled={saving || draft.trim().length === 0}
          onClick={() => void handleSave()}
        >
          Enregistrer
        </Button>
        {hasKey && (
          <Button
            variant="ghost"
            className="h-9 px-3 text-xs text-danger hover:bg-danger/10"
            disabled={saving}
            onClick={() => void handleClear()}
          >
            Effacer
          </Button>
        )}
      </div>
    </div>
  );
}

/** Réglages Voix : moteurs HD locaux/cloud/GPU, catalogue de voix, Whisper STT et préférences Chat vocal. */
export function VoiceSettingsSection() {
  const { app, voice } = useRuntime();
  const settings = useChat((s) => s.settings);
  const status = useVoice((s) => s.status);
  const systemVoices = useVoice((s) => s.systemVoices);
  const mics = useVoice((s) => s.mics);
  const downloads = useVoice((s) => s.downloads);
  const previewingVoiceId = useVoice((s) => s.previewingVoiceId);
  const error = useVoice((s) => s.error);

  const [piperFilter, setPiperFilter] = useState<'all' | 'fr' | 'en'>('all');

  useEffect(() => {
    void voice.refreshStatus();
    voice.refreshSystemVoices();
    void voice.refreshMics();
  }, [voice]);

  const supertonicDl = downloads['supertonic:supertonic-3'];
  const piperDl = downloads['piper-bin:piper'];
  const whisperDl = downloads['whisper-bin:whisper'];

  const allVoices = status?.voices ?? [];
  const supertonicVoices = allVoices.filter((v) => v.engine === 'supertonic');
  const openAiVoices = allVoices.filter((v) => v.engine === 'openai');
  const elevenLabsVoices = allVoices.filter((v) => v.engine === 'elevenlabs');
  const piperVoices = allVoices.filter((v) => {
    if (v.engine !== 'piper') return false;
    if (piperFilter === 'fr') return v.locale.toLowerCase().startsWith('fr');
    if (piperFilter === 'en') return v.locale.toLowerCase().startsWith('en');
    return true;
  });

  const engineStatusBadge = (engine: VoiceEngine): { label: string; ok: boolean } => {
    switch (engine) {
      case 'supertonic':
        return status?.supertonicInstalled
          ? { label: 'Prêt', ok: true }
          : { label: 'À installer', ok: false };
      case 'openai':
        return status?.apiKeys?.openai
          ? { label: 'Prêt', ok: true }
          : { label: 'Clé requise', ok: false };
      case 'elevenlabs':
        return status?.apiKeys?.elevenlabs
          ? { label: 'Prêt', ok: true }
          : { label: 'Clé requise', ok: false };
      case 'openai-compat':
        return settings.voiceCompatUrl.trim().length > 0
          ? { label: 'Configuré', ok: true }
          : { label: 'À configurer', ok: false };
      case 'piper':
        return status?.piperInstalled
          ? { label: 'Prêt', ok: true }
          : { label: 'À installer', ok: false };
      case 'system':
        return { label: 'Prêt', ok: true };
    }
  };

  const selectEngine = (engine: VoiceEngine) => {
    const patch: { voiceEngine: VoiceEngine; voiceId?: string } = { voiceEngine: engine };
    const current = settings.voiceId;
    if (engine === 'supertonic' && !current.startsWith('supertonic:')) {
      patch.voiceId = supertonicVoices[0]?.id ?? 'supertonic:F1';
    } else if (engine === 'openai' && !current.startsWith('openai:')) {
      patch.voiceId = openAiVoices[0]?.id ?? 'openai:marin';
    } else if (engine === 'elevenlabs' && !current.startsWith('elevenlabs:')) {
      patch.voiceId = elevenLabsVoices[0]?.id ?? 'elevenlabs:EXAVITQu4vr4xnSDxMaL';
    } else if (engine === 'openai-compat' && !current.startsWith('compat:')) {
      patch.voiceId = `compat:${settings.voiceCompatVoice || 'ff_siwis'}`;
    } else if (
      engine === 'piper' &&
      (current.startsWith('supertonic:') ||
        current.startsWith('openai:') ||
        current.startsWith('elevenlabs:') ||
        current.startsWith('compat:') ||
        current.startsWith('system:'))
    ) {
      const firstPiper = allVoices.find((v) => v.engine === 'piper');
      patch.voiceId = firstPiper?.id ?? 'fr_FR-siwis-medium';
    } else if (engine === 'system' && !current.startsWith('system:')) {
      patch.voiceId = systemVoices[0]?.id ?? '';
    }
    void app.updateSettings(patch);
  };

  const togglePreview = (voiceId: string, sampleText: string, engine: VoiceEngine) => {
    if (previewingVoiceId === voiceId) {
      voice.stopSpeaking();
    } else {
      voice.previewVoice(voiceId, { sampleText, engine });
    }
  };

  const selectedSystemVoice = systemVoices.find((sv) => sv.id === settings.voiceId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold">Voix et Chat vocal</h1>
        <p className="mt-1 text-xs leading-relaxed text-fg-2">
          Choisis entre les voix HD locales gratuites (Supertonic 3, 44.1 kHz), les voix Studio
          cloud (OpenAI, ElevenLabs), un serveur local GPU (Kokoro / Qwen3 / Chatterbox) ou Piper
          léger.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-2.5 text-xs text-danger"
        >
          {error}
        </div>
      )}

      {/* Moteur et Voix de Lumio */}
      <section className="rounded-xl border border-line bg-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Moteur et Voix de Lumio</h2>
            <p className="text-xs text-fg-2">
              Sélectionne le moteur de synthèse vocale puis choisis ta voix préférée.
            </p>
          </div>
          <select
            aria-label="Moteur de voix"
            data-testid="voice-engine-select"
            value={settings.voiceEngine}
            onChange={(e) => selectEngine(e.target.value as VoiceEngine)}
            className={selectCls}
          >
            {ENGINES.map((eng) => (
              <option key={eng.id} value={eng.id}>
                {eng.title}
              </option>
            ))}
          </select>
        </div>

        {/* Grille des 6 moteurs */}
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {ENGINES.map((eng) => {
            const active = settings.voiceEngine === eng.id;
            const st = engineStatusBadge(eng.id);
            return (
              <button
                key={eng.id}
                type="button"
                onClick={() => selectEngine(eng.id)}
                className={`flex flex-col justify-between gap-2 rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-accent bg-panel-3 ring-1 ring-accent/30'
                    : 'border-line bg-panel-2 hover:border-line-strong'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-fg">{eng.title}</span>
                      {eng.badge && (
                        <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                          {eng.badge}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-fg-2">{eng.subtitle}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      st.ok ? 'bg-ok/15 text-ok' : 'bg-panel-3 text-fg-2'
                    }`}
                  >
                    {st.label}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Panneau dédié au moteur sélectionné */}
        <div className="mt-5 border-t border-line pt-5">
          {settings.voiceEngine === 'supertonic' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-panel-2 p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-fg">Supertonic 3 HD</span>
                    {status?.supertonicInstalled && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-ok/15 px-2 py-0.5 text-[11px] font-medium text-ok">
                        <IconCheck /> Prêt · 44.1 kHz
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-fg-2">
                    ~440 Mo tout compris : moteur ONNX + 10 voix 44.1 kHz multilingues FR/EN, 100 %
                    local, aucune clé API.
                  </p>
                </div>

                {status?.supertonicInstalled ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Finesse de rendu Supertonic"
                      value={settings.voiceSupertonicSteps}
                      onChange={(e) =>
                        void app.updateSettings({ voiceSupertonicSteps: Number(e.target.value) })
                      }
                      className={selectCls}
                    >
                      <option value={3}>Rapide (3 étapes)</option>
                      <option value={5}>Équilibré (5 étapes)</option>
                      <option value={10}>Studio (10 étapes)</option>
                    </select>
                    <Button
                      variant="ghost"
                      className="h-9 px-3 text-xs text-fg-2 hover:bg-danger/10 hover:text-danger"
                      onClick={() => void voice.removeModel('supertonic', 'supertonic-3')}
                    >
                      <IconTrash /> Désinstaller
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="primary"
                    className="h-9 px-4 text-xs"
                    disabled={dlBusy(supertonicDl)}
                    data-testid="voice-install-supertonic"
                    onClick={() => void voice.download('supertonic', 'supertonic-3')}
                  >
                    <IconDownload />
                    {dlLabel(supertonicDl, 'Installer Supertonic 3 HD (1 clic)')}
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" data-testid="voice-list">
                {supertonicVoices.map((v) => (
                  <VoiceCard
                    key={v.id}
                    voice={v}
                    selected={settings.voiceId === v.id}
                    previewing={previewingVoiceId === v.id}
                    canPreview={Boolean(status?.supertonicInstalled)}
                    previewDisabledReason="Installe Supertonic 3 HD pour écouter cette voix"
                    onSelect={() =>
                      void app.updateSettings({ voiceEngine: 'supertonic', voiceId: v.id })
                    }
                    onPreview={() => togglePreview(v.id, v.sampleText, 'supertonic')}
                  />
                ))}
              </div>
            </div>
          )}

          {settings.voiceEngine === 'openai' && (
            <div className="space-y-4">
              <ApiKeyRow
                label="Clé API OpenAI"
                placeholder="sk-..."
                hasKey={Boolean(status?.apiKeys?.openai)}
                onSave={(key) => voice.setApiKey('openai', key)}
                onClear={() => voice.setApiKey('openai', '')}
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-fg">Modèle OpenAI</label>
                  <select
                    aria-label="Modèle OpenAI"
                    value={settings.voiceOpenAiModel}
                    onChange={(e) =>
                      void app.updateSettings({
                        voiceOpenAiModel: e.target.value as VoiceOpenAiModel,
                      })
                    }
                    className={`${selectCls} w-full`}
                  >
                    <option value="gpt-4o-mini-tts">gpt-4o-mini-tts (Recommandé)</option>
                    <option value="tts-1-hd">tts-1-hd</option>
                    <option value="tts-1">tts-1</option>
                  </select>
                </div>

                {settings.voiceOpenAiModel === 'gpt-4o-mini-tts' && (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-fg">
                      Style / instructions de voix
                    </label>
                    <input
                      type="text"
                      value={settings.voiceOpenAiInstructions}
                      onChange={(e) =>
                        void app.updateSettings({ voiceOpenAiInstructions: e.target.value })
                      }
                      placeholder="Voix chaleureuse, naturelle et posée en français."
                      className={inputCls}
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" data-testid="voice-list">
                {openAiVoices.map((v) => (
                  <VoiceCard
                    key={v.id}
                    voice={v}
                    selected={settings.voiceId === v.id}
                    previewing={previewingVoiceId === v.id}
                    canPreview={Boolean(status?.apiKeys?.openai)}
                    previewDisabledReason="Enregistre une clé API OpenAI pour écouter cette voix"
                    onSelect={() =>
                      void app.updateSettings({ voiceEngine: 'openai', voiceId: v.id })
                    }
                    onPreview={() => togglePreview(v.id, v.sampleText, 'openai')}
                  />
                ))}
              </div>
            </div>
          )}

          {settings.voiceEngine === 'elevenlabs' && (
            <div className="space-y-4">
              <ApiKeyRow
                label="Clé API ElevenLabs"
                placeholder="xi-..."
                hasKey={Boolean(status?.apiKeys?.elevenlabs)}
                onSave={(key) => voice.setApiKey('elevenlabs', key)}
                onClear={() => voice.setApiKey('elevenlabs', '')}
              />

              <div>
                <label className="mb-1.5 block text-xs font-medium text-fg">Modèle ElevenLabs</label>
                <select
                  aria-label="Modèle ElevenLabs"
                  value={settings.voiceElevenLabsModel}
                  onChange={(e) =>
                    void app.updateSettings({
                      voiceElevenLabsModel: e.target.value as VoiceElevenLabsModel,
                    })
                  }
                  className={selectCls}
                >
                  <option value="eleven_flash_v2_5">
                    eleven_flash_v2_5 (Ultra-rapide ~75 ms)
                  </option>
                  <option value="eleven_multilingual_v2">
                    eleven_multilingual_v2 (Expressif)
                  </option>
                </select>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" data-testid="voice-list">
                {elevenLabsVoices.map((v) => (
                  <VoiceCard
                    key={v.id}
                    voice={v}
                    selected={settings.voiceId === v.id}
                    previewing={previewingVoiceId === v.id}
                    canPreview={Boolean(status?.apiKeys?.elevenlabs)}
                    previewDisabledReason="Enregistre une clé API ElevenLabs pour écouter cette voix"
                    onSelect={() =>
                      void app.updateSettings({ voiceEngine: 'elevenlabs', voiceId: v.id })
                    }
                    onPreview={() => togglePreview(v.id, v.sampleText, 'elevenlabs')}
                  />
                ))}
              </div>

              <div className="rounded-xl border border-line bg-panel-2 p-3.5">
                <div className="text-xs font-medium text-fg">Voix personnalisée ElevenLabs</div>
                <p className="mt-0.5 text-[11px] text-fg-2">
                  Colle l’identifiant d’une voix clonée ou issue de ta bibliothèque ElevenLabs.
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <input
                    type="text"
                    value={settings.voiceElevenLabsCustomId}
                    onChange={(e) =>
                      void app.updateSettings({ voiceElevenLabsCustomId: e.target.value })
                    }
                    placeholder="Ex. 21m00Tcm4TlvDq8ikWAM"
                    aria-label="Identifiant de voix personnalisée ElevenLabs"
                    className={`${inputCls} flex-1 font-mono text-xs`}
                  />
                  <Button
                    variant="primary"
                    className="h-9 px-3 text-xs"
                    disabled={settings.voiceElevenLabsCustomId.trim().length === 0}
                    onClick={() =>
                      void app.updateSettings({
                        voiceEngine: 'elevenlabs',
                        voiceId: `elevenlabs:${settings.voiceElevenLabsCustomId.trim()}`,
                      })
                    }
                  >
                    Utiliser
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-9 px-3 text-xs"
                    disabled={
                      !status?.apiKeys?.elevenlabs ||
                      settings.voiceElevenLabsCustomId.trim().length === 0
                    }
                    onClick={() => {
                      const customId = `elevenlabs:${settings.voiceElevenLabsCustomId.trim()}`;
                      togglePreview(
                        customId,
                        'Bonjour ! Voici un aperçu de ta voix personnalisée ElevenLabs.',
                        'elevenlabs',
                      );
                    }}
                  >
                    {previewingVoiceId === `elevenlabs:${settings.voiceElevenLabsCustomId.trim()}` ? (
                      <IconStop />
                    ) : (
                      <IconVolume />
                    )}
                    Tester
                  </Button>
                </div>
              </div>
            </div>
          )}

          {settings.voiceEngine === 'openai-compat' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-line bg-panel-2 p-3.5">
                <p className="text-xs text-fg-2">
                  Connecte un serveur TTS local GPU/CPU compatible{' '}
                  <span className="font-mono text-fg">/v1/audio/speech</span> (Kokoro-FastAPI,
                  Qwen3-TTS, Chatterbox, Speaches…).
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Button
                    variant="ghost"
                    className="h-7 px-2.5 text-xs"
                    onClick={() =>
                      void app.updateSettings({
                        voiceCompatUrl: 'http://127.0.0.1:8880/v1',
                        voiceCompatModel: 'kokoro',
                        voiceCompatVoice: 'ff_siwis',
                      })
                    }
                  >
                    Pré-remplir Kokoro-FastAPI
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-7 px-2.5 text-xs"
                    onClick={() =>
                      void app.updateSettings({
                        voiceCompatUrl: 'http://127.0.0.1:8000/v1',
                        voiceCompatModel: 'speaches-ai/Kokoro-82M-v1.0-ONNX',
                        voiceCompatVoice: 'ff_siwis',
                      })
                    }
                  >
                    Pré-remplir Speaches / Local
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-fg">URL de base</label>
                  <input
                    type="text"
                    value={settings.voiceCompatUrl}
                    onChange={(e) => void app.updateSettings({ voiceCompatUrl: e.target.value })}
                    placeholder="http://127.0.0.1:8880/v1"
                    className={`${inputCls} font-mono text-xs`}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-fg">Modèle</label>
                  <input
                    type="text"
                    value={settings.voiceCompatModel}
                    onChange={(e) => void app.updateSettings({ voiceCompatModel: e.target.value })}
                    placeholder="kokoro"
                    className={`${inputCls} font-mono text-xs`}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-fg">Voix</label>
                  <input
                    type="text"
                    value={settings.voiceCompatVoice}
                    onChange={(e) => void app.updateSettings({ voiceCompatVoice: e.target.value })}
                    placeholder="ff_siwis"
                    className={`${inputCls} font-mono text-xs`}
                  />
                </div>
              </div>

              <ApiKeyRow
                label="Clé API optionnelle (si le serveur en exige une)"
                placeholder="Optionnel"
                hasKey={Boolean(status?.apiKeys?.openaiCompat)}
                onSave={(key) => voice.setApiKey('openai-compat', key)}
                onClear={() => voice.setApiKey('openai-compat', '')}
              />

              <div className="flex justify-end">
                <Button
                  variant="primary"
                  className="h-9 px-4 text-xs"
                  disabled={
                    settings.voiceCompatUrl.trim().length === 0 ||
                    settings.voiceCompatVoice.trim().length === 0
                  }
                  onClick={() =>
                    togglePreview(
                      `compat:${settings.voiceCompatVoice}`,
                      'Bonjour ! Voici un test de ton serveur TTS local.',
                      'openai-compat',
                    )
                  }
                >
                  {previewingVoiceId === `compat:${settings.voiceCompatVoice}` ? (
                    <IconStop />
                  ) : (
                    <IconVolume />
                  )}
                  Tester la voix
                </Button>
              </div>
            </div>
          )}

          {settings.voiceEngine === 'piper' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-panel-2 p-4">
                <div>
                  <div className="text-sm font-medium text-fg">
                    Piper TTS (synthèse vocale neurale légère)
                  </div>
                  <div className="text-xs text-fg-2">
                    {status?.piperInstalled
                      ? `Installé (${status.piperPath ?? 'local'})`
                      : 'Non installé — installe le binaire Piper pour utiliser ces voix.'}
                  </div>
                </div>
                {status?.piperInstalled ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-ok/15 px-2.5 py-1 text-xs font-medium text-ok">
                    <IconCheck /> Prêt
                  </span>
                ) : (
                  <Button
                    variant="primary"
                    className="h-8 px-3 text-xs"
                    disabled={dlBusy(piperDl)}
                    data-testid="voice-install-piper"
                    onClick={() => void voice.download('piper-bin', 'piper')}
                  >
                    <IconDownload />
                    {dlLabel(piperDl, 'Installer Piper')}
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {(['all', 'fr', 'en'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setPiperFilter(lang)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      piperFilter === lang
                        ? 'bg-accent/15 text-accent'
                        : 'bg-panel-2 text-fg-2 hover:text-fg'
                    }`}
                  >
                    {lang === 'all' ? 'Toutes' : lang.toUpperCase()}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" data-testid="voice-list">
                {piperVoices.map((v) => {
                  const dl = downloads[`piper-voice:${v.id}`];
                  return (
                    <VoiceCard
                      key={v.id}
                      voice={v}
                      selected={settings.voiceId === v.id}
                      previewing={previewingVoiceId === v.id}
                      canPreview={Boolean(status?.piperInstalled && v.installed)}
                      previewDisabledReason="Installe Piper et télécharge cette voix pour l’écouter"
                      onSelect={() =>
                        void app.updateSettings({ voiceEngine: 'piper', voiceId: v.id })
                      }
                      onPreview={() => togglePreview(v.id, v.sampleText, 'piper')}
                      extraAction={
                        v.installed ? (
                          <button
                            type="button"
                            aria-label={`Supprimer ${v.name}`}
                            title="Supprimer le modèle local"
                            onClick={() => void voice.removeModel('piper-voice', v.id)}
                            className="flex size-7 items-center justify-center rounded-lg text-fg-2 transition hover:bg-danger/15 hover:text-danger"
                          >
                            <IconTrash />
                          </button>
                        ) : (
                          <Button
                            variant="ghost"
                            className="h-7 px-2.5 text-xs"
                            disabled={dlBusy(dl)}
                            onClick={() => void voice.download('piper-voice', v.id)}
                          >
                            <IconDownload />
                            {dlLabel(dl, 'Télécharger')}
                          </Button>
                        )
                      }
                    />
                  );
                })}
              </div>
            </div>
          )}

          {settings.voiceEngine === 'system' && (
            <div className="space-y-2">
              {systemVoices.length === 0 ? (
                <p className="text-xs text-fg-2">
                  Aucune voix système détectée dans cet environnement.
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Voix système"
                    value={settings.voiceId.startsWith('system:') ? settings.voiceId : ''}
                    onChange={(e) =>
                      void app.updateSettings({ voiceEngine: 'system', voiceId: e.target.value })
                    }
                    className={`${selectCls} min-w-[220px] flex-1`}
                  >
                    <option value="">Voix par défaut du système</option>
                    {systemVoices.map((sv) => (
                      <option key={sv.id} value={sv.id}>
                        {sv.name} ({sv.lang}){sv.natural ? ' — Naturelle' : ''}
                      </option>
                    ))}
                  </select>
                  {selectedSystemVoice?.natural && (
                    <span className="rounded-full bg-ok/15 px-2.5 py-1 text-xs font-medium text-ok">
                      Naturelle
                    </span>
                  )}
                  <Button
                    variant="ghost"
                    className="h-9 px-3 text-xs"
                    onClick={() =>
                      togglePreview(
                        settings.voiceId || 'system:default',
                        'Bonjour ! Voici la voix système sélectionnée.',
                        'system',
                      )
                    }
                  >
                    {previewingVoiceId === (settings.voiceId || 'system:default') ? (
                      <IconStop />
                    ) : (
                      <IconVolume />
                    )}
                    Tester
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Reconnaissance vocale (Whisper local) */}
      <section className="rounded-xl border border-line bg-panel p-5">
        <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
          <div>
            <h2 className="text-sm font-semibold">Reconnaissance vocale (Whisper local)</h2>
            <p className="text-xs text-fg-2">
              {status?.whisperInstalled
                ? `whisper.cpp installé (${status.whisperPath ?? 'local'})`
                : 'Requis pour parler directement en Chat vocal et dicter.'}
            </p>
          </div>
          {status?.whisperInstalled ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-ok/15 px-2.5 py-1 text-xs font-medium text-ok">
              <IconCheck /> Prêt
            </span>
          ) : (
            <Button
              variant="ghost"
              className="h-8 px-3 text-xs"
              disabled={dlBusy(whisperDl)}
              data-testid="voice-install-whisper"
              onClick={() => void voice.download('whisper-bin', 'whisper')}
            >
              <IconDownload />
              {dlLabel(whisperDl, 'Installer Whisper')}
            </Button>
          )}
        </div>

        <div className="mt-3 divide-y divide-line">
          {(status?.sttModels ?? []).map((m) => {
            const active = settings.voiceSttModel === m.id;
            const dl = downloads[`whisper-model:${m.id}`];
            return (
              <div
                key={m.id}
                className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{m.name}</span>
                    <span className="font-mono text-[11px] text-fg-2">{m.sizeMb} Mo</span>
                  </div>
                  <div className="text-xs text-fg-2">{m.description}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {m.installed ? (
                    <>
                      <Button
                        variant={active ? 'primary' : 'ghost'}
                        className="h-7 px-2.5 text-xs"
                        onClick={() =>
                          void app.updateSettings({ voiceSttModel: m.id as WhisperModelId })
                        }
                      >
                        {active ? 'Actif' : 'Utiliser'}
                      </Button>
                      <button
                        type="button"
                        aria-label={`Supprimer ${m.name}`}
                        onClick={() => void voice.removeModel('whisper-model', m.id)}
                        className="flex size-7 items-center justify-center rounded-lg text-fg-2 transition hover:bg-danger/15 hover:text-danger"
                      >
                        <IconTrash />
                      </button>
                    </>
                  ) : (
                    <Button
                      variant="ghost"
                      className="h-7 px-2.5 text-xs"
                      disabled={dlBusy(dl)}
                      onClick={() => void voice.download('whisper-model', m.id)}
                    >
                      <IconDownload />
                      {dlLabel(dl, 'Télécharger')}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Préférences Chat vocal */}
      <section className="rounded-xl border border-line bg-panel px-5">
        <div className="flex items-center justify-between gap-6 border-b border-line py-4">
          <div>
            <div className="text-sm font-medium">Vitesse de parole</div>
            <div className="text-xs text-fg-2">{settings.voiceSpeed.toFixed(2)}×</div>
          </div>
          <input
            type="range"
            min={0.6}
            max={1.6}
            step={0.05}
            aria-label="Vitesse de parole"
            value={settings.voiceSpeed}
            onChange={(e) => void app.updateSettings({ voiceSpeed: Number(e.target.value) })}
            className="w-40 accent-[var(--accent)]"
          />
        </div>

        <div className="flex items-center justify-between gap-6 border-b border-line py-4">
          <div>
            <div className="text-sm font-medium">Mode du microphone en Chat vocal</div>
            <div className="text-xs text-fg-2">
              Mains-libres détecte automatiquement quand tu parles ; Appuyer pour parler utilise la
              barre Espace ou le bouton micro.
            </div>
          </div>
          <select
            aria-label="Mode du microphone"
            value={settings.voiceInputMode}
            onChange={(e) =>
              void app.updateSettings({ voiceInputMode: e.target.value as VoiceInputMode })
            }
            className={selectCls}
          >
            <option value="vad">Mains-libres (VAD)</option>
            <option value="ptt">Appuyer pour parler (PTT)</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-6 border-b border-line py-4">
          <div>
            <div className="text-sm font-medium">Langue de transcription</div>
            <div className="text-xs text-fg-2">
              Forcer le français améliore la précision et la vitesse.
            </div>
          </div>
          <select
            aria-label="Langue de transcription"
            value={settings.voiceLanguage}
            onChange={(e) =>
              void app.updateSettings({ voiceLanguage: e.target.value as VoiceLanguage })
            }
            className={selectCls}
          >
            <option value="fr">Français</option>
            <option value="en">Anglais</option>
            <option value="auto">Détection automatique</option>
          </select>
        </div>

        <div className="flex items-center justify-between gap-6 border-b border-line py-4">
          <div>
            <div className="text-sm font-medium">Microphone</div>
            <div className="text-xs text-fg-2">Périphérique d’entrée audio utilisé par Lumio.</div>
          </div>
          <select
            aria-label="Microphone"
            value={settings.voiceMicDeviceId}
            onChange={(e) => void app.updateSettings({ voiceMicDeviceId: e.target.value })}
            className={`${selectCls} max-w-[240px]`}
          >
            <option value="">Micro par défaut du système</option>
            {mics.map((m) => (
              <option key={m.deviceId} value={m.deviceId}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center justify-between gap-6 border-b border-line py-4">
          <div>
            <div className="text-sm font-medium">Lire automatiquement les réponses du Chat</div>
            <div className="text-xs text-fg-2">
              Lit à voix haute les réponses de Lumio même hors du mode Chat vocal.
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Lire automatiquement les réponses"
            checked={settings.voiceAutoSpeak}
            onChange={(e) => void app.updateSettings({ voiceAutoSpeak: e.target.checked })}
            className="size-4 accent-[var(--accent)]"
          />
        </div>

        <div className="flex items-center justify-between gap-6 py-4">
          <div>
            <div className="text-sm font-medium">Style oral concis en Chat vocal</div>
            <div className="text-xs text-fg-2">
              Demande à Lumio des réponses plus naturelles et directes lorsque tu lui parles.
            </div>
          </div>
          <input
            type="checkbox"
            aria-label="Style oral concis"
            checked={settings.voiceConcisePrompt}
            onChange={(e) => void app.updateSettings({ voiceConcisePrompt: e.target.checked })}
            className="size-4 accent-[var(--accent)]"
          />
        </div>
      </section>
    </div>
  );
}
