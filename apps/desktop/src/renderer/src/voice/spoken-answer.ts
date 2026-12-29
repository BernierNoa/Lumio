export type SpokenAnswer = 'yes' | 'no' | null;

type Kind = 'yes' | 'no' | 'remplissage';

const EXPRESSIONS: { phrase: string; kind: Kind }[] = [
  { phrase: 'oui', kind: 'yes' },
  { phrase: 'ouais', kind: 'yes' },
  { phrase: 'ouaip', kind: 'yes' },
  { phrase: 'yes', kind: 'yes' },
  { phrase: 'ok', kind: 'yes' },
  { phrase: 'okay', kind: 'yes' },
  { phrase: 'd accord', kind: 'yes' },
  { phrase: 'vas y', kind: 'yes' },
  { phrase: 'c est bon', kind: 'yes' },
  { phrase: 'c est ok', kind: 'yes' },
  { phrase: 'je valide', kind: 'yes' },
  { phrase: 'valide', kind: 'yes' },
  { phrase: 'je confirme', kind: 'yes' },
  { phrase: 'confirme', kind: 'yes' },
  { phrase: 'j accepte', kind: 'yes' },
  { phrase: 'accepte', kind: 'yes' },
  { phrase: 'j autorise', kind: 'yes' },
  { phrase: 'autorise', kind: 'yes' },
  { phrase: 'j approuve', kind: 'yes' },
  { phrase: 'approuve', kind: 'yes' },
  { phrase: 'tu peux y aller', kind: 'yes' },
  { phrase: 'tu peux', kind: 'yes' },
  { phrase: 'fais le', kind: 'yes' },
  { phrase: 'bien sur', kind: 'yes' },
  { phrase: 'avec plaisir', kind: 'yes' },
  { phrase: 'non', kind: 'no' },
  { phrase: 'nan', kind: 'no' },
  { phrase: 'no', kind: 'no' },
  { phrase: 'pas d accord', kind: 'no' },
  { phrase: 'surtout pas', kind: 'no' },
  { phrase: 'pas question', kind: 'no' },
  { phrase: 'hors de question', kind: 'no' },
  { phrase: 'ne fais pas ca', kind: 'no' },
  { phrase: 'ne le fais pas', kind: 'no' },
  { phrase: 'je refuse', kind: 'no' },
  { phrase: 'refuse', kind: 'no' },
  { phrase: 'annule', kind: 'no' },
  { phrase: 'laisse tomber', kind: 'no' },
  { phrase: 'stop', kind: 'no' },
  { phrase: 'arrete', kind: 'no' },
  { phrase: 'lumy', kind: 'remplissage' },
  { phrase: 'lumio', kind: 'remplissage' },
  { phrase: 'merci', kind: 'remplissage' },
  { phrase: 's il te plait', kind: 'remplissage' },
  { phrase: 'stp', kind: 'remplissage' },
  { phrase: 'euh', kind: 'remplissage' },
  { phrase: 'hum', kind: 'remplissage' },
  { phrase: 'bah', kind: 'remplissage' },
  { phrase: 'ben', kind: 'remplissage' },
  { phrase: 'alors', kind: 'remplissage' },
  { phrase: 'allez', kind: 'remplissage' },
  { phrase: 'la', kind: 'remplissage' },
  { phrase: 'ca', kind: 'remplissage' },
];

const PHRASES = EXPRESSIONS.map(({ phrase, kind }) => ({
  words: phrase.split(' '),
  kind,
})).sort((a, b) => b.words.length - a.words.length);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

export function parseSpokenAnswer(text: string): SpokenAnswer {
  const tokens = words(text);
  if (tokens.length === 0 || tokens.length > 8) return null;
  let yes = false;
  let no = false;
  for (let i = 0; i < tokens.length; ) {
    const match = PHRASES.find((p) => p.words.every((w, k) => tokens[i + k] === w));
    if (!match) return null;
    if (match.kind === 'yes') yes = true;
    if (match.kind === 'no') no = true;
    i += match.words.length;
  }
  if (yes && no) return null;
  if (yes) return 'yes';
  if (no) return 'no';
  return null;
}
