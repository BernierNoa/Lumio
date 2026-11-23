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
    <div className="flex h-full flex-col items-center justify-center gap-3 px-8 pb-10 text-center">
      <div className="flex size-14 items-center justify-center rounded-2xl border border-line-strong bg-panel text-accent shadow-accent [&_svg]:size-6">
        {icon}
      </div>
      <h2 className="text-lg font-semibold tracking-tight text-fg">{title}</h2>
      <p className="max-w-sm text-sm leading-relaxed text-fg-2">{text}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
