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
        'group relative flex items-center rounded-[10px] text-left text-[13px] transition-all duration-150',
        compact ? 'size-9.5 justify-center' : 'h-8.5 w-full gap-2.5 px-2.5',
        active
          ? 'bg-accent/14 font-medium text-fg ring-1 ring-inset ring-accent/25'
          : 'text-fg-2 hover:bg-panel-3/65 hover:text-fg',
        soon && 'cursor-not-allowed opacity-45 hover:bg-transparent hover:text-fg-2',
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden
        className={cn(
          'flex shrink-0 items-center justify-center transition-colors',
          compact ? 'size-5 [&_svg]:size-[18px]' : 'size-4 [&_svg]:size-[15px]',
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
