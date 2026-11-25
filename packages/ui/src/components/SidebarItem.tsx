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
  /** Rail d'icônes : libellé masqué visuellement (toujours lu par les lecteurs d'écran). */
  compact?: boolean;
}

export function SidebarItem({
  icon,
  label,
  active,
  soon,
  compact,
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
        'relative flex items-center rounded-lg text-left text-sm transition duration-150',
        compact ? 'size-10 justify-center' : 'h-9 w-full gap-3 px-3',
        active
          ? `bg-panel-3 font-medium text-fg before:absolute before:top-2 before:bottom-2 before:w-[3px] before:rounded-r-full before:bg-accent ${compact ? 'before:-left-2' : 'before:-left-3'}`
          : 'text-fg-2 hover:bg-panel-3/70 hover:text-fg',
        soon && 'cursor-not-allowed opacity-45 hover:bg-transparent hover:text-fg-2',
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden
        className={cn(
          'flex items-center justify-center',
          compact ? 'size-5 [&_svg]:size-[18px]' : 'size-4',
          active && 'text-accent',
        )}
      >
        {icon}
      </span>
      <span className={compact ? 'sr-only' : 'flex-1 truncate'}>{label}</span>
      {soon && <span className="sr-only">(bientôt disponible)</span>}
    </button>
  );
}
