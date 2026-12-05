import { describe, expect, test } from "bun:test";
import { parseInput } from "./ipc";
import { MAX_CHUNK_SAMPLES, SpeakTextSchema, VoiceAccessRequestSchema, VoiceAudioChunkSchema, VoiceStatusSchema, VoiceTurnSchema } from "./voice";

describe("VoiceAudioChunkSchema", () => {
  test("accepts a half-second chunk of in-range samples", () => {
    const chunk = new Float32Array(MAX_CHUNK_SAMPLES).fill(0.25);
    expect(parseInput(VoiceAudioChunkSchema, chunk)).toBe(chunk);
  });

  test("rejects anything that is not a Float32Array", () => {
    expect(() => parseInput(VoiceAudioChunkSchema, [0.1, 0.2])).toThrow(/^Invalid IPC input:/);
    expect(() => parseInput(VoiceAudioChunkSchema, new Float64Array(4))).toThrow(/^Invalid IPC input:/);
  });

  test("rejects empty and oversized chunks", () => {
    expect(() => parseInput(VoiceAudioChunkSchema, new Float32Array(0))).toThrow(/^Invalid IPC input:/);
    expect(() => parseInput(VoiceAudioChunkSchema, new Float32Array(MAX_CHUNK_SAMPLES + 1))).toThrow(/^Invalid IPC input:/);
  });

  test("rejects out-of-range and non-finite samples", () => {
    expect(() => parseInput(VoiceAudioChunkSchema, Float32Array.of(0, 1.5))).toThrow(/^Invalid IPC input:/);
    expect(() => parseInput(VoiceAudioChunkSchema, Float32Array.of(0, Number.NaN))).toThrow(/^Invalid IPC input:/);
  });
});

describe("SpeakTextSchema", () => {
  test("accepts short text and rejects empty or overlong text", () => {
    expect(parseInput(SpeakTextSchema, "  Hello.  ")).toBe("Hello.");
    expect(() => parseInput(SpeakTextSchema, "   ")).toThrow(/^Invalid IPC input:/);
    expect(() => parseInput(SpeakTextSchema, "a".repeat(301))).toThrow(/^Invalid IPC input:/);
  });
});

describe("VoiceStatusSchema", () => {
  test("describes shortcut, hold or toggle mode, and whether models are installed", () => {
    expect(VoiceStatusSchema.safeParse({ accelerator: "Alt+Space", registered: true, mode: "hold", models: "ready" }).success).toBe(true);
    expect(VoiceStatusSchema.safeParse({ accelerator: "Alt+Space", registered: true, mode: "push", models: "ready" }).success).toBe(false);
  });
});

describe("Task 8 contract", () => {
  test("a voice turn id is a positive whole number", () => {
    expect(parseInput(VoiceTurnSchema, 3)).toBe(3);
    for (const bad of [0, -1, 1.5, "3", null]) expect(() => parseInput(VoiceTurnSchema, bad)).toThrow(/^Invalid IPC input:/);
  });

  test("voice access requests name one of two fixed actions, never a URL", () => {
    expect(parseInput(VoiceAccessRequestSchema, "accessibility")).toBe("accessibility");
    expect(parseInput(VoiceAccessRequestSchema, "microphone-settings")).toBe("microphone-settings");
    expect(() => parseInput(VoiceAccessRequestSchema, "x-apple.systempreferences:evil")).toThrow(/^Invalid IPC input:/);
  });
});
