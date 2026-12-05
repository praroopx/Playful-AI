const ABBREVIATIONS = /\b(?:mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|a\.m|p\.m|approx)\.$/i;
/** The first chunk ends at a clause break once it has this many words, or at a space by FIRST_MAX characters. */
const FIRST_WORDS = 6;
const FIRST_MAX = 60;
/** Later chunks end at sentence ends; a longer sentence is cut at a clause break or space by this length. */
const MAX_CHUNK = 140;
/** Comma, semicolon or colon before whitespace (not "10:30" or "1,000"), or a dash between words. */
const CLAUSE = /[,;:]["”’)]?(?=\s)|\s[-–—](?=\s)|—/g;

/**
 * Cuts streamed text into chunks for Kokoro as soon as each one is complete. The first chunk is kept short
 * (a clause or about 60 characters) so speech starts early; later ones are whole sentences of at most ~140.
 */
export class SpeechChunker {
  private buffer = "";
  private first = true;

  push(text: string): string[] {
    this.buffer += text;
    const out: string[] = [];
    for (let at = this.nextCut(); at > 0; at = this.nextCut()) {
      out.push(this.buffer.slice(0, at).trim());
      this.buffer = this.buffer.slice(at);
      this.first = false;
    }
    return out.filter(Boolean);
  }

  flush(): string[] {
    const rest = this.buffer.trim();
    this.buffer = "";
    return rest ? [rest] : [];
  }

  /** Where the next chunk ends, or -1 to wait for more text. */
  private nextCut(): number {
    const end = this.nextEnd();
    const max = this.first ? FIRST_MAX : MAX_CHUNK;
    const cuts = this.first ? [end, this.firstClause()] : [end <= max ? end : -1];
    if (this.buffer.length > max) cuts.push(this.cutBefore(max));
    const found = cuts.filter((at) => at > 0);
    return found.length ? Math.min(...found) : -1;
  }

  /** Just past the first clause break with at least FIRST_WORDS words before it. */
  private firstClause(): number {
    for (const m of this.buffer.matchAll(CLAUSE)) {
      const at = m.index + m[0].length;
      if (this.buffer.slice(0, at).trim().split(/\s+/).length >= FIRST_WORDS) return at;
    }
    return -1;
  }

  /** A cut at or before `max`: the last clause break for later chunks, else the last space, else `max`. */
  private cutBefore(max: number): number {
    const head = this.buffer.slice(0, max + 1);
    const clause = this.first ? -1 : Math.max(-1, ...[...head.matchAll(CLAUSE)].map((m) => m.index + m[0].length).filter((at) => at <= max));
    if (clause > 0) return clause;
    const space = head.lastIndexOf(" ", max);
    return space > 0 ? space : max;
  }

  /** Index just past the first sentence end that is followed by whitespace, skipping "3.5", "a.m." and the like. */
  private nextEnd(): number {
    const re = /[.!?]+["”’)]?(?=\s)/g;
    for (let m = re.exec(this.buffer); m; m = re.exec(this.buffer)) {
      const end = m.index + m[0].length;
      if (ABBREVIATIONS.test(this.buffer.slice(0, end))) continue;
      return end;
    }
    return -1;
  }
}

/** Plain text for speech and captions: the model is asked for no markdown, but this makes sure. */
export function stripMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // [label](url) → label
    .replace(/`+([^`]*)`+/g, "$1")
    .replace(/(\*\*|__|\*|_)(\S[^*_]*?)\1/g, "$2")
    .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The caption while the answer streams: like stripMarkdown, plus any marker whose pair has not arrived yet. */
export const liveCaption = (text: string) => stripMarkdown(text).replace(/[*`]+/g, "").trim();
