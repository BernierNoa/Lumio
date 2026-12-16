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
        'relative flex items-center rounded-lg text-left text-[13px] transition-colors duration-150',
        compact ? 'size-9 justify-center' : 'h-8.5 w-full gap-2.5 px-2.5',
        active
          ? `bg-accent/12 font-medium text-fg before:absolute before:top-1.5 before:bottom-1.5 before:w-[2.5px] before:rounded-r-full before:bg-accent ${compact ? 'before:-left-2' : 'before:-left-2'}`
          : 'text-fg-2 hover:bg-panel-3/70 hover:text-fg',
        soon && 'cursor-not-allowed opacity-45 hover:bg-transparent hover:text-fg-2',
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden
        className={cn(
          'flex shrink-0 items-center justify-center transition-colors',
          compact ? 'size-5 [&_svg]:size-[17px]' : 'size-4 [&_svg]:size-[15px]',
          active ? 'text-accent' : 'text-fg-2 group-hover:text-fg',
        )}
      >
        {icon}
      </span>
      <span className={compact ? 'sr-only' : 'flex-1 truncate'}>{label}</span>
      {soon && <span className="sr-only">(bientôt disponible)</span>}
    </button>
  );
}
