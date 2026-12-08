import type {
  VoiceDownloadProgress,
  VoiceEngine,
  VoiceInputMode,
  VoiceLanguage,
  WhisperModelId,
} from '@lumio/protocol';
import { Button } from '@lumio/ui';
import { useEffect } from 'react';
import { useChat, useRuntime, useVoice } from '../chat/runtime';
import { IconCheck, IconDownload, IconStop, IconTrash, IconVolume } from '../shell/icons';

const selectCls = 'h-9 rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg';

/** Réglages Voix : catalogue de voix locales Piper + voix système, vitesse, micro et Whisper STT. */
/** Téléchargement réellement en cours (une erreur laisse l'entrée affichée mais permet de réessayer). */
const dlBusy = (dl: VoiceDownloadProgress | undefined): boolean =>
  dl !== undefined && dl.status !== 'error';

const dlLabel = (dl: VoiceDownloadProgress | undefined, idle: string): string => {
  if (!dl) return idle;
  if (dl.status === 'error') return 'Réessayer';
  if (dl.status === 'extracting') return 'Installation…';
  return `${dl.percent} %`;
};

export function VoiceSettingsSection() {
  const { app, voice } = useRuntime();
  const settings = useChat((s) => s.settings);
  const status = useVoice((s) => s.status);
  const systemVoices = useVoice((s) => s.systemVoices);
  const mics = useVoice((s) => s.mics);
  const downloads = useVoice((s) => s.downloads);
  const phase = useVoice((s) => s.phase);
  const error = useVoice((s) => s.error);

  useEffect(() => {
    void voice.refreshStatus();
    voice.refreshSystemVoices();
    void voice.refreshMics();
  }, [voice]);

  const piperDl = downloads['piper-bin:piper'];
  const whisperDl = downloads['whisper-bin:whisper'];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold">Voix et Chat vocal</h1>
        <p className="mt-1 text-xs leading-relaxed text-fg-2">
          100 % local et gratuit : synthèse neurale Piper (plusieurs voix FR/EN) et transcription
          locale Whisper, sans aucune clé API ni envoi vers le cloud.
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

      {/* Moteurs locaux */}
      <section className="rounded-xl border border-line bg-panel p-5">
        <h2 className="text-sm font-semibold">Moteurs locaux (gratuits)</h2>
        <div className="mt-3 divide-y divide-line">
          <div className="flex items-center justify-between gap-4 py-3 first:pt-0">
            <div>
              <div className="text-sm font-medium">Piper TTS (synthèse vocale neurale)</div>
              <div className="text-xs text-fg-2">
                {status?.piperInstalled
                  ? `Installé (${status.piperPath ?? 'local'})`
                  : 'Non installé — utilise les voix système en attendant.'}
              </div>
            </div>
            {status?.piperInstalled ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-ok/15 px-2.5 py-1 text-xs font-medium text-ok">
                <IconCheck /> Prêt
              </span>
            ) : (
              <Button
                variant="ghost"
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

          <div className="flex items-center justify-between gap-4 py-3 last:pb-0">
            <div>
              <div className="text-sm font-medium">whisper.cpp (reconnaissance vocale micro)</div>
              <div className="text-xs text-fg-2">
                {status?.whisperInstalled
                  ? `Installé (${status.whisperPath ?? 'local'})`
                  : 'Requis pour parler directement en Chat vocal et dicter.'}
              </div>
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
        </div>
      </section>

      {/* Catalogue des voix */}
      <section className="rounded-xl border border-line bg-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Voix de Lumio</h2>
            <p className="text-xs text-fg-2">
              Choisis une voix neurale locale Piper ou une voix système de ton ordinateur.
            </p>
          </div>
          <select
            aria-label="Moteur de voix"
            data-testid="voice-engine-select"
            value={settings.voiceEngine}
            onChange={(e) =>
              void app.updateSettings({ voiceEngine: e.target.value as VoiceEngine })
            }
            className={selectCls}
          >
            <option value="piper">Piper (voix neurales locales)</option>
            <option value="system">Voix système (OS)</option>
          </select>
        </div>

        {settings.voiceEngine === 'piper' ? (
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2" data-testid="voice-list">
            {(status?.voices ?? []).map((v) => {
              const selected = settings.voiceId === v.id;
              const dl = downloads[`piper-voice:${v.id}`];
              return (
                <div
                  key={v.id}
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
                        {v.locale} · {v.sizeMb} Mo
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-fg-2">{v.description}</p>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant={selected ? 'primary' : 'ghost'}
                        className="h-7 px-2.5 text-xs"
                        onClick={() => void app.updateSettings({ voiceId: v.id })}
                      >
                        {selected ? 'Active' : 'Choisir'}
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        aria-label={`Écouter ${v.name}`}
                        onClick={() =>
                          phase === 'speaking'
                            ? voice.stopSpeaking()
                            : voice.previewVoice(v.id, v.sampleText)
                        }
                      >
                        {phase === 'speaking' ? <IconStop /> : <IconVolume />}
                      </Button>
                    </div>

                    {v.installed ? (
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
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="mt-4 space-y-2">
            {systemVoices.length === 0 ? (
              <p className="text-xs text-fg-2">
                Aucune voix système détectée dans cet environnement.
              </p>
            ) : (
              <div className="flex items-center gap-2">
                <select
                  aria-label="Voix système"
                  value={settings.voiceId.startsWith('system:') ? settings.voiceId : ''}
                  onChange={(e) => void app.updateSettings({ voiceId: e.target.value })}
                  className={`${selectCls} flex-1`}
                >
                  <option value="">Voix par défaut du système</option>
                  {systemVoices.map((sv) => (
                    <option key={sv.id} value={sv.id}>
                      {sv.name} ({sv.lang})
                    </option>
                  ))}
                </select>
                <Button
                  variant="ghost"
                  className="h-9 px-3 text-xs"
                  onClick={() => voice.previewVoice(settings.voiceId)}
                >
                  <IconVolume /> Tester
                </Button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Modèles Whisper locaux */}
      <section className="rounded-xl border border-line bg-panel p-5">
        <h2 className="text-sm font-semibold">Modèles de reconnaissance vocale (Whisper local)</h2>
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
