import { describe, expect, test } from "bun:test";
import { MAX_UTTERANCE_SAMPLES, type VoiceEvent } from "@desktop-agent/shared";
import { BrainError } from "../brain/brain";
import type { ReplyPart } from "../brain/responder";
import { FOLLOW_UP_SILENCE_SAMPLES, FOLLOW_UP_WAIT_MS, MIN_SPEECH_SAMPLES, VoiceSession, type VoiceSessionDeps } from "./session";

const speech = (n = MIN_SPEECH_SAMPLES) => new Float32Array(n).fill(0.1);

function setup(overrides: Partial<VoiceSessionDeps> = {}) {
  const events: VoiceEvent[] = [];
  let appEnded = 0;
  const transcribed: number[] = [];
  const asked: string[] = [];
  const busy: boolean[] = [];
  const timers: { run: () => void; ms: number; cancelled: boolean }[] = [];
  const session = new VoiceSession({
    send: (event) => events.push(event),
    modelsReady: () => true,
    microphoneAllowed: async () => true,
    transcribe: async (samples) => {
      transcribed.push(samples.length);
      return "turn on the lights";
    },
    respond: async function* (transcript: string): AsyncIterable<ReplyPart> {
      asked.push(transcript);
      yield { answer: "Lights are a job for later." };
      yield { audio: { samples: new Float32Array(24_000), sampleRate: 24_000 } };
    },
    busy: (b) => void busy.push(b),
    now: () => 0,
    later: (run, ms) => {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => void (timer.cancelled = true);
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
  return { session, events, types, transcribed, asked, busy, timers, turn, audio, finish, appEnded: () => appEnded };
}

describe("VoiceSession", () => {
  test("one turn: listen, stop, transcribe, caption, think, then stream the answer and its audio", async () => {
    const { session, types, events, transcribed, asked, audio, finish } = setup();
    await session.start();
    audio(speech(8000));
    audio(speech(8000));
    session.stop();
    await finish();
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "thinking", "answer", "speaking", "speaking"]);
    expect(events[3]).toEqual({ type: "heard", text: "turn on the lights" });
    expect(events[5]).toEqual({ type: "answer", text: "Lights are a job for later." });
    expect(events.filter((e) => e.type === "speaking").map((e) => e.type === "speaking" && [e.samples.length, e.last])).toEqual([[24_000, false], [0, true]]);
    expect(transcribed).toEqual([16_000]);
    expect(asked).toEqual(["turn on the lights"]);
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
    const { session, types, asked, audio, finish } = setup({ transcribe: async () => "  " });
    await session.start();
    audio(speech());
    session.stop();
    await finish();
    expect(types()).toEqual(["listening", "stopped", "transcribing", "nothing-heard"]);
    expect(asked).toEqual([]);
  });

  test("past 30 seconds main stops listening itself and drops the overflow", async () => {
    const { session, types, transcribed, audio, finish } = setup();
    await session.start();
    for (let sent = 0; sent < MAX_UTTERANCE_SAMPLES + 16_000; sent += 8000) audio(speech(8000));
    expect(types()).toEqual(["listening", "stopped"]);
    session.stop(); // the key release arrives later: no second "stopped"
    await finish();
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "thinking", "answer", "speaking", "speaking"]);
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
    expect(types().slice(-7)).toEqual(["stopped", "transcribing", "heard", "thinking", "answer", "speaking", "speaking"]);
  });

  test("a key release that arrives while transcribing does not drop the result", async () => {
    const { session, types, audio, finish } = setup();
    await session.start();
    audio(speech());
    session.stop();
    const ending = finish();
    session.stop();
    await ending;
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "thinking", "answer", "speaking", "speaking"]);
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

  test("a reply with no audio (nothing speakable) still ends with an empty last chunk, so the caption times out", async () => {
    const { session, events, audio, finish } = setup({
      respond: async function* () {
        yield { answer: "😀" };
      },
    });
    await session.start();
    audio(speech());
    session.stop();
    await finish();
    const last = events.at(-1);
    expect(last?.type === "speaking" && [last.samples.length, last.last]).toEqual([0, true]);
  });

  test("a brain failure shows its plain-English message", async () => {
    const { session, events, busy, audio, finish } = setup({
      respond: async function* (): AsyncIterable<ReplyPart> {
        throw new BrainError("rate-limit", "Groq’s limit is reached. Try again in 12 seconds.");
      },
    });
    await session.start();
    audio(speech());
    session.stop();
    await finish();
    expect(events.at(-1)).toEqual({ type: "unavailable", reason: "brain-error", detail: "Groq’s limit is reached. Try again in 12 seconds." });
    expect(busy.at(-1)).toBe(false);
  });

  test("Escape (interrupt) mid-answer aborts the brain, says cancelled, and nothing more is sent", async () => {
    let signal: AbortSignal | undefined;
    let next: () => void = () => {};
    const { session, types, busy, audio, finish } = setup({
      respond: async function* (_t: string, s: AbortSignal): AsyncIterable<ReplyPart> {
        signal = s;
        yield { answer: "One." };
        await new Promise<void>((resolve) => (next = resolve));
        yield { answer: "One. Two." };
      },
    });
    await session.start();
    audio(speech());
    session.stop();
    const ending = finish();
    await Bun.sleep(0);
    session.interrupt();
    next();
    await ending;
    expect(signal?.aborted).toBe(true);
    expect(types()).toEqual(["listening", "stopped", "transcribing", "heard", "thinking", "answer", "cancelled"]);
    expect(busy.at(-1)).toBe(false);
  });

  test("Escape while listening cancels the turn and frees the key", async () => {
    const { session, types, appEnded } = setup();
    await session.start();
    session.interrupt();
    expect(types()).toEqual(["listening", "cancelled"]);
    expect(appEnded()).toBe(1);
  });

  test("Escape when nothing is happening does nothing", () => {
    const { session, events } = setup();
    session.interrupt();
    expect(events).toEqual([]);
  });

  test("busy from listening until the reply has had time to play, so Escape is only claimed meanwhile", async () => {
    const { session, busy, timers, audio, finish } = setup();
    await session.start();
    expect(busy).toEqual([true]);
    audio(speech());
    session.stop();
    await finish();
    expect(busy).toEqual([true]); // the reply is still playing in the renderer
    expect(timers.at(-1)?.ms).toBeGreaterThanOrEqual(1000); // one second of audio
    timers.at(-1)?.run();
    expect(busy).toEqual([true, false]);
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

  test("sleep or unlock (cancel) during an answer aborts it and tells the renderer (review finding 1)", async () => {
    let signal: AbortSignal | undefined;
    let next: () => void = () => {};
    const { session, types, busy, audio, finish } = setup({
      respond: async function* (_t: string, s: AbortSignal): AsyncIterable<ReplyPart> {
        signal = s;
        yield { answer: "One." };
        await new Promise<void>((resolve) => (next = resolve));
      },
    });
    await session.start();
    audio(speech());
    session.stop();
    const ending = finish();
    await Bun.sleep(0);
    session.cancel();
    next();
    await ending;
    expect(signal?.aborted).toBe(true);
    expect(types().at(-1)).toBe("cancelled");
    expect(busy.at(-1)).toBe(false);
  });

  test("busy lasts until the last sentence has played, even when sentences arrive late (review finding 4)", async () => {
    let clock = 0;
    const second = { samples: new Float32Array(48_000), sampleRate: 24_000 }; // 2 s
    const { session, timers, audio, finish } = setup({
      now: () => clock,
      respond: async function* (): AsyncIterable<ReplyPart> {
        clock = 0;
        yield { audio: second }; // plays 0-2 s
        clock = 3000; // Kokoro was slow: the next sentence arrives after the first finished
        yield { audio: second }; // plays 3-5 s
      },
    });
    await session.start();
    audio(speech());
    session.stop();
    await finish();
    expect(timers.at(-1)?.ms).toBeGreaterThanOrEqual(2000); // released at about 5 s, not 4 s
  });
});

// User, 2026-12-06: "if he asked me a question he should automatically activate the voice for my response".
describe("a spoken question opens the microphone again for the answer", () => {
  const asking = (answer: string): Partial<VoiceSessionDeps> => ({
    respond: async function* (): AsyncIterable<ReplyPart> {
      yield { answer };
      yield { audio: { samples: new Float32Array(24_000), sampleRate: 24_000 } };
    },
  });
  const quiet = (n: number) => new Float32Array(n);
  /** One spoken turn up to the end of its reply; then the reply's "played" timer is run. */
  async function askAndPlay(t: ReturnType<typeof setup>) {
    await t.session.start();
    t.audio(speech(8000));
    t.session.stop();
    await t.finish();
    t.timers.at(-1)!.run(); // the reply has had time to play
    await Bun.sleep(0); // start() waits for the microphone check
  }

  test("a reply ending in “?” listens again once it has played, as a new turn", async () => {
    const t = setup(asking("Website or app?"));
    await askAndPlay(t);
    expect(t.types().filter((x) => x === "listening")).toHaveLength(2);
    expect(t.turn()).toBe(2);
    expect(t.busy.at(-1)).toBe(true); // Escape stays claimed, so it can close the microphone
  });

  test("a reply that is not a question does not open the microphone", async () => {
    const t = setup(asking("Done."));
    await askAndPlay(t);
    expect(t.types().filter((x) => x === "listening")).toHaveLength(1);
    expect(t.busy.at(-1)).toBe(false);
  });

  test("it stops by itself once the user has spoken and gone quiet, then answers as usual", async () => {
    const t = setup(asking("Website or app?"));
    await askAndPlay(t);
    t.audio(quiet(4000)); // before they start talking
    t.audio(speech(8000));
    t.audio(quiet(FOLLOW_UP_SILENCE_SAMPLES - 1));
    expect(t.types().at(-1)).toBe("listening"); // not quite long enough
    t.audio(quiet(1));
    expect(t.types().at(-1)).toBe("stopped");
    await t.finish();
    expect(t.transcribed).toHaveLength(2); // the answer was transcribed like any other turn
  });

  test("nothing said: the microphone closes quietly and nothing is transcribed", async () => {
    const t = setup(asking("Website or app?"));
    await askAndPlay(t);
    const wait = t.timers.find((x) => x.ms === FOLLOW_UP_WAIT_MS)!;
    t.audio(quiet(16_000));
    wait.run();
    expect(t.types().at(-1)).toBe("cancelled");
    expect(t.transcribed).toHaveLength(1);
    expect(t.busy.at(-1)).toBe(false);
  });

  test("once they have started talking, the wait timer no longer closes it", async () => {
    const t = setup(asking("Website or app?"));
    await askAndPlay(t);
    t.audio(speech(8000));
    t.timers.find((x) => x.ms === FOLLOW_UP_WAIT_MS)!.run();
    expect(t.types().at(-1)).toBe("listening");
  });

  test("Escape during the question: no follow-up", async () => {
    const t = setup(asking("Website or app?"));
    await t.session.start();
    t.audio(speech(8000));
    t.session.stop();
    await t.finish();
    t.session.interrupt();
    t.timers.at(-1)!.run(); // the reply's timer, even if it still fires
    await Bun.sleep(0);
    expect(t.types().filter((x) => x === "listening")).toHaveLength(1);
  });

  test("a held key's turn never ends by itself on silence", async () => {
    const t = setup();
    await t.session.start();
    t.audio(speech(8000));
    t.audio(quiet(FOLLOW_UP_SILENCE_SAMPLES * 2));
    expect(t.types().at(-1)).toBe("listening");
  });
});
