import { afterAll, describe, expect, test } from "bun:test";
import { NOT_YET_REPLY } from "@desktop-agent/shared";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createEngine, sherpa, type Sherpa } from "./engine";
import { ASR_SAMPLE_RATE, type EngineReply } from "./engine-protocol";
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
});
