import { expect, test } from "bun:test";
import { toSpeech } from "./speakable";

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
