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
    <div className="flex min-h-full flex-col items-center justify-center gap-2.5 px-6 py-5 text-center">
      <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-line-strong/80 bg-panel text-accent shadow-[var(--shadow-card)] [&_svg]:size-5">
        {icon}
      </div>
      <h2 className="mt-0.5 font-display text-lg font-bold tracking-[-0.02em] text-fg">{title}</h2>
      <p className="max-w-md text-[13px] leading-relaxed text-fg-2">{text}</p>
      {action && <div className="mt-1.5">{action}</div>}
    </div>
  );
}
