export interface LaunchSpec {
  command: string;
  args: string[];
}

type Platform = string;

const basename = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Lanceurs Node/Python distribués en `.cmd` sous Windows : ils ne sont pas exécutables directement. */
const WINDOWS_SHIMS = new Set([
  'npx',
  'npm',
  'pnpm',
  'pnpx',
  'yarn',
  'yarnpkg',
  'uvx',
  'bunx',
  'corepack',
]);

/** Sous Windows, `npx`, `uvx` et tout `.cmd`/`.bat` passent par `cmd /c` (spawn ne sait pas lancer un script batch). */
export function needsCmdWrapper(command: string, platform: Platform): boolean {
  if (platform !== 'win32') return false;
  const base = basename(command).toLowerCase();
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot) : '';
  if (ext === '.cmd' || ext === '.bat') return true;
  if (ext === '.exe' || ext === '.com') return false;
  return WINDOWS_SHIMS.has(ext ? base.slice(0, -ext.length) : base);
}

/** Commande réellement exécutée : `cmd /c <commande> <args…>` si nécessaire. Partagée par le core et l'écran de confirmation. */
export function buildLaunch(
  command: string,
  args: readonly string[],
  platform: Platform,
): LaunchSpec {
  if (needsCmdWrapper(command, platform)) return { command: 'cmd', args: ['/c', command, ...args] };
  return { command, args: [...args] };
}

/** Ligne de commande lisible (confirmation avant d'ajouter un serveur stdio). */
export function displayCommand(spec: LaunchSpec): string {
  const quote = (s: string) => (/^[\w@%+=:,./\\-]+$/.test(s) ? s : JSON.stringify(s));
  return [spec.command, ...spec.args].map(quote).join(' ');
}
