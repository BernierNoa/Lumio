/**
 * Classe un message d'erreur brut (SDK, processus) en code stable que l'UI sait expliquer.
 * `auth_required` : l'utilisateur doit se (re)connecter avec `claude login`.
 * `claude_not_found` : le binaire Claude Code est introuvable.
 * `rate_limit` : limite d'usage atteinte ; `network` : réseau indisponible.
 */
export function classifyError(
  message: string,
): 'auth_required' | 'claude_not_found' | 'rate_limit' | 'network' | undefined {
  // Limite d'usage de l'abonnement : prioritaire (un 429 n'est pas un problème de connexion).
  if (
    /usage limit|rate[ _-]?limit|\b429\b|quota|too many requests|limit reached|overloaded/i.test(
      message,
    )
  )
    return 'rate_limit';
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
  if (
    /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|getaddrinfo|fetch failed|socket hang up|network (error|is unreachable)|unable to connect/i.test(
      message,
    )
  )
    return 'network';
  return undefined;
}
