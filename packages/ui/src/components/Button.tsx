import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../cn';

export type ButtonVariant = 'primary' | 'ghost' | 'send';

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-accent-btn text-ink hover:brightness-110 shadow-accent',
  ghost: 'bg-transparent text-fg border border-line hover:bg-panel-3',
  // Le dégradé violet→bleu n'est autorisé que sur le logo et les boutons d'envoi.
  send: 'bg-brand text-ink hover:brightness-110 shadow-halo',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

export function Button({ variant = 'primary', className, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex h-9 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium transition',
        'disabled:cursor-not-allowed disabled:opacity-40',
        variants[variant],
        className,
      )}
      {...rest}
    />
  );
}
