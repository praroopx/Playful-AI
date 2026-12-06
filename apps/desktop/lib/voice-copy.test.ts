import { describe, expect, test } from "bun:test";
import { BRAIN_MODEL, FALLBACK_MODEL, NOT_YET_REPLY, type BrainStatus, type VoiceStatus } from "@desktop-agent/shared";
import { CAPTION_CHARS, LINE_CHARS, captionTail, panelLine, voiceCaption, voiceHint, type PanelLineInput, keyErrorLine, brainPrivacy } from "./voice-copy";

const none: BrainStatus = { configured: false, source: "none", model: BRAIN_MODEL, fallback: { configured: false, source: "none", model: FALLBACK_MODEL } };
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
  test("while thinking it shows the transcript, then the answer once it arrives", () => {
    expect(voiceCaption({ phase: "thinking", heard: "hi" })).toBe("“hi”");
    expect(voiceCaption({ phase: "thinking", heard: "hi", answer: "Hello." })).toBe("Hello.");
    expect(voiceCaption({ phase: "speaking", heard: "hi", answer: "Hello." })).toBe("Hello.");
    expect(voiceCaption({ phase: "heard", heard: "hi", answer: "Hello.", replied: true })).toBe("Hello.");
  });
  test("a brain error shows main's plain-English detail as-is; other details never show", () => {
    expect(voiceCaption({ phase: "unavailable", reason: "brain-error", detail: "Groq is busy. Try again in a minute." })).toBe(
      "Groq is busy. Try again in a minute.",
    );
    expect(voiceCaption({ phase: "unavailable", reason: "brain-error" })).toBe("Answers hit a snag. Try again.");
    expect(voiceCaption({ phase: "unavailable", reason: "engine-error", detail: "Error: no worklet" })).toBe("Voice hit a snag. Try again.");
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
    reply: null,
    brain: null,
    keyEntry: null,
  };
  const line = (over: Partial<PanelLineInput>) => panelLine({ ...base, ...over });

  test("a paused task's line (P4): a resumed run going, or main's last words; voice and the key field still come first", () => {
    const task = { text: "Carrying on. Esc stops.", strong: false };
    expect(line({ task })).toEqual({ text: "Carrying on. Esc stops.", strong: false, action: null });
    expect(line({ task, reply: { ok: true, text: "An answer." } })).toMatchObject({ text: "Carrying on. Esc stops." });
    expect(line({ task, keyEntry: "editing" })).not.toMatchObject({ text: "Carrying on. Esc stops." });
    expect(line({ task, voice: { phase: "heard", heard: "hello" } })).toMatchObject({ text: "“hello”" });
  });

  test("with nothing to report there is no line: how to talk is the keycap in the box", () => {
    expect(line({})).toBeNull();
    expect(line({ status: null, label: null })).toBeNull();
    expect(line({ status: { ...ready, mode: "toggle" }, platform: "win32" })).toBeNull();
  });
  test("a voice shortcut that can't work is still said, without a button", () => {
    expect(line({ status: { ...ready, models: "missing" } })).toEqual({ text: "Voice needs its models: run bun run voice:models.", strong: false, action: null });
    expect(line({ status: { ...ready, registered: false } })).toEqual({
      text: "⌥ Space is taken by another app, so voice can’t use it yet.",
      strong: false,
      action: null,
    });
  });
  test("a voice result replaces the hint while it lasts", () => {
    expect(line({ voice: { phase: "heard", heard: "hi" } })).toEqual({ text: "“hi”", strong: true, action: null });
    expect(line({ voice: { phase: "nothing-heard" } })?.text).toBe("I didn’t catch that.");
    expect(line({ voice: { phase: "unavailable", reason: "microphone-lost" } })?.text).toBe(
      "I lost the microphone. Check it’s connected, then try again.",
    );
  });
  test("a voice result wins over the typed-task reply, which wins over the hint", () => {
    expect(line({ reply: "not-yet", voice: { phase: "speaking", heard: "hi" } })?.text).toBe("“hi”");
    expect(line({ reply: "not-yet" })).toEqual({ text: NOT_YET_REPLY, strong: true, action: null });
  });
  test("a refused microphone offers its settings, and stays until the microphone works", () => {
    const settings = { text: "I can’t hear you.", strong: false, action: { label: "Open microphone settings", request: "microphone-settings" } } as const;
    expect(line({ voice: { phase: "unavailable", reason: "microphone-denied" } })).toEqual(settings);
    expect(line({ micDenied: true })).toEqual(settings);
    expect(line({ micDenied: true, reply: "not-yet" })?.text).toBe(NOT_YET_REPLY);
  });
  test("a typed task: Thinking… (muted), then the answer or the error (Eye White)", () => {
    expect(line({ reply: "thinking" })).toEqual({ text: "Thinking…", strong: false, action: null });
    expect(line({ reply: { ok: true, text: "It is noon." } })).toEqual({ text: "It is noon.", strong: true, action: null });
    expect(line({ reply: { ok: false, message: "Groq is busy." } })).toEqual({ text: "Groq is busy.", strong: true, action: null });
    expect(line({ reply: "thinking", voice: { phase: "heard", heard: "hi" } })?.text).toBe("“hi”");
  });
  test("without a key the panel stays bare: no \"Add Groq key\" button (the user removed it, 2026-12-05)", () => {
    expect(line({ brain: none })).toBeNull();
    expect(line({ brain: none, reply: "not-yet" })).toEqual({ text: NOT_YET_REPLY, strong: true, action: null });
  });
  test("with a key there is no line (what is sent is the box's tooltip), unless the key was saved in the panel and can be removed there", () => {
    expect(line({ brain: { ...none, configured: true, source: "keychain" } })).toEqual({
      text: "Only the text you say or type goes to Groq.",
      strong: false,
      action: { label: "Remove key", request: "remove-key" },
    });
    expect(line({ brain: { ...none, configured: true, source: "env" } })).toBeNull();
  });
  test("the voice setup offers win over the Groq line", () => {
    expect(line({ brain: none, micDenied: true })?.action?.request).toBe("microphone-settings");
    expect(line({ brain: none, status: { ...ready, mode: "toggle" } })?.action?.request).toBe("accessibility");
  });
  test("while the key field is open: what is sent, or why the key was refused", () => {
    expect(line({ brain: none, keyEntry: "editing" })).toEqual({ text: "Only the text you say or type goes to Groq.", strong: false, action: null });
    expect(line({ brain: none, keyEntry: "invalid" })).toEqual({ text: "That doesn’t look like a Groq or GLM key.", strong: true, action: null });
  });
  describe("Groq rate-limited without a backup key", () => {
    const limit = "Groq’s limit is reached. Try again in 12 seconds.";
    const groq: BrainStatus = { ...none, configured: true, source: "env" };
    const backup = { label: "Add backup key", request: "add-key" } as const;
    test("a typed task's failed answer offers the backup key field", () => {
      expect(line({ brain: groq, reply: { ok: false, message: limit } })).toEqual({ text: limit, strong: true, action: backup });
    });
    test("a spoken task's brain error offers it too", () => {
      expect(line({ brain: groq, voice: { phase: "unavailable", reason: "brain-error", detail: limit } })).toEqual({ text: limit, strong: true, action: backup });
    });
    test("not once the backup is configured, nor for other failures or an answer that merely says the words", () => {
      const both: BrainStatus = { ...groq, fallback: { ...groq.fallback, configured: true, source: "keychain" } };
      expect(line({ brain: both, reply: { ok: false, message: limit } })?.action).toBeNull();
      expect(line({ brain: groq, reply: { ok: false, message: "Groq is busy." } })?.action).toBeNull();
      expect(line({ brain: groq, reply: { ok: true, text: "The speed limit is reached at 60." } })?.action).toBeNull();
      expect(line({ brain: null, reply: { ok: false, message: limit } })?.action).toBeNull();
    });
  });
  test("a GLM key saved in the panel adds no line of its own", () => {
    expect(line({ brain: { ...none, configured: true, source: "env", fallback: { ...none.fallback, configured: true, source: "keychain" } } })).toBeNull();
  });
  test("toggle mode on a Mac offers hold-to-talk", () => {
    expect(line({ status: { ...ready, mode: "toggle" } })).toEqual({
      text: "Press ⌥ Space to talk, again to stop.",
      strong: false,
      action: { label: "Enable hold-to-talk", request: "accessibility" },
    });
  });
  test("toggle mode elsewhere, or when voice can't run anyway, has no button", () => {
    expect(line({ status: { ...ready, mode: "toggle" }, platform: "win32" })).toBeNull();
    expect(line({ status: { ...ready, mode: "toggle", models: "missing" } })?.action).toBeNull();
    expect(line({ status: { ...ready, mode: "toggle", registered: false } })?.action).toBeNull();
  });
});

test("a refused key says why: not a Groq or GLM key, or this computer cannot store it safely (review finding 8)", () => {
  expect(keyErrorLine(new Error("Error invoking remote method 'brain:set-key': Error: Invalid IPC input: ✖ not a Groq or GLM API key"))).toBe("That doesn’t look like a Groq or GLM key.");
  expect(keyErrorLine(new Error("Error invoking remote method 'brain:set-key': Error: This computer can’t store the key safely, so it was not saved."))).toBe("This computer can’t store the key safely.");
});

describe("captionTail", () => {
  const long = "Sure. The quick brown fox jumps over the lazy dog, then naps in the sun until the evening comes around again.";

  test("text that fits is shown whole", () => {
    expect(captionTail("It is noon.", 20)).toBe("It is noon.");
    expect(captionTail("x".repeat(20), 20)).toBe("x".repeat(20));
  });

  test("longer text keeps its newest words, from a word boundary, after an ellipsis", () => {
    const tail = captionTail(long, 40);
    expect(tail.length).toBeLessThanOrEqual(40);
    expect(tail.startsWith("…")).toBe(true);
    expect(long.endsWith(tail.slice(1))).toBe(true);
    expect(long).toContain(` ${tail.slice(1)}`); // starts on a whole word
    expect(tail).toBe("…until the evening comes around again.");
  });

  test("as the answer grows the tail follows its end", () => {
    const grown = `${long} And the next day too.`;
    expect(captionTail(grown, 40).endsWith("And the next day too.")).toBe(true);
  });

  test("one word longer than the room is cut mid-word rather than shown empty", () => {
    expect(captionTail("a supercalifragilisticexpialidocious", 10)).toBe("…lidocious");
  });
});

describe("streaming answers show their newest words", () => {
  const answer = "word ".repeat(60).trim() + " the end.";
  test("the caption keeps the last two lines' worth", () => {
    const caption = voiceCaption({ phase: "speaking", heard: "hi", answer })!;
    expect(caption.length).toBeLessThanOrEqual(CAPTION_CHARS);
    expect(caption.startsWith("…")).toBe(true);
    expect(caption.endsWith("the end.")).toBe(true);
  });
  test("the panel's one line keeps the last line's worth", () => {
    const { text } = panelLine({
      voice: { phase: "thinking", heard: "hi", answer },
      status: ready,
      label: "⌥ Space",
      platform: "darwin",
      micDenied: false,
      reply: null,
      brain: null,
      keyEntry: null,
    })!;
    expect(text.length).toBeLessThanOrEqual(LINE_CHARS);
    expect(text.endsWith("the end.")).toBe(true);
  });
  test("what was heard is not trimmed: the caption clamps it from the start", () => {
    expect(voiceCaption({ phase: "thinking", heard: answer })).toBe(`“${answer}”`);
  });
});

test("the privacy line names every provider that can receive text", () => {
  expect(brainPrivacy(null)).toBe("Only the text you say or type goes to Groq.");
  const both = { configured: true, source: "keychain" as const, model: "m", fallback: { configured: true, source: "keychain" as const, model: "g" } };
  expect(brainPrivacy(both)).toBe("Only the text you say or type goes to Groq, or to GLM when Groq is busy.");
});
