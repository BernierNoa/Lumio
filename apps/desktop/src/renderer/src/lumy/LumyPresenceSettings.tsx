import type { LumyPresenceSettings as LumyPresencePrefs, LumySpeechImportance } from '@lumio/protocol';
import { Input, Select } from '@lumio/ui';
import { useState } from 'react';
import { Field, Toggle } from '../agents/AgentsView';
import { useChat, useRuntime } from '../chat/runtime';

const IMPORTANCE_OPTIONS: Array<{ value: LumySpeechImportance; label: string }> = [
  { value: 'high', label: 'Validations et échecs seulement' },
  { value: 'medium', label: 'Aussi les missions et sessions terminées' },
  { value: 'low', label: 'Tout, y compris les routines' },
];

const CLOCK_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Réglages Présence & voix : orbe flottante, parole spontanée, importance et heures de silence. */
export function LumyPresenceSettings() {
  const { app } = useRuntime();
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
        </div>
      )}
    </>
  );
}
