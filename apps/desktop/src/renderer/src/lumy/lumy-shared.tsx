import { Input } from '@lumio/ui';
import { parseCron } from '@lumio/protocol';
import { useState, type ReactNode } from 'react';
import { describeCron } from '../agents/agents-controller';

export const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'accent';

const TONE_CLS: Record<Tone, string> = {
  neutral: 'border-line bg-panel-2 text-fg-2',
  ok: 'border-ok/35 bg-ok/10 text-ok',
  warn: 'border-warn/40 bg-warn/10 text-warn',
  danger: 'border-danger/40 bg-danger/10 text-danger',
  accent: 'border-accent/35 bg-accent/10 text-accent',
};

export const DOT_CLS: Record<'neutral' | 'ok' | 'warn' | 'danger', string> = {
  neutral: 'bg-fg-muted',
  ok: 'bg-ok',
  warn: 'bg-warn',
  danger: 'bg-danger',
};

export function Badge({
  tone = 'neutral',
  children,
  testId,
}: {
  tone?: Tone;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <span
      data-testid={testId}
      className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-px text-[11px] font-medium ${TONE_CLS[tone]}`}
    >
      {children}
    </span>
  );
}

export function LumySwitch({
  checked,
  onChange,
  label,
  hint,
  ariaLabel,
  disabled,
  testId,
  compact,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  hint?: string;
  ariaLabel?: string;
  disabled?: boolean;
  testId?: string;
  compact?: boolean;
}) {
  const track = (
    <span
      aria-hidden
      className={`relative inline-flex h-5.5 w-10 shrink-0 items-center rounded-full border transition-colors ${
        checked ? 'border-accent bg-accent' : 'border-line bg-panel-3'
      }`}
    >
      <span
        className={`size-4.5 rounded-full bg-bg shadow-xs transition-transform ${
          checked ? 'translate-x-4.5' : 'translate-x-0.5'
        }`}
      />
    </span>
  );

  if (compact || (!label && !hint)) {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel ?? label}
        data-testid={testId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="group inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {track}
        {label && (
          <span className="text-xs font-medium text-fg-2 transition-colors group-hover:text-fg">
            {label}
          </span>
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      data-testid={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-panel-2/60 px-3.5 py-2.5 text-left transition-colors hover:bg-panel-3/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className="min-w-0 flex-1">
        {label && <span className="block text-sm font-medium text-fg">{label}</span>}
        {hint && <span className="mt-0.5 block text-xs text-fg-2">{hint}</span>}
      </span>
      {track}
    </button>
  );
}

export function Section({
  title,
  hint,
  count,
  action,
  children,
}: {
  title: string;
  hint?: string;
  count?: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-3 max-sm:flex-col max-sm:items-stretch">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-fg">
            {title}
            {count !== undefined && count > 0 && (
              <span className="inline-flex items-center rounded-full border border-accent/25 bg-accent/12 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-accent">
                {count}
              </span>
            )}
          </h2>
          {hint && <p className="mt-0.5 text-xs text-fg-2">{hint}</p>}
        </div>
        {action && <div className="shrink-0 max-sm:self-start">{action}</div>}
      </div>
      {children}
    </section>
  );
}

export function EmptyState({
  children,
  compact,
}: {
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <p
      className={`rounded-xl border border-dashed border-line bg-panel/40 text-center text-fg-2 ${
        compact ? 'px-3 py-3 text-xs' : 'px-4 py-6 text-sm'
      }`}
    >
      {children}
    </p>
  );
}

export function Pill({
  active,
  onClick,
  children,
  testId,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className={`cursor-pointer whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium transition-[color,background-color,border-color,transform] active:scale-[0.98] max-md:min-h-9 max-md:px-3.5 max-md:text-[13px] ${
        active
          ? 'border-accent bg-accent/15 text-accent'
          : 'border-line text-fg-2 hover:border-line-strong hover:text-fg'
      }`}
    >
      {children}
    </button>
  );
}

export function fmtDateTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
}

/** « il y a 5 min », « dans 2 h »… relatif à `now`. */
export function fmtRelative(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '—';
  const diff = ts - now;
  const abs = Math.abs(diff);
  const unit =
    abs < 60_000
      ? 'à l’instant'
      : abs < 3_600_000
        ? `${Math.round(abs / 60_000)} min`
        : abs < 86_400_000
          ? `${Math.round(abs / 3_600_000)} h`
          : `${Math.round(abs / 86_400_000)} j`;
  if (abs < 60_000) return unit;
  return diff < 0 ? `il y a ${unit}` : `dans ${unit}`;
}

export interface CronPreset {
  label: string;
  cron: string;
}

export const ROUTINE_PRESETS: readonly CronPreset[] = [
  { label: 'Chaque matin (8 h)', cron: '0 8 * * *' },
  { label: 'Jours ouvrés (9 h)', cron: '0 9 * * 1-5' },
  { label: 'Chaque soir (19 h)', cron: '0 19 * * *' },
  { label: 'Chaque lundi (9 h)', cron: '0 9 * * 1' },
  { label: 'Toutes les heures', cron: '0 * * * *' },
];

export const HEARTBEAT_PRESETS: readonly CronPreset[] = [
  { label: 'Tous les matins 8 h', cron: '0 8 * * *' },
  { label: 'Matin & soir', cron: '0 8,19 * * *' },
  { label: 'Toutes les 2 h', cron: '0 */2 * * *' },
  { label: 'Lundi 9 h', cron: '0 9 * * 1' },
];

const ALL_PRESETS = [...ROUTINE_PRESETS, ...HEARTBEAT_PRESETS];

/** Description lisible d'une planification (libellé de préréglage, sinon `describeCron`). */
export function describeSchedule(expr: string): string {
  const preset = ALL_PRESETS.find((p) => p.cron === expr.trim());
  if (preset) return preset.label[0]!.toLowerCase() + preset.label.slice(1);
  return describeCron(expr);
}

/** Sélecteur de planification : préréglages cliquables, cron personnalisé et aperçu en clair. */
export function CronPicker({
  value,
  onChange,
  presets = ROUTINE_PRESETS,
  testId,
}: {
  value: string;
  onChange: (cron: string) => void;
  presets?: readonly CronPreset[];
  testId?: string;
}) {
  const matched = presets.some((p) => p.cron === value.trim());
  const [custom, setCustom] = useState(() => !matched && value.trim() !== '');
  const valid = value.trim() !== '' && parseCron(value) !== null;
  return (
    <div className="space-y-2">
      <div
        className="flex flex-wrap gap-1.5"
        role="group"
        aria-label="Préréglages de planification"
      >
        {presets.map((p) => (
          <Pill
            key={p.cron}
            active={!custom && value.trim() === p.cron}
            onClick={() => {
              setCustom(false);
              onChange(p.cron);
            }}
          >
            {p.label}
          </Pill>
        ))}
        <Pill active={custom} onClick={() => setCustom(true)}>
          Personnalisé
        </Pill>
      </div>
      {custom && (
        <Input
          value={value}
          placeholder="min heure jour mois jour-semaine, ex. 30 9 * * 1-5"
          aria-label="Expression cron"
          data-testid={testId}
          className={`font-mono ${value.trim() && !valid ? 'border-danger' : ''}`}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      <p className={`text-xs ${value.trim() && !valid ? 'text-danger' : 'text-fg-2'}`}>
        {!value.trim()
          ? 'Choisis une fréquence.'
          : valid
            ? `Exécution ${describeSchedule(value)}`
            : 'Expression cron invalide (5 champs : min heure jour mois jour-semaine).'}
      </p>
    </div>
  );
}
