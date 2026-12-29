import type { ComponentPropsWithRef } from 'react';
import { cn } from '../cn';

export type ButtonVariant = 'primary' | 'ghost' | 'send' | 'danger';
export type ButtonSize = 'sm' | 'md';

const variants: Record<ButtonVariant, string> = {
  primary:
    'bg-accent-btn text-ink shadow-[0_1px_0_rgb(255_255_255/0.22)_inset,0_2px_6px_-2px_rgb(0_0_0/0.45)] hover:brightness-108',
  ghost:
    'bg-panel-2/50 text-fg border border-line/90 hover:bg-panel-3 hover:border-line-strong active:bg-panel-3',
  danger:
    'bg-danger/8 text-danger border border-danger/35 hover:bg-danger/15 hover:border-danger/60',
  send: 'bg-brand text-ink shadow-halo hover:brightness-108',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'h-7.5 px-2.5 text-xs max-md:min-h-9',
  md: 'h-9 px-3.5 text-[13px] max-md:min-h-10',
};

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-[10px] font-medium whitespace-nowrap transition duration-150',
        'active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100',
        sizes[size],
        variants[variant],
        className,
      )}
      {...rest}
    />
  );
}
