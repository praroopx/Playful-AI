// Text Kokoro can say. Pure, no Node or Electron imports.

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion"];
const ORDINALS: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
const SYMBOLS: Record<string, string> = { "&": "and", "+": "plus", "@": "at", "%": "percent", "/": "slash", "=": "equals", "×": "times", "÷": "divided by" };

function below1000(n: number): string[] {
  const words: string[] = [];
  if (n >= 100) words.push(ONES[Math.floor(n / 100)], "hundred");
  n %= 100;
  if (n >= 20) words.push(TENS[Math.floor(n / 10)], ...(n % 10 ? [ONES[n % 10]] : []));
  else if (n > 0) words.push(ONES[n]);
  return words;
}

/** "1250" → "one thousand two hundred fifty"; leading zeros are read "oh" ("05" → "oh five", as in 9:05). */
function integer(digits: string): string {
  const lead = /^0+(?=\d)/.exec(digits)?.[0] ?? "";
  const rest = digits.slice(lead.length);
  const ohs = lead ? lead.replace(/0/g, "oh ") : "";
  if (/^0+$/.test(rest)) return ohs + "zero";
  const groups = rest.replace(/\B(?=(\d{3})+$)/g, ",").split(",");
  // shortcut: past quadrillions, read digit by digit; nobody says those numbers anyway.
  if (groups.length > SCALES.length) return ohs + [...rest].map((d) => ONES[+d]).join(" ");
  const words = groups.flatMap((g, i) => {
    const n = +g;
    const scale = SCALES[groups.length - 1 - i];
    return n ? [...below1000(n), ...(scale ? [scale] : [])] : [];
  });
  return ohs + words.join(" ");
}

function ordinal(words: string): string {
  return words.replace(/(\w+)$/, (w) => ORDINALS[w] ?? (w.endsWith("y") ? w.slice(0, -1) + "ieth" : w + "th"));
}

/**
 * The text to SEND TO KOKORO for `text`. Kokoro silently skips digits and unknown symbols, and
 * crashes the whole process on text with no known word, so numbers become English words, symbols
 * become words or are dropped. Callers keep the original `text` for any caption; only the audio
 * reads this version.
 *
 * Dates like 12/05 or 12/05/2026 are ambiguous (month/day in the US, day/month elsewhere), so they
 * are read literally, "twelve slash oh five", never guessed into a month name.
 */
export function toSpeech(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[\u2010\u2011\u2012]/g, "-") // Groq often writes "full‑featured" with a non-breaking hyphen
    .replace(/(\d)\s*([ap])\.?m\b\.?/giu, (_, d: string, ap: string) => `${d} ${ap.toUpperCase()} M`)
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (_, h: string, m: string) => `${h} ${m === "00" ? "o'clock" : m}`)
    .replace(/(?<![\d,])\d{1,3}(?:,\d{3})+(?!\d)/g, (n) => n.replace(/,/g, ""))
    .replace(/(^|[\s(])-(?=\d)/g, "$1minus ")
    .replace(/(\d+)(?:\.(\d+))?(?:(st|nd|rd|th)(?!\p{L}))?/giu, (_, int: string, frac?: string, ord?: string) => {
      let words = integer(int);
      if (frac) words += " point " + [...frac].map((d) => ONES[+d]).join(" ");
      return ` ${ord && !frac ? ordinal(words) : words} `;
    })
    .replace(/[&+@%/=×÷]/g, (s) => ` ${SYMBOLS[s]} `)
    .replace(/[^\p{L}\p{M}\s.,!?;:'"()-]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/ ([.,!?;:])/g, "$1")
    .trim();
}

const HISS = /(?:s|x|z|ch|sh|ce|se|ge|ze)$/i; // plural ending is "iz"
const VOICELESS = /(?:[pkfx]|ch|sh|ss|ce|pe|ke)$/i; // past ending is "t"
/** "is" (iz), "'s" (s) or "'z" (z). "'z" is not in Kokoro's lexicon: the engine adds it. Acronyms go by letter name. */
const plural = (base: string) =>
  /^\p{Lu}+$/u.test(base)
    ? /[HSX]$/.test(base) ? "is" : /F$/.test(base) ? "'s" : "'z"
    : HISS.test(base) ? "is" : /(?:[ptkf]|th|pe|te|ke|fe)$/i.test(base) ? "'s" : "'z";
const past = (base: string) => (/(?:t|d|te|de)$/i.test(base) ? "id" : VOICELESS.test(base) ? "'t" : "'d");
// "reviewed" → review, "configured" → configure, "stopped" → stop (same for -ing).
const stems = (s: string) => [s, s + "e", ...(/(.)\1$/.test(s) ? [s.slice(0, -1)] : [])];
/** [ending, the bases it may have been added to, the lexicon word that says the ending after a base]. */
const ENDINGS: [RegExp, (stem: string) => string[], (base: string) => string][] = [
  [/ies$/i, (s) => [s + "y"], plural],
  [/es$/i, (s) => (HISS.test(s) ? [s] : []), () => "is"],
  [/(?<!s)s$/i, (s) => [s], plural],
  [/ied$/i, (s) => [s + "y"], past],
  [/ed$/i, stems, past],
  [/ing$/i, stems, () => "ing"],
];

/**
 * Rewrites the words of `text` that Kokoro's lexicon lacks (`has(lowercase word)` is false) into words
 * it knows, because Kokoro silently skips unknown words ("questions", "apps", "That's"). Run on
 * toSpeech output. Kokoro says hyphen-joined parts as one word, so "questions" becomes "question-'z"
 * ("'z" is just a "z" sound). Each rule was checked by a Kokoro → Parakeet round trip. Words no rule fits are
 * left alone: a skipped word beats a mangled one.
 */
export function fillOutOfVocabulary(text: string, has: (word: string) => boolean): string {
  function fill(word: string): string | undefined {
    if (has(word.toLowerCase())) return word;
    // Acronyms: "LLM", and lowercase words with no vowel ("npm").
    if (/^\p{Lu}{2,5}$/u.test(word) || /^[b-df-hj-np-tv-xz]{2,5}$/.test(word)) return [...word.toUpperCase()].join(" ");
    const join = (base: string, ending: string) => {
      const said = base.length > 1 ? fill(base) : undefined;
      return said && `${said}-${ending}`;
    };
    const apostrophe = word.lastIndexOf("'"); // "That's", "Sarah's"
    const ending = word.slice(apostrophe).toLowerCase();
    const base = word.slice(0, apostrophe);
    const contraction = apostrophe > 0 && has(ending) ? join(base, ending === "'s" ? plural(base) : ending) : undefined;
    if (contraction) return contraction;
    for (const [suffix, bases, say] of ENDINGS) {
      const stem = word.replace(suffix, "");
      if (stem === word) continue;
      for (const base of bases(stem)) {
        const said = join(base, say(base));
        if (said) return said;
      }
    }
    // CamelCase: "MySQL" → My-SQL, "iPhone" → i-Phone.
    const parts = word.split(/(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u);
    const said = parts.length > 1 ? parts.map(fill) : [];
    return said.length && said.every(Boolean) ? said.join("-") : undefined;
  }
  return text.replace(/[\p{L}\p{M}]+(?:'[\p{L}\p{M}]+)*/gu, (word) => fill(word) ?? word);
}
