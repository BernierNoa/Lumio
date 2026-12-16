import type { ComponentPropsWithRef } from 'react';
import { cn } from '../cn';

export type ButtonVariant = 'primary' | 'ghost' | 'send' | 'danger';
export type ButtonSize = 'sm' | 'md';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-accent-btn text-ink shadow-xs hover:brightness-110',
  ghost:
    'bg-transparent text-fg border border-line/80 hover:bg-panel-3/90 hover:border-line-strong active:bg-panel-3',
  danger:
    'bg-transparent text-danger border border-danger/35 hover:bg-danger/10 hover:border-danger/65',
  // Le dégradé violet→bleu n'est autorisé que sur le logo et les boutons d'envoi.
  send: 'bg-brand text-ink hover:brightness-110 shadow-halo',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'h-7.5 px-2.5 text-xs',
  md: 'h-9 px-3.5 text-sm',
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
        'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition duration-150',
        'active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100',
        sizes[size],
        variants[variant],
        className,
      )}
      {...rest}
    />
  );
}
