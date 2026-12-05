import { describe, expect, test } from "bun:test";
import {
  CAPTION_MS,
  NOTHING_HEARD_MS,
  VOICE_IDLE,
  holdMs,
  voicePhaseReducer,
  type VoicePhaseInput,
  type VoicePhaseState,
} from "./voice-phase";

const run = (inputs: VoicePhaseInput[], from: VoicePhaseState = VOICE_IDLE) =>
  inputs.reduce(voicePhaseReducer, from);

const speaking = { type: "speaking", sampleRate: 24_000, samples: new Float32Array(4) } as const;

describe("voicePhaseReducer", () => {
  test("a full turn: listen, transcribe, hear, speak, linger, idle", () => {
    const heard = run([{ type: "listening" }, { type: "stopped" }, { type: "transcribing" }, { type: "heard", text: "hi" }]);
    expect(heard).toEqual({ phase: "heard", heard: "hi" });
    expect(holdMs(heard)).toBeNull(); // the caption waits for the reply, however slow Kokoro is
    const talking = voicePhaseReducer(heard, speaking);
    expect(talking).toEqual({ phase: "speaking", heard: "hi" });
    const lingering = voicePhaseReducer(talking, { type: "playbackEnded" });
    expect(lingering).toEqual({ phase: "heard", heard: "hi", replied: true });
    expect(holdMs(lingering)).toBe(CAPTION_MS);
    expect(voicePhaseReducer(lingering, { type: "captionExpired" })).toEqual(VOICE_IDLE);
  });

  test("stopped keeps showing listening until main says transcribing", () => {
    expect(run([{ type: "listening" }, { type: "stopped" }])).toEqual({ phase: "listening" });
  });

  test("listening clears the previous caption", () => {
    expect(run([{ type: "heard", text: "old" }, { type: "listening" }])).toEqual({ phase: "listening" });
  });

  test("cancelled returns to idle", () => {
    expect(run([{ type: "listening" }, { type: "cancelled" }])).toEqual(VOICE_IDLE);
  });

  test("nothing-heard shows briefly then idles", () => {
    const state = run([{ type: "transcribing" }, { type: "nothing-heard" }]);
    expect(state).toEqual({ phase: "nothing-heard" });
    expect(holdMs(state)).toBe(NOTHING_HEARD_MS);
    expect(voicePhaseReducer(state, { type: "captionExpired" })).toEqual(VOICE_IDLE);
  });

  test("speech with no caption idles when playback ends", () => {
    expect(run([speaking, { type: "playbackEnded" }])).toEqual(VOICE_IDLE);
  });

  test("unavailable explains itself in the caption, ignores stray events, then rests", () => {
    const down = voicePhaseReducer(VOICE_IDLE, { type: "unavailable", reason: "microphone-denied" });
    expect(down).toEqual({ phase: "unavailable", reason: "microphone-denied" });
    expect(holdMs(down)).toBe(CAPTION_MS);
    expect(run([{ type: "stopped" }, { type: "nothing-heard" }, speaking], down)).toEqual(down);
    expect(voicePhaseReducer(down, { type: "captionExpired" })).toEqual(VOICE_IDLE);
    expect(voicePhaseReducer(down, { type: "listening" })).toEqual({ phase: "listening" });
  });

  test("stale timer and playback inputs do not disturb a new turn", () => {
    const listening = run([{ type: "listening" }]);
    expect(run([{ type: "captionExpired" }, { type: "playbackEnded" }], listening)).toEqual(listening);
  });

  test("only heard and nothing-heard hold on a timer", () => {
    expect(holdMs(VOICE_IDLE)).toBeNull();
    expect(holdMs({ phase: "speaking", heard: "hi" })).toBeNull();
    expect(holdMs({ phase: "listening" })).toBeNull();
  });
});
