/**
 * Classe un message d'erreur brut (SDK, processus) en code stable que l'UI sait expliquer.
 * `auth_required` : l'utilisateur doit se (re)connecter avec `claude login`.
 * `claude_not_found` / `codex_not_found` / `agy_not_found` : le binaire du moteur est introuvable (`spawn agy ENOENT`…).
 * `rate_limit` : limite d'usage atteinte ; `network` : réseau indisponible.
 */
export type ErrorClass =
  | 'auth_required'
  | 'claude_not_found'
  | 'codex_not_found'
  | 'agy_not_found'
  | 'opencode_not_found'
  | 'ollama_unavailable'
  | 'rate_limit'
  | 'network';

export function classifyError(
  message: string,
  provider?: 'claude' | 'codex' | 'agy' | 'ollama' | 'opencode' | 'deepseek',
): ErrorClass | undefined {
  if (
    provider === 'ollama' &&
    /ECONNREFUSED|fetch failed|unable to connect|ollama|not found|11434/i.test(message)
  ) {
    return 'ollama_unavailable';
  }
  // Binaire absent : on nomme le bon moteur (le message brut porte le nom du binaire lancé).
  const spawned = /spawn (\S+) ENOENT/i.exec(message)?.[1]?.toLowerCase();
  if (spawned || /ENOENT|command not found/i.test(message)) {
    const bin =
      spawned
        ?.split(/[\\/]/)
        .pop()
        ?.replace(/\.(exe|cmd)$/, '') ?? provider;
    if (bin === 'agy') return 'agy_not_found';
    if (bin === 'codex') return 'codex_not_found';
    if (bin === 'opencode') return 'opencode_not_found';
  }
  // Limite d'usage de l'abonnement : prioritaire (un 429 n'est pas un problème de connexion).
  if (
    /usage limit|rate[ _-]?limit|\b429\b|quota|too many requests|limit reached|hit your (?:[\w-]+ ){0,3}limit|overloaded/i.test(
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
