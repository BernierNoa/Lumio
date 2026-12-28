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
    <div className="flex min-h-full flex-col items-center justify-center gap-3 px-8 py-10 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl border border-line-strong/80 bg-panel text-accent shadow-[var(--shadow-card)] [&_svg]:size-5">
        {icon}
      </div>
      <h2 className="mt-1 text-base font-semibold tracking-tight text-fg">{title}</h2>
      <p className="max-w-md text-[13px] leading-relaxed text-fg-2">{text}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
