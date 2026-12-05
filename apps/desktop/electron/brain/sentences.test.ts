import { describe, expect, test } from "bun:test";
import { SpeechChunker, liveCaption, stripMarkdown } from "./sentences";

/** Feeds `deltas` one at a time, then flushes; returns every chunk in order. */
const chunks = (...deltas: string[]) => {
  const c = new SpeechChunker();
  return [...deltas.flatMap((d) => c.push(d)), ...c.flush()];
};

describe("SpeechChunker: the first chunk is short so speech starts early", () => {
  test.each([
    ["ends at the first sentence end", ["Tokyo is the capital. It is huge. "], ["Tokyo is the capital.", "It is huge."]],
    ["a one-word sentence is fine", ["No. The capital is Tokyo. "], ["No.", "The capital is Tokyo."]],
    [
      "ends at a comma after at least 6 words",
      ["A large language model, or LLM, is a program that predicts the next word. "],
      ["A large language model, or LLM,", "is a program that predicts the next word."],
    ],
    ["a comma before 6 words does not end it", ["Well, I think so. "], ["Well, I think so."]],
    [
      "semicolons, colons and dashes are clause breaks too",
      ["It reads a lot of text from the web; then it learns patterns. "],
      ["It reads a lot of text from the web;", "then it learns patterns."],
    ],
    [
      "a dash counts",
      ["It reads a lot of text from the web — then it learns. "],
      ["It reads a lot of text from the web —", "then it learns."],
    ],
    [
      "a long run with no break is cut at a space by 60 characters",
      ["Large language models are trained on enormous amounts of written text gathered from the internet and books. "],
      ["Large language models are trained on enormous amounts of", "written text gathered from the internet and books."],
    ],
    ["streamed across deltas", ["Tokyo is the cap", "ital of Japan. It has 14 mil", "lion people! Want more"], ["Tokyo is the capital of Japan.", "It has 14 million people!", "Want more"]],
  ])("%s", (_name, deltas, expected) => expect(chunks(...deltas)).toEqual(expected));

  test("waits for more text rather than cutting a word in half", () => {
    const c = new SpeechChunker();
    expect(c.push("Large language models are trained on enormous amou")).toEqual([]);
  });
});

describe("SpeechChunker: later chunks end at sentence ends, capped near 140 characters", () => {
  const first = "Sure. ";
  test.each([
    [
      "commas do not end later chunks",
      "It reads text, learns patterns, and then it predicts the next word. Done. ",
      ["It reads text, learns patterns, and then it predicts the next word.", "Done."],
    ],
    [
      "does not split inside numbers, times or common abbreviations",
      "It costs 3.5 dollars at 10:30 a.m. today, e.g. on Mr. Smith's farm. Done. ",
      ["It costs 3.5 dollars at 10:30 a.m. today, e.g. on Mr. Smith's farm.", "Done."],
    ],
    [
      "a long sentence is cut at its last clause break within 140 characters",
      "During training the model reads billions of sentences and adjusts millions of internal numbers called weights, so that over time its guesses about the next word get better and better. ",
      [
        "During training the model reads billions of sentences and adjusts millions of internal numbers called weights,",
        "so that over time its guesses about the next word get better and better.",
      ],
    ],
  ])("%s", (_name, text, expected) => expect(chunks(first, text).slice(1)).toEqual(expected));

  test("a very long run without any punctuation is cut at a space within 140 characters", () => {
    const out = chunks(first, "word ".repeat(80)).slice(1);
    expect(out.length).toBeGreaterThan(2);
    for (const chunk of out) expect(chunk.length).toBeLessThanOrEqual(140);
    expect(out.join(" ")).toBe("word ".repeat(80).trim());
  });
});

test("markdown never reaches speech or the caption", () => {
  expect(stripMarkdown("**Tokyo** is _the_ capital. See `docs` and [this](https://x.y).")).toBe("Tokyo is the capital. See docs and this.");
  expect(stripMarkdown("## Steps\n- one\n- two\n1. three")).toBe("Steps one two three");
});

test("a live caption hides half-streamed markdown markers so the text does not flicker", () => {
  expect(liveCaption("Tokyo is **hu")).toBe("Tokyo is hu");
  expect(liveCaption("Tokyo is **huge**")).toBe("Tokyo is huge");
  expect(liveCaption("Run `bun te")).toBe("Run bun te");
  expect(liveCaption("## Ste")).toBe("Ste");
});
