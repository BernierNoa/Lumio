import type { ClaudeCheck } from '@lumio/protocol';
import type { ClaudeState, LinkState } from '../store';

export type WelcomeView =
  | { kind: 'hidden' }
  | { kind: 'checking' }
  | { kind: 'problem'; check: ClaudeCheck; rechecking: boolean };

/**
 * Faut-il afficher l'accueil à la place du Chat / Code ? Seulement quand le cœur répond (sinon les bandeaux
 * « cœur indisponible » parlent) et qu'aucun CLI (Claude Code, ni un autre fournisseur activé) n'est constaté utilisable et connecté.
 */
export function welcomeView(
  link: LinkState,
  coreState: string | undefined,
  claude: ClaudeState,
  otherProviderReady = false,
): WelcomeView {
  if (link !== 'open' || coreState === 'failed' || coreState === 'restarting')
    return { kind: 'hidden' };
  // Un autre CLI (Codex, Gemini…) connecté suffit : Claude n'est plus obligatoire.
  if (otherProviderReady) return { kind: 'hidden' };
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
