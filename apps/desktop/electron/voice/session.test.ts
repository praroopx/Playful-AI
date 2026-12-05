import { describe, expect, test } from "bun:test";
import { MAX_UTTERANCE_SAMPLES, NOT_YET_REPLY, type VoiceEvent } from "@desktop-agent/shared";
import { NOTHING_SPEAKABLE } from "./engine-protocol";
import { MIN_SPEECH_SAMPLES, VoiceSession, type VoiceSessionDeps } from "./session";

const speech = (n = MIN_SPEECH_SAMPLES) => new Float32Array(n).fill(0.1);

function setup(overrides: Partial<VoiceSessionDeps> = {}) {
  const events: VoiceEvent[] = [];
  let appEnded = 0;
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
    endedByApp: () => appEnded++,
    warm: () => {},
    ...overrides,
  });
  const types = () => events.map((e) => e.type);
  /** The id of the latest "listening" event (0 before any), as the renderer would remember it. */
  const turn = () => events.reduce((id, e) => (e.type === "listening" ? e.turn : id), 0);
  const audio = (chunk: Float32Array, id = turn()) => session.addAudio(id, chunk);
  const finish = (id = turn()) => session.end(id);
  return { session, events, types, transcribed, spoken, turn, audio, finish, appEnded: () => appEnded };
}

describe("VoiceSession", () => {
  test("one turn: listen, stop, transcribe, caption, then speak the honest reply", async () => {
    const { session, types, events, transcribed, spoken, audio, finish } = setup();
    await session.start();
    audio(speech(8000));
    audio(speech(8000));
    session.stop();
    await finish();
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "speaking"]);
    expect(events[3]).toEqual({ type: "heard", text: "turn on the lights" });
    expect(transcribed).toEqual([16_000]);
    expect(spoken).toEqual([NOT_YET_REPLY]);
  });

  test("the fixed reply is synthesised once and reused, so later replies start at once", async () => {
    const { session, spoken, types, audio, finish } = setup();
    for (let turn = 0; turn < 2; turn++) {
      await session.start();
      audio(speech());
      session.stop();
      await finish();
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
    const { session, types, transcribed, audio, finish } = setup();
    await session.start();
    audio(speech());
    session.cancel();
    await finish();
    expect(types()).toEqual(["listening", "cancelled"]);
    expect(transcribed).toEqual([]);
  });

  test("audio outside a turn is ignored", async () => {
    const { session, transcribed, audio, finish } = setup();
    audio(speech());
    await session.start();
    session.stop();
    await finish();
    expect(transcribed).toEqual([]);
  });

  test("too little audio is 'nothing heard' without running the model", async () => {
    const { session, types, transcribed, audio, finish } = setup();
    await session.start();
    audio(speech(MIN_SPEECH_SAMPLES - 1));
    session.stop();
    await finish();
    expect(types()).toEqual(["listening", "stopped", "nothing-heard"]);
    expect(transcribed).toEqual([]);
  });

  test("an empty transcript is 'nothing heard' and nothing is spoken", async () => {
    const { session, types, spoken, audio, finish } = setup({ transcribe: async () => "  " });
    await session.start();
    audio(speech());
    session.stop();
    await finish();
    expect(types()).toEqual(["listening", "stopped", "transcribing", "nothing-heard"]);
    expect(spoken).toEqual([]);
  });

  test("past 30 seconds main stops listening itself and drops the overflow", async () => {
    const { session, types, transcribed, audio, finish } = setup();
    await session.start();
    for (let sent = 0; sent < MAX_UTTERANCE_SAMPLES + 16_000; sent += 8000) audio(speech(8000));
    expect(types()).toEqual(["listening", "stopped"]);
    session.stop(); // the key release arrives later: no second "stopped"
    await finish();
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "speaking"]);
    expect(transcribed).toEqual([MAX_UTTERANCE_SAMPLES]);
  });

  test("a new hold while transcribing drops the old turn's result", async () => {
    let answer: (text: string) => void = () => {};
    const { session, types, audio, finish } = setup({ transcribe: () => new Promise((resolve) => (answer = resolve)) });
    await session.start();
    audio(speech());
    session.stop();
    const first = finish();
    await session.start();
    answer("stale words");
    await first;
    expect(types()).toEqual(["listening", "stopped", "transcribing", "listening"]);
  });

  test("an engine failure becomes 'unavailable: engine-error' and the next turn still works", async () => {
    let fail = true;
    const { session, events, types, audio, finish } = setup({
      transcribe: async () => {
        if (fail) throw new Error("boom");
        return "hello";
      },
    });
    await session.start();
    audio(speech());
    session.stop();
    await finish();
    expect(events.at(-1)).toEqual({ type: "unavailable", reason: "engine-error", detail: "boom" });
    fail = false;
    await session.start();
    audio(speech());
    session.stop();
    await finish();
    expect(types().slice(-4)).toEqual(["stopped", "transcribing", "heard", "speaking"]);
  });

  test("a key release that arrives while transcribing does not drop the result", async () => {
    const { session, types, audio, finish } = setup();
    await session.start();
    audio(speech());
    session.stop();
    const ending = finish();
    session.stop();
    await ending;
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "speaking"]);
  });

  test("end() without a stopped turn does nothing", async () => {
    const { events, finish } = setup();
    await finish();
    expect(events).toEqual([]);
  });

  test("every turn gets a new id on its listening event", async () => {
    const { session, events } = setup();
    await session.start();
    session.cancel();
    await session.start();
    const ids = events.flatMap((e) => (e.type === "listening" ? [e.turn] : []));
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBeGreaterThan(ids[0]);
  });

  test("late audio and a late end from an older turn never reach the new turn", async () => {
    const { session, audio, finish, transcribed, types } = setup();
    await session.start();
    session.stop();
    await session.start(); // a quick new hold while turn 1's last chunks are still in flight
    audio(speech(8000), 1);
    await finish(1);
    audio(speech(8000));
    session.stop();
    await finish();
    expect(transcribed).toEqual([8000]);
    expect(types().filter((t) => t === "transcribing")).toHaveLength(1);
  });

  test("a one-word command (0.3 s, like \"Stop\") is transcribed, not dropped", async () => {
    const { session, audio, finish, transcribed } = setup();
    await session.start();
    audio(speech(4800));
    session.stop();
    await finish();
    expect(transcribed).toEqual([4800]);
  });

  test("cancelVoice from the renderer (microphone lost) ends the turn and frees the key", async () => {
    const { session, types, appEnded, transcribed, finish, turn } = setup();
    await session.start();
    session.cancelVoice(99); // another turn: ignored
    expect(types()).toEqual(["listening"]);
    session.cancelVoice(turn());
    await finish();
    expect(types()).toEqual(["listening", "cancelled"]);
    expect(appEnded()).toBe(1);
    expect(transcribed).toEqual([]);
  });

  test("the key is freed when the app ends a turn, and not when the user does", async () => {
    const missing = setup({ modelsReady: () => false });
    await missing.session.start();
    expect(missing.appEnded()).toBe(1);

    const denied = setup({ microphoneAllowed: async () => false });
    await denied.session.start();
    expect(denied.appEnded()).toBe(1);

    const capped = setup();
    await capped.session.start();
    for (let sent = 0; sent < MAX_UTTERANCE_SAMPLES; sent += 8000) capped.audio(speech(8000));
    expect(capped.appEnded()).toBe(1);

    const normal = setup();
    await normal.session.start();
    normal.audio(speech());
    normal.session.stop();
    await normal.finish();
    normal.session.cancel();
    expect(normal.appEnded()).toBe(0);
  });

  test("the speech model warms up as soon as a turn starts, so it loads while you talk", async () => {
    let warmed = 0;
    const { session, types } = setup({ warm: () => void warmed++ });
    await session.start();
    expect(warmed).toBe(1);
    expect(types()).toEqual(["listening"]);
    const missing = setup({ warm: () => void warmed++, modelsReady: () => false });
    await missing.session.start();
    expect(warmed).toBe(1); // no models: nothing to warm
  });

  test("a reply with nothing speakable ends with an empty reply, so the caption still times out (review finding 2)", async () => {
    const { session, types, events, audio, finish } = setup({ speak: async () => Promise.reject(new Error(NOTHING_SPEAKABLE)) });
    await session.start();
    audio(speech());
    session.stop();
    await finish();
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "speaking"]);
    const last = events.at(-1);
    expect(last?.type === "speaking" && last.samples.length).toBe(0);
  });

  test("cancelling during the 250 ms tail tells the renderer (review finding 3)", async () => {
    const { session, types } = setup();
    await session.start();
    session.stop();
    session.cancel(); // sleep or unlock lands while the renderer is still flushing
    expect(types()).toEqual(["listening", "stopped", "cancelled"]);
  });

  test("a release while a second start waits on the microphone prompt never starts listening (review finding 5)", async () => {
    const answers: ((ok: boolean) => void)[] = [];
    const { session, types } = setup({ microphoneAllowed: () => new Promise((resolve) => answers.push(resolve)) });
    const first = session.start();
    const second = session.start(); // pressed again while macOS still asks
    answers[0](true);
    await first;
    session.stop(); // released while the second prompt is still open
    answers[1](true);
    await second;
    expect(types()).not.toContain("listening");
  });
});
