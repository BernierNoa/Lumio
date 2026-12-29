const CALL_WORDS = new Set([
  'hey',
  'he',
  'eh',
  'ey',
  'hei',
  'ok',
  'okay',
  'dis',
  'salut',
  'bonjour',
  'coucou',
]);

// Variantes phonétiques que Whisper écrit pour « Lumy ».
const NAME_WORDS = new Set(['lumy', 'lumi', 'lumie', 'loumi', 'loumy', 'lummy', 'lumee', 'loumie']);

// Noms en deux mots, à tester avant les noms en un mot.
const TWO_WORD_NAMES = [
  ['lou', 'mi'],
  ['lu', 'mi'],
  ['lou', 'my'],
];

function normalize(word: string): string {
  return word
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

type Token = { norm: string; end: number };

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    tokens.push({ norm: normalize(m[0]), end: (m.index ?? 0) + m[0].length });
  }
  return tokens;
}

/** Reste de la phrase après le mot d'éveil ('' s'il est seul), ou null si l'énoncé ne s'adresse pas à Lumy. */
export function matchWakeWord(text: string): string | null {
  const tokens = tokenize(text);
  if (tokens.length === 0) return null;

  // Un ou plusieurs mots d'appel au tout début.
  let i = 0;
  while (i < tokens.length && CALL_WORDS.has(tokens[i]!.norm)) i++;
  if (i === 0) return null;

  // Le nom doit suivre, en mot entier.
  let restStart: number | null = null;
  for (const [a, b] of TWO_WORD_NAMES) {
    if (tokens[i]?.norm === a && tokens[i + 1]?.norm === b) {
      restStart = tokens[i + 1]!.end;
      break;
    }
  }
  if (restStart === null && NAME_WORDS.has(tokens[i]?.norm ?? '')) {
    restStart = tokens[i]!.end;
  }
  if (restStart === null) return null;

  return text.slice(restStart).replace(/^[\s\p{P}]+/u, '');
}
