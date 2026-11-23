import type { InputHTMLAttributes } from 'react';
import { cn } from '../cn';

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-9 w-full rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg transition',
        'placeholder:text-fg-2/80 hover:border-line-strong focus-visible:border-accent focus-visible:outline-none',
        'focus-visible:ring-2 focus-visible:ring-accent/25',
        className,
      )}
      {...rest}
    />
  );
}
