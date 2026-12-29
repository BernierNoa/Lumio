import type { LumyPresenceSettings as LumyPresencePrefs, LumySpeechImportance } from '@lumio/protocol';
import { Input, Select } from '@lumio/ui';
import { useState } from 'react';
import { Field, Toggle } from '../agents/AgentsView';
import { useChat, useRuntime, useVoice } from '../chat/runtime';

const IMPORTANCE_OPTIONS: Array<{ value: LumySpeechImportance; label: string }> = [
  { value: 'high', label: 'Validations et échecs seulement' },
  { value: 'medium', label: 'Aussi les missions et sessions terminées' },
  { value: 'low', label: 'Tout, y compris les routines' },
];

const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Réglages Présence & voix : orbe flottante, parole spontanée, importance et heures de silence. */
export function LumyPresenceSettings() {
  const { app, voice } = useRuntime();
  const wakeEnabled = useVoice((s) => s.wakeEnabled);
  const wakeError = useVoice((s) => s.wakeError);
  const wakeReady = useVoice((s) => s.status === null || voice.canWake);
  const settings = useChat((s) => s.settings);
  const presence = settings.lumyPresence;
  const [start, setStart] = useState(presence.quietStart);
  const [end, setEnd] = useState(presence.quietEnd);

  const save = (patch: Partial<LumyPresencePrefs>) => {
    void app.updateSettings({ lumyPresence: { ...presence, ...patch } });
  };

  const saveClock = (key: 'quietStart' | 'quietEnd', raw: string, setDraft: (v: string) => void) => {
    setDraft(raw);
    if (!CLOCK_RE.test(raw)) return;
    save(key === 'quietStart' ? { quietStart: raw } : { quietEnd: raw });
  };

  return (
    <>
      <Toggle
        checked={presence.floatingOrb}
        testId="lumy-presence-floating-orb"
        label="Orbe flottante"
        hint="Parle à Lumy depuis n’importe quel écran. Elle reste visible tant que le micro est ouvert."
        onChange={(v) => save({ floatingOrb: v })}
      />
      <Toggle
        checked={wakeEnabled}
        testId="lumy-presence-wake-word"
        label="Mot d’éveil « Hey Lumy »"
        hint="Sur cet appareil seulement. Le micro reste ouvert tant que Lumio tourne : ce qu’il entend est transcrit par la machine où tourne Lumio, puis oublié si tu ne t’adresses pas à Lumy."
        onChange={(v) => voice.setWakeEnabled(v)}
      />
      {wakeEnabled && (wakeError !== null || !wakeReady) && (
        <p role="alert" className="text-xs text-warn">
          {wakeError ??
            'Télécharge d’abord un modèle de transcription dans Réglages → Voix : Lumy ne peut pas encore t’entendre.'}
        </p>
      )}
      <Toggle
        checked={presence.speech}
        testId="lumy-presence-speech"
        label="Parole spontanée"
        hint="Lumy t’annonce à voix haute ce qui mérite ton attention."
        onChange={(v) => save({ speech: v })}
      />
      {presence.speech && (
        <div className="space-y-4" data-testid="lumy-presence-speech-options">
          <Field label="Lumy parle pour">
            <Select
              ariaLabel="Lumy parle pour"
              testId="lumy-presence-importance"
              value={presence.minImportance}
              options={IMPORTANCE_OPTIONS}
              className="w-full justify-between"
              onChange={(v) => save({ minImportance: v as LumySpeechImportance })}
            />
          </Field>
          <Toggle
            checked={presence.quietHours}
            testId="lumy-presence-quiet-hours"
            label="Heures de silence"
            hint="Aucune annonce vocale pendant cette plage. Les notifications continuent d’arriver."
            onChange={(v) => save({ quietHours: v })}
          />
          {presence.quietHours && (
            <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
              <Field label="Début" hint="heure locale">
                <Input
                  type="time"
                  aria-label="Début des heures de silence"
                  data-testid="lumy-presence-quiet-start"
                  value={start}
                  onChange={(e) => saveClock('quietStart', e.target.value, setStart)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                />
              </Field>
              <Field label="Fin" hint="heure locale">
                <Input
                  type="time"
                  aria-label="Fin des heures de silence"
                  data-testid="lumy-presence-quiet-end"
                  value={end}
                  onChange={(e) => saveClock('quietEnd', e.target.value, setEnd)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                />
              </Field>
            </div>
          )}
          <Toggle
            checked={presence.autoListen}
            testId="lumy-presence-auto-listen"
            label="Ouvrir le micro après une question"
            hint="Le micro s’ouvre seul quelques secondes pour ton oui ou ton non. Sinon, clique sur l’orbe pour répondre."
            onChange={(v) => save({ autoListen: v })}
          />
        </div>
      )}
      <div role="group" aria-label="Ce que Lumy surveille" className="space-y-4">
        <p className="text-sm font-medium text-fg">Ce que Lumy surveille</p>
        <Toggle
          checked={presence.watchSessions}
          testId="lumy-presence-watch-sessions"
          label="Sessions de code"
          hint="Fin d’un long tour, erreur ou permission qui attend."
          onChange={(v) => save({ watchSessions: v })}
        />
        <Toggle
          checked={presence.watchCi}
          testId="lumy-presence-watch-ci"
          label="CI des pull requests"
          hint="Vérifie toutes les 5 minutes les PR du Kanban et propose de corriger un échec."
          onChange={(v) => save({ watchCi: v })}
        />
        <Toggle
          checked={presence.watchQuota}
          testId="lumy-presence-watch-quota"
          label="Quotas"
          hint="Prévient quand une limite d’abonnement est presque atteinte."
          onChange={(v) => save({ watchQuota: v })}
        />
      </div>
    </>
  );
}
