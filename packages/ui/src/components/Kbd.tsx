import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

export function Kbd({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        'inline-flex min-w-5 items-center justify-center rounded border border-line bg-panel-3 px-1.5 font-mono text-[11px] text-fg-2',
        className,
      )}
      {...rest}
    />
  );
}
