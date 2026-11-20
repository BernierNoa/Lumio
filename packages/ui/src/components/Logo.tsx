import { cn } from '../cn';

/** Logo Lumio — un des deux seuls endroits où le dégradé de marque est autorisé. */
export function Logo({ className, size = 24 }: { className?: string; size?: number }) {
  return (
    <span className={cn('inline-flex items-center gap-2 font-semibold tracking-tight', className)}>
      <span
        aria-hidden
        className="bg-brand shadow-halo block rounded-lg"
        style={{ width: size, height: size }}
      />
      <span>Lumio</span>
    </span>
  );
}
