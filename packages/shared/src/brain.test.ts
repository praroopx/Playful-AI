import { describe, expect, test } from "bun:test";
import { parseInput } from "./ipc";
import { BRAIN_MODEL, BrainKeySchema, BrainStatusSchema, TaskTextSchema } from "./brain";

describe("brain contract", () => {
  test("a Groq key must look like one, so the page cannot store arbitrary text as the key", () => {
    const key = `gsk_${"a1B2".repeat(13)}`;
    expect(parseInput(BrainKeySchema, `  ${key}  `)).toBe(key);
    for (const bad of ["", "gsk_short", "sk-" + "a".repeat(48), `gsk_${"a".repeat(52)}!`, `gsk_${"a".repeat(500)}`, 42]) {
      expect(() => parseInput(BrainKeySchema, bad)).toThrow(/^Invalid IPC input:/);
    }
  });

  test("brain status says whether a key is set and where from, never the key", () => {
    const status = { configured: true, source: "keychain" as const, model: BRAIN_MODEL };
    expect(BrainStatusSchema.parse(status)).toEqual(status);
    expect(Object.keys(BrainStatusSchema.shape).sort()).toEqual(["configured", "model", "source"]);
  });

  test("a typed task is trimmed and bounded", () => {
    expect(parseInput(TaskTextSchema, "  what time is it in Tokyo?  ")).toBe("what time is it in Tokyo?");
    expect(() => parseInput(TaskTextSchema, "   ")).toThrow(/^Invalid IPC input:/);
    expect(() => parseInput(TaskTextSchema, "x".repeat(1001))).toThrow(/^Invalid IPC input:/);
  });

  test("the model is the one the user chose (Task 9, measured in the spike)", () => {
    expect(BRAIN_MODEL).toBe("openai/gpt-oss-120b");
  });

  test("only Groq keys: a GLM key (id.secret) is refused (the GLM backup was removed, 2026-12-06)", () => {
    expect(() => parseInput(BrainKeySchema, `${"a1b2c3d4".repeat(4)}.${"XyZ9".repeat(4)}`)).toThrow(/^Invalid IPC input:/);
  });
});
