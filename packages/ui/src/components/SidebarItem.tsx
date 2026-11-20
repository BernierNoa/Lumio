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
        'flex h-9 w-full items-center gap-3 rounded-lg px-3 text-left text-sm transition',
        active
          ? 'bg-panel-3 text-fg shadow-[inset_2px_0_0_var(--accent)]'
          : 'text-fg-2 hover:bg-panel-3 hover:text-fg',
        soon && 'cursor-not-allowed opacity-50 hover:bg-transparent hover:text-fg-2',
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
      {soon && (
        <span className="rounded bg-panel-3 px-1.5 py-0.5 text-[10px] text-fg-2">bientôt</span>
      )}
    </button>
  );
}
