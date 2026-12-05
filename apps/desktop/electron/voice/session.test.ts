import { describe, expect, test } from "bun:test";
import { MAX_UTTERANCE_SAMPLES, NOT_YET_REPLY, type VoiceEvent } from "@desktop-agent/shared";
import { MIN_SPEECH_SAMPLES, VoiceSession, type VoiceSessionDeps } from "./session";

const speech = (n = MIN_SPEECH_SAMPLES) => new Float32Array(n).fill(0.1);

function setup(overrides: Partial<VoiceSessionDeps> = {}) {
  const events: VoiceEvent[] = [];
  const transcribed: number[] = [];
  const spoken: string[] = [];
  const session = new VoiceSession({
    send: (event) => events.push(event),
    modelsReady: () => true,
    microphoneAllowed: async () => true,
    transcribe: async (samples) => {
      transcribed.push(samples.length);
      return "turn on the lights";
    },
    speak: async (text) => {
      spoken.push(text);
      return { samples: new Float32Array(24_000), sampleRate: 24_000 };
    },
    ...overrides,
  });
  const types = () => events.map((e) => e.type);
  return { session, events, types, transcribed, spoken };
}

describe("VoiceSession", () => {
  test("one turn: listen, stop, transcribe, caption, then speak the honest reply", async () => {
    const { session, types, events, transcribed, spoken } = setup();
    await session.start();
    session.addAudio(speech(8000));
    session.addAudio(speech(8000));
    session.stop();
    await session.end();
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "speaking"]);
    expect(events[3]).toEqual({ type: "heard", text: "turn on the lights" });
    expect(transcribed).toEqual([16_000]);
    expect(spoken).toEqual([NOT_YET_REPLY]);
  });

  test("the fixed reply is synthesised once and reused, so later replies start at once", async () => {
    const { session, spoken, types } = setup();
    for (let turn = 0; turn < 2; turn++) {
      await session.start();
      session.addAudio(speech());
      session.stop();
      await session.end();
    }
    expect(spoken).toEqual([NOT_YET_REPLY]);
    expect(types().filter((t) => t === "speaking")).toHaveLength(2);
  });

  test("models missing: says so and never listens", async () => {
    const { session, events } = setup({ modelsReady: () => false });
    await session.start();
    expect(events).toEqual([{ type: "unavailable", reason: "models-missing" }]);
  });

  test("microphone refused by the OS: says so and never listens", async () => {
    const { session, events } = setup({ microphoneAllowed: async () => false });
    await session.start();
    expect(events).toEqual([{ type: "unavailable", reason: "microphone-denied" }]);
  });

  test("a cancelled hold discards the audio and transcribes nothing", async () => {
    const { session, types, transcribed } = setup();
    await session.start();
    session.addAudio(speech());
    session.cancel();
    await session.end();
    expect(types()).toEqual(["listening", "cancelled"]);
    expect(transcribed).toEqual([]);
  });

  test("audio outside a turn is ignored", async () => {
    const { session, transcribed } = setup();
    session.addAudio(speech());
    await session.start();
    session.stop();
    await session.end();
    expect(transcribed).toEqual([]);
  });

  test("too little audio is 'nothing heard' without running the model", async () => {
    const { session, types, transcribed } = setup();
    await session.start();
    session.addAudio(speech(MIN_SPEECH_SAMPLES - 1));
    session.stop();
    await session.end();
    expect(types()).toEqual(["listening", "stopped", "nothing-heard"]);
    expect(transcribed).toEqual([]);
  });

  test("an empty transcript is 'nothing heard' and nothing is spoken", async () => {
    const { session, types, spoken } = setup({ transcribe: async () => "  " });
    await session.start();
    session.addAudio(speech());
    session.stop();
    await session.end();
    expect(types()).toEqual(["listening", "stopped", "transcribing", "nothing-heard"]);
    expect(spoken).toEqual([]);
  });

  test("past 30 seconds main stops listening itself and drops the overflow", async () => {
    const { session, types, transcribed } = setup();
    await session.start();
    for (let sent = 0; sent < MAX_UTTERANCE_SAMPLES + 16_000; sent += 8000) session.addAudio(speech(8000));
    expect(types()).toEqual(["listening", "stopped"]);
    session.stop(); // the key release arrives later: no second "stopped"
    await session.end();
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "speaking"]);
    expect(transcribed).toEqual([MAX_UTTERANCE_SAMPLES]);
  });

  test("a new hold while transcribing drops the old turn's result", async () => {
    let finish: (text: string) => void = () => {};
    const { session, types } = setup({ transcribe: () => new Promise((resolve) => (finish = resolve)) });
    await session.start();
    session.addAudio(speech());
    session.stop();
    const first = session.end();
    await session.start();
    finish("stale words");
    await first;
    expect(types()).toEqual(["listening", "stopped", "transcribing", "listening"]);
  });

  test("an engine failure becomes 'unavailable: engine-error' and the next turn still works", async () => {
    let fail = true;
    const { session, events, types } = setup({
      transcribe: async () => {
        if (fail) throw new Error("boom");
        return "hello";
      },
    });
    await session.start();
    session.addAudio(speech());
    session.stop();
    await session.end();
    expect(events.at(-1)).toEqual({ type: "unavailable", reason: "engine-error", detail: "boom" });
    fail = false;
    await session.start();
    session.addAudio(speech());
    session.stop();
    await session.end();
    expect(types().slice(-4)).toEqual(["stopped", "transcribing", "heard", "speaking"]);
  });

  test("a key release that arrives while transcribing does not drop the result", async () => {
    const { session, types } = setup();
    await session.start();
    session.addAudio(speech());
    session.stop();
    const ending = session.end();
    session.stop();
    await ending;
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "speaking"]);
  });

  test("end() without a stopped turn does nothing", async () => {
    const { session, events } = setup();
    await session.end();
    expect(events).toEqual([]);
  });
});
