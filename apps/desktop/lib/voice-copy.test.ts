import { describe, expect, test } from "bun:test";
import { NOT_YET_REPLY, type VoiceStatus } from "@desktop-agent/shared";
import { panelLine, voiceCaption, voiceHint, type PanelLineInput } from "./voice-copy";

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
    expect(voiceCaption({ phase: "unavailable", reason: "microphone-lost" })).toBe("I lost the microphone. Check it’s connected, then try again.");
  });
  test("no caption while idle, listening or transcribing", () => {
    expect(voiceCaption({ phase: "idle" })).toBeNull();
    expect(voiceCaption({ phase: "starting" })).toBeNull();
    expect(voiceCaption({ phase: "listening" })).toBeNull();
    expect(voiceCaption({ phase: "transcribing" })).toBeNull();
    expect(voiceCaption({ phase: "speaking" })).toBeNull();
  });
});

describe("panelLine", () => {
  const base: PanelLineInput = {
    voice: { phase: "idle" },
    status: ready,
    label: "⌥ Space",
    platform: "darwin",
    micDenied: false,
    replied: false,
  };
  const line = (over: Partial<PanelLineInput>) => panelLine({ ...base, ...over });

  test("with nothing to report it is the muted hint", () => {
    expect(line({})).toEqual({ text: "Hold ⌥ Space and talk, or type a task.", strong: false, action: null });
  });
  test("a voice result replaces the hint while it lasts", () => {
    expect(line({ voice: { phase: "heard", heard: "hi" } })).toEqual({ text: "“hi”", strong: true, action: null });
    expect(line({ voice: { phase: "nothing-heard" } }).text).toBe("I didn’t catch that.");
    expect(line({ voice: { phase: "unavailable", reason: "microphone-lost" } }).text).toBe(
      "I lost the microphone. Check it’s connected, then try again.",
    );
  });
  test("a voice result wins over the typed-task reply, which wins over the hint", () => {
    expect(line({ replied: true, voice: { phase: "speaking", heard: "hi" } }).text).toBe("“hi”");
    expect(line({ replied: true })).toEqual({ text: NOT_YET_REPLY, strong: true, action: null });
  });
  test("a refused microphone offers its settings, and stays until the microphone works", () => {
    const settings = { text: "I can’t hear you.", strong: false, action: { label: "Open microphone settings", request: "microphone-settings" } } as const;
    expect(line({ voice: { phase: "unavailable", reason: "microphone-denied" } })).toEqual(settings);
    expect(line({ micDenied: true })).toEqual(settings);
    expect(line({ micDenied: true, replied: true }).text).toBe(NOT_YET_REPLY);
  });
  test("toggle mode on a Mac offers hold-to-talk", () => {
    expect(line({ status: { ...ready, mode: "toggle" } })).toEqual({
      text: "Press ⌥ Space to talk, again to stop.",
      strong: false,
      action: { label: "Enable hold-to-talk", request: "accessibility" },
    });
  });
  test("toggle mode elsewhere, or when voice can't run anyway, has no button", () => {
    expect(line({ status: { ...ready, mode: "toggle" }, platform: "win32" }).action).toBeNull();
    expect(line({ status: { ...ready, mode: "toggle", models: "missing" } }).action).toBeNull();
    expect(line({ status: { ...ready, mode: "toggle", registered: false } }).action).toBeNull();
  });
});
