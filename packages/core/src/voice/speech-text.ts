/**
 * Prépare un texte Markdown pour la synthèse vocale : retire la syntaxe visuelle,
 * résume les blocs de code et normalise la ponctuation pour un rendu oral naturel.
 */
export function markdownToSpeech(markdown: string): string {
  if (!markdown) return '';
  let s = markdown;
  // Blocs de code clôturés (```...```) : évite de lire du code caractère par caractère.
  s = s.replace(/```[\s\S]*?```/g, ' ');
  // Images markdown ![alt](url) → rien ou alt
  s = s.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1');
  // Liens markdown [label](url) → label
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  // URLs brutes
  s = s.replace(/https?:\/\/\S+/g, ' ');
  // Code inline `foo` → foo
  s = s.replace(/`([^`]+)`/g, '$1');
  // Titres Markdown
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  // Citations
  s = s.replace(/^\s*>\s?/gm, '');
  // Lignes de séparation / tableaux Markdown
  s = s.replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, ' ');
  s = s.replace(/^\s*[-*_]{3,}\s*$/gm, ' ');
  s = s.replace(/\|/g, ', ');
  // Puces de liste
  s = s.replace(/^\s*[-*+]\s+/gm, '');
  s = s.replace(/^\s*\d+\.\s+/gm, '');
  // Gras / italique / barré
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/__([^_]+)__/g, '$1');
  s = s.replace(/\*([^*]+)\*/g, '$1');
  s = s.replace(/(^|\s)_([^_]+)_(?=\s|$|[.,!?;:])/g, '$1$2');
  s = s.replace(/~~([^~]+)~~/g, '$1');
  // Balises HTML simples
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, ' ');
  // Emojis Unicode
  s = s.replace(/\p{Extended_Pictographic}|\uFE0E|\uFE0F|\u200D/gu, '');
  // Flèches et tirets typographiques -> pauses naturelles
  s = s.replace(/(?:→|←|=>)/g, ', ');
  s = s.replace(/[—–]/g, ', ');
  // Espaces multiples et sauts de ligne
  s = s.replace(/\r\n/g, '\n');
  s = s.replace(/\n{2,}/g, '. ');
  s = s.replace(/\n/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  // Ponctuation doublée (ex. ".. .")
  s = s.replace(/\.\s*\./g, '.');
  return s;
}

const ABBREVIATIONS = /(?:^|\s)(?:M|Mme|Mlle|Dr|Pr|Mr|Mrs|Ms|St|etc|ex|cf|vol|p|n°)\.$/i;

/**
 * Découpe un flux de texte en streaming (`message.delta`) en phrases prêtes à synthétiser.
 * Ignore automatiquement le contenu à l'intérieur des blocs de code ```...```.
 */
export class SentenceChunker {
  private buffer = '';
  private inCodeBlock = false;

  push(delta: string): string[] {
    if (!delta) return [];
    const out: string[] = [];
    let rest = delta;

    // Traite les bascules de blocs de code ``` au fil du flux.
    while (rest.includes('```')) {
      const idx = rest.indexOf('```');
      const before = rest.slice(0, idx);
      if (!this.inCodeBlock) {
        this.buffer += before;
        this.drainSentences(out);
      }
      this.inCodeBlock = !this.inCodeBlock;
      rest = rest.slice(idx + 3);
      if (this.inCodeBlock) {
        // Saute le nom de langage juste après ```
        const nl = rest.indexOf('\n');
        if (nl >= 0) rest = rest.slice(nl + 1);
        else rest = '';
      }
    }

    if (!this.inCodeBlock && rest) {
      this.buffer += rest;
      this.drainSentences(out);
    }
    return out;
  }

  flush(): string[] {
    const out: string[] = [];
    if (!this.inCodeBlock && this.buffer.trim()) {
      const cleaned = markdownToSpeech(this.buffer);
      if (cleaned) out.push(cleaned);
    }
    this.buffer = '';
    this.inCodeBlock = false;
    return out;
  }

  reset(): void {
    this.buffer = '';
    this.inCodeBlock = false;
  }

  private drainSentences(out: string[]): void {
    for (;;) {
      const re = /([.!?…](?=\s)|\n\n)/g;
      let splitAt = -1;
      for (const match of this.buffer.matchAll(re)) {
        if (match.index === undefined) continue;
        const end = match.index + match[0].length;
        const candidate = this.buffer.slice(0, end);
        if (match[0] === '.' && ABBREVIATIONS.test(candidate.trim())) continue;
        if (candidate.trim().length < 12 && match[0] !== '\n\n') continue;
        splitAt = end;
        break;
      }
      if (splitAt < 0) break;
      const candidate = this.buffer.slice(0, splitAt);
      this.buffer = this.buffer.slice(splitAt);
      const cleaned = markdownToSpeech(candidate);
      if (cleaned) out.push(cleaned);
    }
  }
}
