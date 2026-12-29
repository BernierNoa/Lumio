/**
 * Préparation du texte Markdown pour la synthèse vocale côté renderer
 * (le renderer ne doit pas importer @lumio/core).
 */
export function cleanSpeechText(markdown: string): string {
  if (!markdown) return '';
  let s = markdown;
  s = s.replace(/```[\s\S]*?```/g, ' ');
  s = s.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1');
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  s = s.replace(/https?:\/\/\S+/g, ' ');
  s = s.replace(/`([^`]+)`/g, '$1');
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  s = s.replace(/^\s*>\s?/gm, '');
  s = s.replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, ' ');
  s = s.replace(/^\s*[-*_]{3,}\s*$/gm, ' ');
  s = s.replace(/\|/g, ', ');
  s = s.replace(/^\s*[-*+]\s+/gm, '');
  s = s.replace(/^\s*\d+\.\s+/gm, '');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/__([^_]+)__/g, '$1');
  s = s.replace(/\*([^*]+)\*/g, '$1');
  s = s.replace(/(^|\s)_([^_]+)_(?=\s|$|[.,!?;:])/g, '$1$2');
  s = s.replace(/~~([^~]+)~~/g, '$1');
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, ' ');
  s = s.replace(/\p{Extended_Pictographic}|\uFE0E|\uFE0F|\u200D/gu, ' ');
  s = s.replace(/\s*(?:=>|[→←—–])\s*/g, ', ');
  s = s.replace(/\r\n/g, '\n');
  s = s.replace(/\n{2,}/g, '. ');
  s = s.replace(/\n/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/\.\s*\./g, '.');
  return s;
}

const ABBREVIATIONS = /(?:^|\s)(?:M|Mme|Mlle|Dr|Pr|Mr|Mrs|Ms|St|etc|ex|cf|vol|p|n°)\.$/i;

/** Découpe les deltas de streaming en phrases prêtes à être envoyées au TTS. */
export class StreamSentenceBuffer {
  private buffer = '';
  private inCodeBlock = false;

  push(delta: string): string[] {
    if (!delta) return [];
    const out: string[] = [];
    let rest = delta;

    while (rest.includes('```')) {
      const idx = rest.indexOf('```');
      const before = rest.slice(0, idx);
      if (!this.inCodeBlock) {
        this.buffer += before;
        this.drain(out);
      }
      this.inCodeBlock = !this.inCodeBlock;
      rest = rest.slice(idx + 3);
      if (this.inCodeBlock) {
        const nl = rest.indexOf('\n');
        if (nl >= 0) rest = rest.slice(nl + 1);
        else rest = '';
      }
    }

    if (!this.inCodeBlock && rest) {
      this.buffer += rest;
      this.drain(out);
    }
    return out;
  }

  flush(): string[] {
    const out: string[] = [];
    if (!this.inCodeBlock && this.buffer.trim()) {
      const cleaned = cleanSpeechText(this.buffer);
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

  private drain(out: string[]): void {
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
      const cleaned = cleanSpeechText(candidate);
      if (cleaned) out.push(cleaned);
    }
  }
}
