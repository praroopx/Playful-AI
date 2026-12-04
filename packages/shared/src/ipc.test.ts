import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { AppInfoSchema, parseInput } from "./ipc";

describe("parseInput", () => {
  const schema = z.object({ n: z.number() });

  test("returns the parsed value when input matches the schema", () => {
    expect(parseInput(schema, { n: 1 })).toEqual({ n: 1 });
  });

  test("throws an 'Invalid IPC input:' error when input does not match", () => {
    expect(() => parseInput(schema, { n: "x" })).toThrow(/^Invalid IPC input:/);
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
