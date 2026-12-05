// Text Kokoro can say. Pure, no Node or Electron imports.

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion"];
const ORDINALS: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
const SYMBOLS: Record<string, string> = { "&": "and", "+": "plus", "@": "at", "%": "percent", "/": "slash", "=": "equals" };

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
    .replace(/(\d)\s*([ap])\.?m\b\.?/giu, (_, d: string, ap: string) => `${d} ${ap.toUpperCase()} M`)
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (_, h: string, m: string) => `${h} ${m === "00" ? "o'clock" : m}`)
    .replace(/(?<![\d,])\d{1,3}(?:,\d{3})+(?!\d)/g, (n) => n.replace(/,/g, ""))
    .replace(/(^|[\s(])-(?=\d)/g, "$1minus ")
    .replace(/(\d+)(?:\.(\d+))?(?:(st|nd|rd|th)(?!\p{L}))?/giu, (_, int: string, frac?: string, ord?: string) => {
      let words = integer(int);
      if (frac) words += " point " + [...frac].map((d) => ONES[+d]).join(" ");
      return ` ${ord && !frac ? ordinal(words) : words} `;
    })
    .replace(/[&+@%/=]/g, (s) => ` ${SYMBOLS[s]} `)
    .replace(/[^\p{L}\p{M}\s.,!?;:'"()-]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/ ([.,!?;:])/g, "$1")
    .trim();
}
