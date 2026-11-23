import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../cn';

export interface SidebarItemProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  icon?: ReactNode;
  label: string;
  active?: boolean;
  /** Fonctionnalité pas encore disponible : grisée, non cliquable. */
  soon?: boolean;
}

export function SidebarItem({
  icon,
  label,
  active,
  soon,
  className,
  type = 'button',
  ...rest
}: SidebarItemProps) {
  return (
    <button
      type={type}
      disabled={soon || rest.disabled}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'relative flex h-9 w-full items-center gap-3 rounded-lg px-3 text-left text-sm transition duration-150',
        active
          ? 'bg-panel-3 font-medium text-fg before:absolute before:top-2 before:bottom-2 before:-left-3 before:w-[3px] before:rounded-r-full before:bg-accent'
          : 'text-fg-2 hover:bg-panel-3/70 hover:text-fg',
        soon && 'cursor-not-allowed opacity-45 hover:bg-transparent hover:text-fg-2',
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden
        className={cn('flex size-4 items-center justify-center', active && 'text-accent')}
      >
        {icon}
      </span>
      <span className="flex-1 truncate">{label}</span>
      {soon && <span className="sr-only">(bientôt disponible)</span>}
    </button>
  );
}
