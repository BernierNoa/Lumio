import type { ClaudeCheck } from '@lumio/protocol';
import type { ClaudeState, LinkState } from '../store';

export type WelcomeView =
  | { kind: 'hidden' }
  | { kind: 'checking' }
  | { kind: 'problem'; check: ClaudeCheck; rechecking: boolean };

/**
 * Faut-il afficher l'accueil à la place du Chat / Code ? Seulement quand le cœur répond (sinon les bandeaux
 * « cœur indisponible » parlent) et que Claude Code n'est pas constaté utilisable et connecté.
 */
export function welcomeView(
  link: LinkState,
  coreState: string | undefined,
  claude: ClaudeState,
): WelcomeView {
  if (link !== 'open' || coreState === 'failed' || coreState === 'restarting')
    return { kind: 'hidden' };
  if (claude.phase === 'unknown') return { kind: 'checking' };
  if (claude.phase === 'checking')
    return claude.previous && claude.previous.state !== 'ok'
      ? { kind: 'problem', check: claude.previous, rechecking: true }
      : claude.previous
        ? { kind: 'hidden' }
        : { kind: 'checking' };
  return claude.check.state === 'ok'
    ? { kind: 'hidden' }
    : { kind: 'problem', check: claude.check, rechecking: false };
}
