import { afterAll, describe, expect, test } from "bun:test";
import { NOT_YET_REPLY } from "@desktop-agent/shared";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEngine, sherpa, type Sherpa } from "./engine";
import { ASR_SAMPLE_RATE, NOTHING_SPEAKABLE, type EngineReply } from "./engine-protocol";
import { defaultUserDataDir, modelsInstalled, modelsRoot } from "./models";

const root = modelsRoot(defaultUserDataDir(process.platform, process.env, os.homedir()));
const installed = modelsInstalled(root);
const haveModels = installed.parakeet && installed.kokoro;
const canSay = process.platform === "darwin";

function textOf(reply: EngineReply): string {
  if (!("text" in reply)) throw new Error(reply.ok ? "no text in reply" : reply.error);
  return reply.text;
}
function audioOf(reply: EngineReply): { samples: Float32Array; sampleRate: number } {
  if (!("samples" in reply)) throw new Error(reply.ok ? "no audio in reply" : reply.error);
  return reply;
}

describe("engine request handling (no models)", () => {
  // A sherpa stand-in that fails loudly if a model is ever constructed.
  const noSherpa = new Proxy({}, { get: () => { throw new Error("sherpa used"); } }) as Sherpa;
  const engine = createEngine(path.join(os.tmpdir(), "no-such-models-dir"), noSherpa);

  test.each([undefined, null, 42, "x", {}, { id: 1, type: "nope" }, { id: 2, type: "transcribe", samples: [0.1] }, { id: 3, type: "speak", text: "  " }])(
    "malformed request %p becomes an error reply",
    (request) => {
      const reply = engine.handle(request);
      expect(reply.ok).toBe(false);
    },
  );

  test("keeps the request id on errors", () => {
    expect(engine.handle({ id: 7, type: "speak", text: 5 })).toMatchObject({ id: 7, ok: false });
  });

  test("warm without models is a clear error", () => {
    expect(engine.handle({ id: 9, type: "warm" })).toMatchObject({ id: 9, ok: false, error: expect.stringContaining("not installed") });
  });

  test("missing models are a clear error, not a crash", () => {
    expect(engine.handle({ id: 1, type: "transcribe", samples: new Float32Array(16000) })).toMatchObject({
      ok: false,
      error: expect.stringContaining("not installed"),
    });
    expect(createEngine(undefined, noSherpa).handle({ id: 1, type: "speak", text: "hi" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("models root"),
    });
  });
});

describe.skipIf(!haveModels)(`engine with real models (${root})`, () => {
  const engine = createEngine(root);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "playful-engine-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  test.skipIf(!canSay)("transcribes macOS speech", async () => {
    const aiff = path.join(tmp, "say.aiff");
    const wav = path.join(tmp, "say.wav");
    await Bun.$`say -o ${aiff} "Turn on the kitchen lights"`.quiet();
    await Bun.$`afconvert -f WAVE -d LEI16@16000 -c 1 ${aiff} ${wav}`.quiet();
    const wave = sherpa.readWave(wav);
    expect(wave.sampleRate).toBe(ASR_SAMPLE_RATE);

    const text = textOf(engine.handle({ id: 1, type: "transcribe", samples: wave.samples }));
    expect(text.toLowerCase()).toContain("kitchen");
    expect(text.toLowerCase()).toContain("lights");
  }, 60_000);

  test("the assistant's name, Reze, is spoken (it is not in Kokoro's dictionary)", () => {
    const { samples, sampleRate } = audioOf(engine.handle({ id: 40, type: "speak", text: "Reze." }));
    expect(samples.length / sampleRate).toBeGreaterThan(0.3);
  }, 60_000);

  test("speaks a sentence at 24 kHz", () => {
    const { samples, sampleRate } = audioOf(engine.handle({ id: 2, type: "speak", text: "Hello from Playful." }));
    expect(sampleRate).toBe(24000);
    const voiced = samples.filter((s) => Math.abs(s) > 0.01).length;
    expect(voiced / sampleRate).toBeGreaterThan(0.5);
  }, 60_000);

  test("round trip: Kokoro speech is understood by Parakeet", () => {
    const spoken = audioOf(engine.handle({ id: 3, type: "speak", text: "Hello from Playful." }));
    const samples = new sherpa.LinearResampler(spoken.sampleRate, ASR_SAMPLE_RATE).flush(spoken.samples);
    const text = textOf(engine.handle({ id: 4, type: "transcribe", samples }));
    expect(text.toLowerCase()).toContain("hello");
  }, 60_000);

  test("the spoken reply keeps its 'can't' (a curly apostrophe once made Kokoro skip it)", () => {
    const spoken = audioOf(engine.handle({ id: 5, type: "speak", text: NOT_YET_REPLY }));
    const samples = new sherpa.LinearResampler(spoken.sampleRate, ASR_SAMPLE_RATE).flush(spoken.samples);
    const text = textOf(engine.handle({ id: 6, type: "transcribe", samples })).toLowerCase();
    expect(text).toMatch(/can'?t|cannot/);
    expect(text).toContain("later build");
  }, 60_000);

  /** What Parakeet hears when Kokoro says `text`. */
  function roundTrip(text: string): string {
    const spoken = audioOf(engine.handle({ id: 10, type: "speak", text }));
    const samples = new sherpa.LinearResampler(spoken.sampleRate, ASR_SAMPLE_RATE).flush(spoken.samples);
    return textOf(engine.handle({ id: 11, type: "transcribe", samples })).toLowerCase();
  }

  // Kokoro skips digits: "It is 3 PM" used to come out as "It is PM".
  test("numbers are spoken: 3 PM", () => {
    expect(roundTrip("It is 3 PM")).toMatch(/\b(3|three)\b/);
  }, 60_000);

  test("numbers are spoken: 10:30", () => {
    expect(roundTrip("Meeting at 10:30")).toMatch(/\b(10|ten)\b/);
  }, 60_000);

  // Kokoro's lexicon lacks most plurals and some contractions, and silently skipped them:
  // "I have questions about apps" came out as "I have about".
  test("words missing from Kokoro's lexicon are spoken: plurals, -ed, contractions, acronyms", () => {
    const heard = roundTrip("That's why the degrees and questions about apps were reviewed by the LLM.");
    for (const word of ["that's", "degrees", "questions", "apps", "reviewed", "llm"]) expect(heard.replace(/ /g, "")).toContain(word);
  }, 60_000);

  test("warm loads Parakeet and replies ok with no payload", () => {
    expect(createEngine(root).handle({ id: 12, type: "warm" })).toEqual({ id: 12, ok: true });
  }, 60_000);

  // Text with no known word used to SIGSEGV the whole process (exit 139): "123", "😀", "xyzzyq".
  // Run in-process on purpose: a segfault kills the test runner.
  const hostile = [
    "123", "😀", "xyzzyq", "!!!", "...", "???", "-", "—", "#", "$$$", "%", "&", "@", "+", "/", "*", "~", "^", "`", "|", "\\",
    "<>", "{}", "[]", "()", "'", '""', "✅", "😀😀😀 🎉", "🇮🇳", "∞", "½", "²", "١٢٣", "\u200b", "\u0000", "e\u0301",
    "नमस्ते", "こんにちは", "你好", "Привет", "مرحبا", "hello नमस्ते", "hello 你好 world", "qwrtp zzzkx",
    "a".repeat(500), "x".repeat(1000), "supercalifragilisticexpialidocious", "a ".repeat(150),
    "1e10", "0x1F", "3.14159265358979", "99999999999999999999999", "-0", "1/2/3/4/5", "$5.99", "#1 🚀 v2.0.1-beta",
    "The quick brown fox jumps over the lazy dog. ".repeat(7).slice(0, 300),
  ];
  test(`${hostile.length} hostile strings: audio or "${NOTHING_SPEAKABLE}", never a crash`, () => {
    expect(hostile.length).toBeGreaterThanOrEqual(30);
    for (const text of hostile) {
      const reply = engine.handle({ id: 13, type: "speak", text });
      if (reply.ok) expect("samples" in reply && reply.samples.length > 0).toBe(true);
      else expect({ text, error: reply.error }).toEqual({ text, error: NOTHING_SPEAKABLE });
    }
  }, 300_000);
});
