import type { HTMLAttributes } from 'react';
import { cn } from '../cn';

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-[var(--radius-card)] border border-line/80 bg-panel p-4 shadow-[var(--shadow-card)]',
        className,
      )}
      {...rest}
    />
  );
}
