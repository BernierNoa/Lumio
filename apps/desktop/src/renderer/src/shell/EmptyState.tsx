import type { ReactNode } from 'react';

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-3 px-8 py-6 text-center">
      <div className="relative flex size-13 items-center justify-center rounded-2xl border border-line-strong/80 bg-panel text-accent shadow-[var(--shadow-card)] [&_svg]:size-5">
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 rounded-2xl bg-accent/15 blur-xl"
        />
        {icon}
      </div>
      <h2 className="mt-1 text-base font-semibold tracking-tight text-fg">{title}</h2>
      <p className="max-w-md text-sm leading-relaxed text-fg-2">{text}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
