import { describe, expect, test } from "bun:test";
import type { VoiceStatus } from "@desktop-agent/shared";
import { voiceCaption, voiceHint } from "./voice-copy";

const ready: VoiceStatus = { accelerator: "Alt+Space", registered: true, mode: "hold", models: "ready" };

describe("voiceHint", () => {
  test("before main answers, only the task box is offered", () => {
    expect(voiceHint(null, null)).toBe("Type a task and press Return.");
  });
  test("hold mode", () => {
    expect(voiceHint(ready, "⌥ Space")).toBe("Hold ⌥ Space and talk, or type a task.");
  });
  test("toggle mode (no Accessibility permission) says how to stop", () => {
    expect(voiceHint({ ...ready, mode: "toggle" }, "⌥ Space")).toBe("Press ⌥ Space to talk and again to stop, or type a task.");
  });
  test("missing models name the command that installs them", () => {
    expect(voiceHint({ ...ready, models: "missing" }, "⌥ Space")).toBe("Voice needs its models: run bun run voice:models.");
  });
  test("a shortcut owned by another app", () => {
    expect(voiceHint({ ...ready, registered: false }, "⌥ Space")).toBe("⌥ Space is taken by another app, so voice can’t use it yet.");
  });
});

describe("voiceCaption", () => {
  test("shows what was heard, quoted, while heard or speaking", () => {
    expect(voiceCaption({ phase: "heard", heard: "turn on the lights" })).toBe("“turn on the lights”");
    expect(voiceCaption({ phase: "speaking", heard: "hi" })).toBe("“hi”");
  });
  test("nothing heard and every unavailable reason get a plain sentence", () => {
    expect(voiceCaption({ phase: "nothing-heard" })).toBe("I didn’t catch that.");
    expect(voiceCaption({ phase: "unavailable", reason: "models-missing" })).toBe("Voice models aren’t installed. Run bun run voice:models.");
    expect(voiceCaption({ phase: "unavailable", reason: "microphone-denied" })).toBe("I can’t hear you. Allow the microphone for Playful AI in your system settings.");
    expect(voiceCaption({ phase: "unavailable", reason: "engine-error" })).toBe("Voice hit a snag. Try again.");
  });
  test("no caption while idle, listening or transcribing", () => {
    expect(voiceCaption({ phase: "idle" })).toBeNull();
    expect(voiceCaption({ phase: "listening" })).toBeNull();
    expect(voiceCaption({ phase: "transcribing" })).toBeNull();
    expect(voiceCaption({ phase: "speaking" })).toBeNull();
  });
});
