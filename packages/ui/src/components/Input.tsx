import type { InputHTMLAttributes } from 'react';
import { cn } from '../cn';

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-9 w-full rounded-[10px] border border-line/90 bg-panel-2/90 px-3 text-[13px] text-fg transition max-md:min-h-11 max-md:text-base',
        'placeholder:text-fg-muted hover:border-line-strong focus-visible:border-accent focus-visible:bg-panel-2 focus-visible:outline-none',
        'focus-visible:ring-2 focus-visible:ring-accent/20',
        className,
      )}
      {...rest}
    />
  );
}
