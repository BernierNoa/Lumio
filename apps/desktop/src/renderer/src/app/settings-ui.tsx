import type { ReactNode } from 'react';

export function Row({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-6 border-b border-line/70 py-3.5 last:border-0 max-md:flex-col max-md:gap-2.5">
      <div className="min-w-0">
        <div className="text-sm font-medium text-fg">{title}</div>
        {hint && <div className="mt-0.5 max-w-md text-xs leading-relaxed text-fg-2">{hint}</div>}
      </div>
      <div className="shrink-0 max-md:w-full">{children}</div>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  testId,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  testId: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative shrink-0 h-6 w-11 max-md:h-7 max-md:w-12 max-md:before:absolute max-md:before:-inset-2.5 max-md:before:content-[''] rounded-full border transition disabled:opacity-50 ${checked ? 'border-accent bg-accent-btn' : 'border-line bg-panel-3'}`}
    >
      <span
        className={`absolute top-0.5 max-md:top-1 size-4.5 rounded-full transition-all ${checked ? 'left-[22px] max-md:left-[26px] bg-ink' : 'left-0.5 bg-fg-2'}`}
      />
    </button>
  );
}
