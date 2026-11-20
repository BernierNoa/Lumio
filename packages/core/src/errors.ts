/**
 * Classe un message d'erreur brut (SDK, processus) en code stable que l'UI sait expliquer.
 * `auth_required` : l'utilisateur doit se (re)connecter avec `claude login`.
 * `claude_not_found` : le binaire Claude Code est introuvable.
 */
export function classifyError(message: string): 'auth_required' | 'claude_not_found' | undefined {
  if (
    /\b(401|403)\b|invalid api key|please run \/login|\/login|not logged in|authentication|unauthorized|oauth|credentials?|token (has )?expired/i.test(
      message,
    )
  ) {
    return 'auth_required';
  }
  if (
    /ENOENT|spawn .*claude|claude(?: code)? (executable|binary).*not found|command not found/i.test(
      message,
    )
  ) {
    return 'claude_not_found';
  }
  return undefined;
}
