import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

export function Kbd({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-[6px] border border-line-strong/80 bg-panel-2 px-1.5 font-mono text-[10px] font-medium text-fg-2 shadow-[0_1px_0_var(--color-line-strong)]',
        className,
      )}
      {...rest}
    />
  );
}
