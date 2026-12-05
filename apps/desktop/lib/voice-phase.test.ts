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
import { voiceCaption } from "./voice-copy";

const run = (inputs: VoicePhaseInput[], from: VoicePhaseState = VOICE_IDLE) =>
  inputs.reduce(voicePhaseReducer, from);

const speaking = { type: "speaking", sampleRate: 24_000, samples: new Float32Array(4), last: true } as const;
const sentence = { ...speaking, last: false } as const;

describe("voicePhaseReducer", () => {
  test("a full turn: listen, transcribe, hear, speak, linger, idle", () => {
    const heard = run([{ type: "listening", turn: 1 }, { type: "micLive" }, { type: "stopped" }, { type: "transcribing" }, { type: "heard", text: "hi" }]);
    expect(heard).toEqual({ phase: "heard", heard: "hi" });
    expect(holdMs(heard)).toBeNull(); // the caption waits for the reply, however slow Kokoro is
    const talking = voicePhaseReducer(heard, speaking);
    expect(talking).toEqual({ phase: "speaking", heard: "hi" });
    const lingering = voicePhaseReducer(talking, { type: "playbackEnded" });
    expect(lingering).toEqual({ phase: "heard", heard: "hi", replied: true });
    expect(holdMs(lingering)).toBe(CAPTION_MS);
    expect(voicePhaseReducer(lingering, { type: "captionExpired" })).toEqual(VOICE_IDLE);
  });

  test("listening starts the microphone; only its first frame makes it live", () => {
    const starting = run([{ type: "listening", turn: 1 }]);
    expect(starting).toEqual({ phase: "starting" });
    expect(voicePhaseReducer(starting, { type: "micLive" })).toEqual({ phase: "listening" });
  });

  test("micLive outside a starting turn changes nothing", () => {
    expect(voicePhaseReducer(VOICE_IDLE, { type: "micLive" })).toEqual(VOICE_IDLE);
    const heard = { phase: "heard", heard: "hi" } as const;
    expect(voicePhaseReducer(heard, { type: "micLive" })).toEqual(heard);
  });

  test("status-changed never touches the phase", () => {
    const listening = run([{ type: "listening", turn: 1 }, { type: "micLive" }]);
    expect(voicePhaseReducer(listening, { type: "status-changed" })).toBe(listening);
  });

  test("stopped keeps showing the turn until main says transcribing", () => {
    expect(run([{ type: "listening", turn: 1 }, { type: "micLive" }, { type: "stopped" }])).toEqual({ phase: "listening" });
    expect(run([{ type: "listening", turn: 1 }, { type: "stopped" }])).toEqual({ phase: "starting" });
  });

  test("listening clears the previous caption", () => {
    expect(run([{ type: "heard", text: "old" }, { type: "listening", turn: 1 }])).toEqual({ phase: "starting" });
  });

  test("cancelled returns to idle", () => {
    expect(run([{ type: "listening", turn: 1 }, { type: "cancelled" }])).toEqual(VOICE_IDLE);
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
    expect(voicePhaseReducer(down, { type: "listening", turn: 2 })).toEqual({ phase: "starting" });
  });

  test("stale timer and playback inputs do not disturb a new turn", () => {
    const listening = run([{ type: "listening", turn: 1 }, { type: "micLive" }]);
    expect(run([{ type: "captionExpired" }, { type: "playbackEnded" }], listening)).toEqual(listening);
  });

  test("an answered turn: heard, thinking, the answer grows, its sentences play, then it lingers", () => {
    const thinking = run([{ type: "heard", text: "what time is it" }, { type: "thinking" }]);
    expect(thinking).toEqual({ phase: "thinking", heard: "what time is it" });
    expect(holdMs(thinking)).toBeNull(); // however slow the brain is
    const first = run([{ type: "answer", text: "It is noon." }, sentence], thinking);
    expect(first).toEqual({ phase: "speaking", heard: "what time is it", answer: "It is noon." });
    const all = run([{ type: "answer", text: "It is noon. Lunch?" }, speaking], first);
    expect(all).toEqual({ phase: "speaking", heard: "what time is it", answer: "It is noon. Lunch?" });
    const lingering = voicePhaseReducer(all, { type: "playbackEnded" });
    expect(lingering).toEqual({ phase: "heard", heard: "what time is it", answer: "It is noon. Lunch?", replied: true });
    expect(holdMs(lingering)).toBe(CAPTION_MS);
  });

  test("audio that arrives before any answer text: speaking, the transcript stays, then the answer streams in", () => {
    const early = run([{ type: "heard", text: "hi" }, { type: "thinking" }, sentence]);
    expect(early).toEqual({ phase: "speaking", heard: "hi" });
    expect(voiceCaption(early)).toBe("“hi”");
    expect(holdMs(early)).toBeNull();
    const streaming = run([{ type: "answer", text: "Hello" }, { type: "answer", text: "Hello there." }], early);
    expect(streaming).toEqual({ phase: "speaking", heard: "hi", answer: "Hello there." });
    expect(voiceCaption(streaming)).toBe("Hello there.");
    expect(run([sentence, speaking, { type: "playbackEnded" }], streaming)).toEqual({ ...streaming, phase: "heard", replied: true });
  });

  test("an answer outside a thinking or speaking turn is stale and ignored", () => {
    const listening = run([{ type: "listening", turn: 1 }, { type: "micLive" }]);
    expect(voicePhaseReducer(listening, { type: "answer", text: "late" })).toEqual(listening);
    expect(voicePhaseReducer(VOICE_IDLE, { type: "answer", text: "late" })).toEqual(VOICE_IDLE);
  });

  test("cancelled (Escape) drops the answer mid-reply", () => {
    expect(run([{ type: "thinking" }, { type: "answer", text: "a" }, sentence, { type: "cancelled" }])).toEqual(VOICE_IDLE);
  });

  test("a brain error keeps its plain-English detail for the caption", () => {
    const down = run([{ type: "heard", text: "hi" }, { type: "thinking" }, { type: "unavailable", reason: "brain-error", detail: "Groq is busy." }]);
    expect(down).toEqual({ phase: "unavailable", reason: "brain-error", detail: "Groq is busy." });
  });

  test("only heard and nothing-heard hold on a timer", () => {
    expect(holdMs(VOICE_IDLE)).toBeNull();
    expect(holdMs({ phase: "speaking", heard: "hi" })).toBeNull();
    expect(holdMs({ phase: "listening" })).toBeNull();
    expect(holdMs({ phase: "starting" })).toBeNull();
  });
});
