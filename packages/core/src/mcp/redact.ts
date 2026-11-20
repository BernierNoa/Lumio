/** Longueur minimale d'une valeur masquée : évite de caviarder « a » partout ; les secrets réels sont plus longs. */
const MIN_SECRET_LENGTH = 4;

/** Remplace toute valeur secrète connue par `••••` (messages d'erreur, stderr, avertissements, sorties d'outils). */
export function redactSecrets(text: string, values: Iterable<string>): string {
  let out = text;
  for (const v of values) {
    if (v.length >= MIN_SECRET_LENGTH) out = out.split(v).join('••••');
  }
  return out;
}
