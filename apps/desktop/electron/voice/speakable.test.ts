import { expect, test } from "bun:test";
import { fillOutOfVocabulary, toSpeech } from "./speakable";

test.each([
  // Kokoro's lexicon only knows straight apostrophes: "can’t" was skipped, so "I can’t do tasks" came out as "I do tasks".
  ["I can’t do tasks yet. It’s “fine”.", `I can't do tasks yet. It's "fine".`],
  // Kokoro silently skips digits ("It is 3 PM" was spoken as "It is PM").
  ["It is 3 PM", "It is three P M"],
  ["3pm", "three P M"],
  ["at 11 a.m.", "at eleven A M"],
  ["10:30", "ten thirty"],
  ["9:05", "nine oh five"],
  ["10:00", "ten o'clock"],
  // 12/05 is month/day in the US and day/month elsewhere: read it as written, never guess.
  ["Meeting at 10:30 on 12/05", "Meeting at ten thirty on twelve slash oh five"],
  ["12/05/2026", "twelve slash oh five slash two thousand twenty six"],
  ["1,250", "one thousand two hundred fifty"],
  ["1,000,000", "one million"],
  ["1001", "one thousand one"],
  ["100", "one hundred"],
  ["0", "zero"],
  ["123", "one hundred twenty three"],
  ["2026", "two thousand twenty six"],
  ["3.5", "three point five"],
  ["0.05", "zero point zero five"],
  ["-7 degrees", "minus seven degrees"],
  ["50%", "fifty percent"],
  ["5th", "fifth"],
  ["21st", "twenty first"],
  ["12th", "twelfth"],
  ["20th", "twentieth"],
  ["v2.0", "v two point zero"],
  ["Done ✅", "Done"],
  ["Done ✅.", "Done."],
  ["R&D", "R and D"],
  ["+1", "plus one"],
  ["@home", "at home"],
  ["😀", ""],
  ["  a \n\t b  ", "a b"],
  ["", ""],
])("toSpeech(%p) is %p", (input, spoken) => {
  expect(toSpeech(input)).toBe(spoken);
});

// A tiny stand-in for Kokoro's lexicon (lowercase words). Kokoro silently skips any word not in it.
const LEXICON = new Set(["i", "have", "about", "question", "app", "database", "sentence", "box", "match", "library", "degree",
  "review", "open", "want", "stop", "copy", "deploy", "refactor", "make", "run", "that", "here", "'s", "'d", "'ll", "'t",
  "note", "type", "my", "sql", "mongo", "db", "graph", "open", "is", "the", "it", "ok", "sarah", "phone", "a", "l", "m"]);
const has = (w: string) => LEXICON.has(w);

test.each([
  // Words the lexicon knows, and text with no letters, are untouched.
  ["I have the app.", "I have the app."],
  ["OK, 'it'", "OK, 'it'"],
  // Plurals and third person: the base word plus a "z" sound ("'z", an entry the engine adds to Kokoro's
  // lexicon), joined by a hyphen so Kokoro says one word. An "s" sound ("'s") after p, t, k, f, th.
  ["questions about apps", "question-'z about app-'s"],
  ["Questions", "Question-'z"],
  ["degrees", "degree-'z"],
  ["libraries", "library-'z"],
  ["makes notes types", "make-'s note-'s type-'s"],
  // After a hissing sound the ending is "iz": "is".
  ["databases, sentences", "database-is, sentence-is"],
  ["boxes matches", "box-is match-is"],
  // Past tense: "d", "t" after a voiceless sound, "id" after t or d.
  ["reviewed opened", "review-'d open-'d"],
  ["wanted", "want-id"],
  ["stopped", "stop-'t"],
  ["copied", "copy-'d"],
  // -ing
  ["refactoring", "refactor-ing"],
  ["making running", "make-ing run-ing"],
  // Contractions and possessives the lexicon lacks.
  ["That's it. Here's Sarah's", "That-'s it. Here-'z Sarah-'z"],
  ["Sarah'll", "Sarah-'ll"],
  // Acronyms are spelled, with a plural ending kept.
  ["The LLM and LLMs", "The L L M and L L M-'z"],
  ["GPTs PDFs", "G P T-'z P D F-'s"],
  // CamelCase names are split into known parts.
  ["MySQL, MongoDB and GraphQL", "My-SQL, Mongo-DB and Graph-Q L"],
  ["iPhones", "i-Phone-'z"],
  // Lowercase words with no vowel are acronyms too ("npm").
  ["npm", "N P M"],
  // Anything else stays as it is (Kokoro skips it): no guessing.
  ["Postgres", "Postgres"],
])("fillOutOfVocabulary(%p) is %p", (input, spoken) => {
  expect(fillOutOfVocabulary(input, has)).toBe(spoken);
});

test("maths signs and typographic hyphens Groq uses are spoken, not dropped", () => {
  expect(toSpeech("25 × 48 equals 1,200.")).toBe("twenty five times forty eight equals one thousand two hundred.");
  expect(toSpeech("a full‑featured, client‑server engine")).toBe("a full-featured, client-server engine");
  expect(toSpeech("10 ÷ 2")).toBe("ten divided by two");
});
