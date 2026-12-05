import { describe, expect, test } from "bun:test";
import { parseInput } from "./ipc";
import { BRAIN_MODEL, BrainKeySchema, BrainStatusSchema, FALLBACK_MODEL, TaskTextSchema, keyProvider } from "./brain";

describe("brain contract", () => {
  test("a Groq key must look like one, so the page cannot store arbitrary text as the key", () => {
    const key = `gsk_${"a1B2".repeat(13)}`;
    expect(parseInput(BrainKeySchema, `  ${key}  `)).toBe(key);
    for (const bad of ["", "gsk_short", "sk-" + "a".repeat(48), `gsk_${"a".repeat(52)}!`, `gsk_${"a".repeat(500)}`, 42]) {
      expect(() => parseInput(BrainKeySchema, bad)).toThrow(/^Invalid IPC input:/);
    }
  });

  test("brain status says whether a key is set and where from, never the key", () => {
    const status = { configured: true, source: "keychain" as const, model: BRAIN_MODEL, fallback: { configured: false, source: "none" as const, model: FALLBACK_MODEL } };
    expect(BrainStatusSchema.parse(status)).toEqual(status);
    expect(Object.keys(BrainStatusSchema.shape).sort()).toEqual(["configured", "fallback", "model", "source"]);
  });

  test("a typed task is trimmed and bounded", () => {
    expect(parseInput(TaskTextSchema, "  what time is it in Tokyo?  ")).toBe("what time is it in Tokyo?");
    expect(() => parseInput(TaskTextSchema, "   ")).toThrow(/^Invalid IPC input:/);
    expect(() => parseInput(TaskTextSchema, "x".repeat(1001))).toThrow(/^Invalid IPC input:/);
  });

  test("the model is the one the user chose (Task 9, measured in the spike)", () => {
    expect(BRAIN_MODEL).toBe("openai/gpt-oss-120b");
  });

  test("a Zhipu GLM key (id.secret) is accepted as the backup brain's key, and told apart from a Groq key", () => {
    const glm = `${"a1b2c3d4".repeat(4)}.${"XyZ9".repeat(4)}`;
    expect(parseInput(BrainKeySchema, glm)).toBe(glm);
    expect(keyProvider(glm)).toBe("zhipu");
    expect(keyProvider(`gsk_${"a1B2".repeat(13)}`)).toBe("groq");
    for (const bad of ["abc.def", "no-dot-here-but-long-enough-0123456789", `${"a".repeat(30)}.${"b".repeat(5)}`, `${"a".repeat(30)}.b c d e f g h`]) {
      expect(() => parseInput(BrainKeySchema, bad)).toThrow(/^Invalid IPC input:/);
    }
  });

  test("brain status also says whether the backup brain has a key, never the key", () => {
    const status = { configured: true, source: "keychain" as const, model: BRAIN_MODEL, fallback: { configured: false, source: "none" as const, model: FALLBACK_MODEL } };
    expect(BrainStatusSchema.parse(status)).toEqual(status);
    expect(FALLBACK_MODEL).toBe("glm-4.7-flash");
  });
});
