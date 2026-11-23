/** Variables réservées aux tests et au développement : jamais honorées dans l'app empaquetée. */
const FORBIDDEN_PREFIXES = ['LUMIO_E2E_', 'LUMIO_FAKE_'];
const FORBIDDEN_NAMES = [
  'LUMIO_ENGINE',
  'LUMIO_USER_DATA',
  'LUMIO_CORE_ENTRY',
  'LUMIO_CLAUDE_HOME',
  'LUMIO_SQLITE_NATIVE',
  'LUMIO_CORE_TOKEN',
];

/**
 * En production (`packaged`), retire des variables d'environnement toutes celles qui servent aux tests
 * (moteur factice, dossiers de test, crochets e2e…). Retourne l'environnement nettoyé et la liste des
 * noms retirés (le contenu n'est jamais journalisé).
 */
export function sanitizeEnv(
  env: NodeJS.ProcessEnv,
  packaged: boolean,
): { env: NodeJS.ProcessEnv; removed: string[] } {
  if (!packaged) return { env, removed: [] };
  const out: NodeJS.ProcessEnv = {};
  const removed: string[] = [];
  for (const [k, v] of Object.entries(env)) {
    if (FORBIDDEN_NAMES.includes(k) || FORBIDDEN_PREFIXES.some((p) => k.startsWith(p)))
      removed.push(k);
    else out[k] = v;
  }
  return { env: out, removed };
}
