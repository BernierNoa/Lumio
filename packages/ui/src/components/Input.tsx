import type { InputHTMLAttributes } from 'react';
import { cn } from '../cn';

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-9 w-full rounded-lg border border-line bg-panel-2 px-3 text-sm text-fg',
        'placeholder:text-fg-2 focus-visible:border-accent',
        className,
      )}
      {...rest}
    />
  );
}
