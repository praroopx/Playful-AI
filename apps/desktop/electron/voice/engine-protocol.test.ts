import { expect, test } from "bun:test";
import { speakable } from "./engine-protocol";

// Kokoro's lexicon only knows straight apostrophes: "can’t" was skipped, so "I can’t do tasks" came out as "I do tasks".
test("speakable turns typographic quotes into the straight ones Kokoro's lexicon knows", () => {
  expect(speakable("I can’t do tasks yet. It’s “fine”.")).toBe(`I can't do tasks yet. It's "fine".`);
});
