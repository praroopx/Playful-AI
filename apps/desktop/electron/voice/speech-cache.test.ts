import { expect, test } from "bun:test";
import { cachedSpeech } from "./speech-cache";

const audio = (text: string) => ({ samples: new Float32Array(text.length), sampleRate: 24_000 });

test("a sentence spoken again is not synthesised again", async () => {
  const made: string[] = [];
  const speak = cachedSpeech(async (t) => (made.push(t), audio(t)), 2);
  await speak("Hello.");
  await speak("Hello.");
  expect(made).toEqual(["Hello."]);
});

test("only the most recent sentences are kept", async () => {
  const made: string[] = [];
  const speak = cachedSpeech(async (t) => (made.push(t), audio(t)), 2);
  for (const t of ["a", "b", "a", "c", "b"]) await speak(t);
  expect(made).toEqual(["a", "b", "c", "b"]); // "b" was the least recently used when "c" came in
});

test("a failure is not cached, so the next try synthesises again", async () => {
  let fail = true;
  const speak = cachedSpeech(async (t) => {
    if (fail) throw new Error("engine down");
    return audio(t);
  }, 2);
  await expect(speak("x")).rejects.toThrow("engine down");
  fail = false;
  expect((await speak("x")).samples.length).toBe(1);
});
