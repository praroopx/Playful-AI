// Context-aware transcript correction: fixes technical names Parakeet mishears ("anti gravity" → "Antigravity",
// "fast a p i" → "FastAPI") after recognition. Deterministic, local, and never touches a destructive or command word.

export type VocabularyTerm = { term: string; kind: "app" | "project" | "dev" | "command" | "user" };
export type Change = { from: string; to: string; kind: VocabularyTerm["kind"] };
export type Skipped = { from: string; to: string; reason: "protected" | "ambiguous" };

const MAX_TERMS = 2000;
const MAX_SPAN = 4;

const DEV = [
  "Bun", "FastAPI", "TypeScript", "JavaScript", "Next.js", "React", "Electron", "Node.js", "npm", "pnpm", "Yarn", "Docker",
  "Kubernetes", "kubectl", "GitHub", "GitLab", "VS Code", "Xcode", "Postgres", "PostgreSQL", "Redis", "SQLite", "Python",
  "pytest", "uvicorn", "Django", "Flask", "localhost", "Antigravity", "Playful AI", "Reze", "Groq", "Parakeet", "Kokoro",
  "Tailwind", "Vercel", "Supabase", "Homebrew", "Ollama", "OpenAI", "Anthropic", "Claude", "Cursor", "JSON", "GraphQL",
  "Prisma", "Vite", "webpack", "ESLint", "Prettier", "Jest", "Vitest", "Rust", "Golang", "Swift", "SwiftUI", "Terraform",
];
const COMMANDS = [
  "bun test", "bun run", "bun install", "bun dev", "bunx", "npm install", "npm run", "git status", "git commit", "git pull",
  "git diff", "git log", "git checkout", "docker compose", "pip install", "brew install", "uvicorn main:app",
];

/** Words a correction may never touch, produce or remove: destructive or irreversible actions. */
export const PROTECTED = new Set(
  "delete remove erase wipe trash send post publish pay buy transfer quit close kill shutdown restart format reset uninstall drop force push merge deploy overwrite replace move rename sudo rm".split(" "),
);
/** Command verbs: part of what the person asked to do, so never inside a corrected span either. */
const VERBS = new Set(
  "open launch run start stop check show hide go get make take find search look see use play pause read write type click press tap save copy paste set turn put call tell ask say add create build install update focus activate switch scroll select undo redo reply share upload download clear enable disable mute unmute lock unlock submit confirm approve accept cancel no not never dont don't without".split(" "), // negations: never swallowed (final review)
);
/** Words before an app name that make re-casing a common word safe ("open notes" → "open Notes"). */
const LAUNCHERS = new Set(["open", "launch", "quit", "close", "focus", "activate", "switch to"]);
/** Terms that are only corrected when someone is being addressed: first word, or right after a comma. */
const ADDRESS_ONLY = new Set(["reze"]);

// ~500 most common English words, plus common words that are also macOS app names (Notes, Mail, Photos …).
const COMMON = new Set(
  `the be to of and a in that have i it for not on with he as you do at this but his by from they we say her she or an will my one
  all would there their what so up out if about who get which go me when make can like time no just him know take people into year
  your good some could them see other than then now look only come its over think also back after use two how our work first well
  way even new want because any these give day most us is was are were been has had did does doing done am being said says made
  went gone got getting going came took taken saw seen knew known thought looked used wanted gave given told found called tried
  asked needed felt became left put meant kept let began seemed helped showed heard played ran moved lived believed brought
  happened wrote sat stood lost paid met included continued set learned changed led understood watched followed stopped created
  spoke read spent grew opened walked won offered remembered loved considered appeared bought waited served died sent expected
  built stayed fell cut reached killed remained suggested raised passed sold required reported decided pulled thing things man
  men woman women child children world life hand part place case week company system program question government number night
  point home water room mother area money story fact month lot right study book eye job word business issue side kind head house
  service friend father power hour game line end member law car city community name president team minute idea kid body
  information back parent face others level office door health person art war history party result change morning reason research
  girl guy moment air teacher force education foot boy age policy everything process music market sense nation plan college
  interest death experience effect class control care field development role effort rate heart drug show leader light voice wife
  police mind price report decision son view relationship town road arm difference value building action model season society tax
  director position player record paper space ground form event official matter center couple site project activity star table
  need court oil situation cost industry figure street image phone data picture practice piece land product doctor wall patient
  worker news test movie north love support technology step baby computer type attention film tree source organization hair window
  evidence population truth note notes mail messages maps photos photo music calendar reminders books stocks weather clock contacts
  preview terminal finder settings home podcasts news freeform shortcuts chess passwords journal file files folder app apps list
  very much more many such long little own same big high different small large next early young important few public bad able
  last great old free sure best better real full special easy clear recent certain personal open red difficult available likely
  short single medical current wrong private past foreign fine common poor natural significant similar hot dead central happy
  serious ready simple left physical general environmental financial blue democratic dark various entire close legal religious
  cold final main green nice huge popular traditional cultural here there where why again still never always often really
  almost later today together already yet maybe once soon ever around away down off through under before between against during
  without within along across behind toward upon among each every both either neither another such something nothing anything
  someone everyone anyone yes okay ok please thanks thank hello hi hey well oh too very quite rather just enough else however
  though although while since until unless whether those this these whose whom mine yours ours theirs myself yourself himself
  herself itself ourselves themselves should must might shall may cannot can't won't don't isn't aren't wasn't weren't i'm
  you're we're they're it's that's what's let's i've i'll i'd one two three four five six seven eight nine ten hundred thousand
  first second third half top bottom front inside outside up down in out new old good bad yes no all some any rest`.split(/\s+/),
);

const keyOf = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const isProtected = (w: string) => PROTECTED.has(w) || PROTECTED.has(w.replace(/(ing|ed|es|s|er|d)$/, ""));
const guarded = (w: string) => isProtected(w) || VERBS.has(w);
const threshold = (len: number) => (len < 4 ? 0 : len <= 6 ? 1 : len <= 12 ? 2 : 3);

/** A Metaphone-like key per word: voiced/unvoiced pairs merged, vowels dropped (a leading vowel is "A"). */
function phonetic(word: string): string {
  const w = keyOf(word);
  let out = /^[aeiou]/.test(w) ? "A" : "";
  for (let i = 0; i < w.length; i++) {
    const c = w[i]!;
    const soft = /[eiy]/.test(w[i + 1] ?? "");
    const code =
      c === "b" || c === "p" ? "P" : c === "d" || c === "t" ? "T" : c === "f" || c === "v" ? "F"
      : c === "g" ? (soft ? "J" : "K") : c === "c" ? (soft ? "S" : "K") : c === "k" || c === "q" ? "K"
      : c === "s" || c === "z" ? "S" : c === "x" ? "KS" : /[jlmnr0-9]/.test(c) ? c.toUpperCase() : "";
    if (code && !out.endsWith(code)) out += code;
  }
  return out;
}
const phoneticOf = (words: string[]) => words.map(phonetic).join(" ");

/** Levenshtein distance, or max + 1 once it must exceed max. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, row[j]!);
    }
    if (best > max) return max + 1;
    prev = row;
  }
  return prev[b.length]!;
}

/** User terms first, then the built-in developer list and commands, then installed apps and projects; deduped, capped. */
export function buildVocabulary(sources: { apps?: string[]; projects?: string[]; user?: string[] }): VocabularyTerm[] {
  const all: VocabularyTerm[] = [
    ...(sources.user ?? []).map((term) => ({ term, kind: "user" as const })),
    ...DEV.map((term) => ({ term, kind: "dev" as const })),
    ...COMMANDS.map((term) => ({ term, kind: "command" as const })),
    ...(sources.apps ?? []).map((term) => ({ term, kind: "app" as const })),
    ...(sources.projects ?? []).map((term) => ({ term, kind: "project" as const })),
  ];
  const seen = new Set<string>();
  const out: VocabularyTerm[] = [];
  for (const { term, kind } of all) {
    const t = term.trim();
    const k = keyOf(t);
    if (!k || t.length > 60 || seen.has(k)) continue;
    seen.add(k);
    out.push({ term: t, kind });
    if (out.length === MAX_TERMS) break;
  }
  return out;
}

type Indexed = VocabularyTerm & { key: string; phon: string; words: string[]; blocked: boolean };
type Index = { byKey: Map<string, Indexed>; byFirst: Map<string, Indexed[]>; maxKey: number };

// Callers pass the same array for every utterance, so its index is built once.
const indexes = new WeakMap<VocabularyTerm[], Index>();
function indexOf(vocabulary: VocabularyTerm[]): Index {
  const cached = indexes.get(vocabulary);
  if (cached) return cached;
  const index: Index = { byKey: new Map(), byFirst: new Map(), maxKey: 0 };
  for (const v of vocabulary) {
    const words = v.term.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const t: Indexed = { ...v, key: keyOf(v.term), phon: phoneticOf(words), words, blocked: words.some(guarded) };
    if (!t.key || index.byKey.has(t.key)) continue;
    index.byKey.set(t.key, t);
    const bucket = index.byFirst.get(t.key[0]!) ?? [];
    bucket.push(t);
    index.byFirst.set(t.key[0]!, bucket);
    index.maxKey = Math.max(index.maxKey, t.key.length);
  }
  indexes.set(vocabulary, index);
  return index;
}

type Word = { start: number; end: number; lower: string; key: string; joinsPrev: boolean; afterComma: boolean };
function wordsOf(text: string): Word[] {
  const words: Word[] = [];
  let prevTrail = ",";
  for (const m of text.matchAll(/\S+/g)) {
    const lead = /^[^\p{L}\p{N}]*/u.exec(m[0])![0];
    const trail = /[^\p{L}\p{N}]*$/u.exec(m[0].slice(lead.length))![0];
    const core = m[0].slice(lead.length, m[0].length - trail.length);
    if (!core) {
      prevTrail += m[0];
      continue;
    }
    const start = m.index + lead.length;
    words.push({ start, end: start + core.length, lower: core.toLowerCase(), key: keyOf(core), joinsPrev: !lead && !prevTrail, afterComma: (prevTrail + lead).includes(",") });
    prevTrail = trail;
  }
  return words;
}

type Candidate = { term: Indexed; score: number };
function candidates(index: Index, key: string, words: string[]): Candidate[] {
  const exact = index.byKey.get(key);
  if (exact) return [{ term: exact, score: 0 }];
  if (key.length < 4) return [];
  const phon = phoneticOf(words);
  const multiWord = words.length > 1;
  const found: Candidate[] = [];
  for (const t of index.byFirst.get(key[0]!) ?? []) {
    // Near matches keep the word count, so a neighbour is never swallowed ("localhost is" is not "localhost").
    if (t.words.length !== words.length) continue;
    // Every near match must sound the same: "warm" is not "Warp", "message" is not "Messages".
    if (phon !== t.phon) continue;
    const max = threshold(t.key.length);
    const d = distance(key, t.key, max);
    if (d <= max) found.push({ term: t, score: d });
    // Sound alone only for several words, long names or the assistant's name: "playful eye" → "Playful AI", "reese" → "Reze".
    else if (phon.replace(/ /g, "").length >= 2 && Math.abs(key.length - t.key.length) <= 2 && (multiWord || t.key.length >= 7 || ADDRESS_ONLY.has(t.key)))
      found.push({ term: t, score: 10 });
  }
  const best = Math.min(...found.map((c) => c.score));
  return found.filter((c) => c.score === best);
}

/**
 * Replaces misheard vocabulary names in `text`. A span of 1–4 words (never across punctuation) becomes a term when its
 * letters equal the term's ("anti-gravity") or, keeping the word count, are within a length-scaled edit distance or sound
 * the same. Spans holding a number, a command verb or a protected word are never changed, nor turned into one; ties change nothing.
 */
/**
 * Just calling Reze, misheard (live, 2026-12-06: "Hey Reze" came out as "Here is it."). Only a WHOLE short utterance
 * that is nothing but a greeting-like call; "here is the file" and any longer sentence are never touched.
 */
const CALLING = /^\s*(?:(?:hey|hi|hello|okay|ok|yo)[\s,]+)?(?:here is(?: it)?|here's(?: it)?|hear is(?: it)?|reese|resa|reza|rezy|razor|rosie|recy|reesy|ray ?zee)\s*[.!?]*\s*$/i;

/**
 * Mishearings measured on Parakeet (bench:voice baseline, 2026-12-06), fixed as exact phrases only. Ordinary words
 * ("button", "opens") are otherwise never corrected, so these are listed one by one. Never one that would create a
 * protected word: "Four squid safari" stays as heard rather than becoming "Force quit Safari" from a guess.
 */
const KNOWN_MISHEARINGS: [RegExp, string][] = [
  [/\b(?:button|bund|bunn|bunt) test\b/gi, "bun test"],
  [/\b(?:sherpa|sharpa)[ -]?on(?:x|yx|nyx)\b/gi, "sherpa-onnx"],
  [/^(\s*)opens? code\b/i, "$1Open Xcode"],
  [/\bredmi (file|dot md)\b/gi, "README $1"],
  // The user's own recordings (Indian English, 2026-12-06). Real words ("ocean", "Gita", "grave") only in the one
  // phrase that can mean the app.
  [/\bradme\b/gi, "README"],
  [/\bvisual studio board\b/gi, "Visual Studio Code"],
  [/\bgrave browser\b/gi, "Brave Browser"],
  [/^(\s*)open ocean\b/i, "$1Open Notion"],
  [/\b(search|open) gita\b/gi, "$1 GitHub"],
];

export function correctTranscript(text: string, vocabulary: VocabularyTerm[]): { text: string; changes: Change[]; skipped: Skipped[] } {
  if (CALLING.test(text)) return { text: "Hey Reze.", changes: [{ from: text.trim(), to: "Hey Reze.", kind: "dev" }], skipped: [] };
  const known: Change[] = [];
  for (const [pattern, to] of KNOWN_MISHEARINGS) {
    text = text.replace(pattern, (from, ...groups) => {
      const fixed = to.replace(/\$(\d)/g, (_, n) => String(groups[Number(n) - 1] ?? ""));
      known.push({ from: from.trim(), to: fixed.trim(), kind: "dev" });
      return fixed;
    });
  }
  const corrected = correctNames(text, vocabulary);
  return { ...corrected, changes: [...known, ...corrected.changes] };
}

function correctNames(text: string, vocabulary: VocabularyTerm[]): { text: string; changes: Change[]; skipped: Skipped[] } {
  const index = indexOf(vocabulary);
  const words = wordsOf(text);
  const changes: Change[] = [];
  const skipped: Skipped[] = [];
  const edits: { start: number; end: number; to: string }[] = [];

  for (let i = 0; i < words.length; ) {
    let consumed = 1;
    for (let n = Math.min(MAX_SPAN, words.length - i); n >= 1; n--) {
      const span = words.slice(i, i + n);
      if (span.slice(1).some((w) => !w.joinsPrev)) continue;
      const key = span.map((w) => w.key).join("");
      if (key.length > index.maxKey + 3) continue;
      const lowers = span.map((w) => w.lower);
      if (n === 1 && key.length < 3) continue;
      if (lowers.some((w) => /^\d+$/.test(w))) continue;

      const found = candidates(index, key, lowers);
      if (found.length === 0) continue;
      const from = text.slice(span[0]!.start, span[n - 1]!.end);
      if (found.length > 1) {
        skipped.push({ from, to: found.map((c) => c.term.term).join(" | "), reason: "ambiguous" });
        consumed = n;
        break;
      }
      const { term, score } = found[0]!;
      if (from === term.term) {
        consumed = n; // already right ("bun test"): keep its words away from shorter spans
        break;
      }
      // A rejected span falls through to the shorter spans inside it.
      if (lowers.some(guarded) || term.blocked) {
        if (lowers.some(isProtected) || term.words.some(isProtected)) skipped.push({ from, to: term.term, reason: "protected" });
        continue;
      }
      const prev = i > 0 ? words[i - 1]!.lower : "";
      const prev2 = i > 1 ? `${words[i - 2]!.lower} ${prev}` : "";
      if (score === 0 && from.toLowerCase() === term.term.toLowerCase()) {
        // Re-casing only: a lowercase span; an app name only as it is launched ("open notes", not "take a screenshot").
        const launched = LAUNCHERS.has(prev) || LAUNCHERS.has(prev2);
        if (from !== from.toLowerCase() || (term.kind === "app" ? !launched : lowers.every((w) => COMMON.has(w)))) continue;
      } else {
        if (score > 0 && (COMMON.has(lowers[0]!) || lowers.every((w) => COMMON.has(w) || w.length < 3))) continue;
        if (ADDRESS_ONLY.has(term.key) && score > 0 && !(i === 0 || span[0]!.afterComma)) continue;
      }
      consumed = n;
      edits.push({ start: span[0]!.start, end: span[n - 1]!.end, to: term.term });
      changes.push({ from, to: term.term, kind: term.kind });
      break;
    }
    i += consumed;
  }

  let out = "";
  let at = 0;
  for (const e of edits) {
    out += text.slice(at, e.start) + e.to;
    at = e.end;
  }
  return { text: out + text.slice(at), changes, skipped };
}
