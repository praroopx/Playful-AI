import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { AppInfoSchema, IPC_CHANNELS, NotchModeSchema, parseInput } from "./ipc";

describe("parseInput", () => {
  const schema = z.object({ n: z.number() });

  test("returns the parsed value when input matches the schema", () => {
    expect(parseInput(schema, { n: 1 })).toEqual({ n: 1 });
  });

  test("throws an 'Invalid IPC input:' error when input does not match", () => {
    expect(() => parseInput(schema, { n: "x" })).toThrow(/^Invalid IPC input:/);
  });
});

describe("NotchModeSchema", () => {
  test("accepts only the three named sizes, so the renderer cannot ask for arbitrary window sizes", () => {
    expect(parseInput(NotchModeSchema, "caption")).toBe("caption");
    expect(() => parseInput(NotchModeSchema, true)).toThrow(/^Invalid IPC input:/);
    expect(() => parseInput(NotchModeSchema, { width: 9999 })).toThrow(/^Invalid IPC input:/);
  });
});

describe("IPC_CHANNELS", () => {
  test("every channel name is unique", () => {
    const names = Object.values(IPC_CHANNELS);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("AppInfoSchema", () => {
  test("rejects an unsupported platform", () => {
    const result = AppInfoSchema.safeParse({
      name: "a",
      version: "1",
      platform: "beos",
      electron: "45",
    });
    expect(result.success).toBe(false);
  });
});
