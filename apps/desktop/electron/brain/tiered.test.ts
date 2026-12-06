import { describe, expect, test } from "bun:test";
import { type Brain, BrainError, type BrainEvent, type ToolSpec } from "./brain";
import { createTieredBrain } from "./tiered";

const PLAN: ToolSpec = { name: "submit_plan", description: "", parameters: {} };
const TOOLS = [PLAN, { name: "open_app", description: "", parameters: {} }];
const usage = (n: number): BrainEvent => ({ type: "usage", promptTokens: n, completionTokens: n });
const tool = (name: string, args: unknown = {}): BrainEvent => ({ type: "tool", call: { id: "c1", name, args } });

function fake(events: BrainEvent[], error?: unknown, onCall?: () => void): Brain & { calls: number } {
  const brain = {
    calls: 0,
    async *stream() {
      brain.calls++;
      onCall?.();
      yield* events;
      if (error) throw error;
    },
  };
  return brain;
}

async function run(small: Brain, large: Brain, tools: ToolSpec[] | undefined, signal = new AbortController().signal) {
  const lines: string[] = [];
  const brain = createTieredBrain({ small, large, validPlan: (a) => (a as { ok?: boolean })?.ok === true, log: (l) => lines.push(l) });
  const out: BrainEvent[] = [];
  for await (const e of brain.stream("sys", [], signal, tools)) out.push(e);
  return { out, lines };
}

const LARGE: BrainEvent[] = [{ type: "text", delta: "large" }, usage(9)];

describe("createTieredBrain", () => {
  test("keeps a plain text answer from small", async () => {
    const small = fake([{ type: "text", delta: "hi" }, usage(1)]);
    const large = fake(LARGE);
    const { out, lines } = await run(small, large, undefined);
    expect(out).toEqual([{ type: "text", delta: "hi" }, usage(1)]);
    expect(large.calls).toBe(0);
    expect(lines).toEqual([]);
  });

  test("keeps a valid plan and offered tool calls from small", async () => {
    const small = fake([tool("submit_plan", { ok: true }), tool("open_app"), usage(1)]);
    const large = fake(LARGE);
    const { out } = await run(small, large, TOOLS);
    expect(out).toHaveLength(3);
    expect(large.calls).toBe(0);
  });

  test("escalates an invalid plan without leaking small's events, but keeps small's usage", async () => {
    const small = fake([{ type: "text", delta: "small words" }, tool("submit_plan", { ok: false }), usage(1)]);
    const large = fake(LARGE);
    const { out, lines } = await run(small, large, TOOLS);
    expect(out).toEqual([usage(1), ...LARGE]);
    expect(lines).toEqual([expect.stringContaining("submit_plan failed validation")]);
  });

  test("escalates a tool that was not offered", async () => {
    const { out, lines } = await run(fake([tool("delete_everything")]), fake(LARGE), TOOLS);
    expect(out).toEqual(LARGE);
    expect(lines[0]).toContain("not offered (delete_everything)");
  });

  test("escalates any tool call when no tools were offered", async () => {
    const { out } = await run(fake([tool("open_app")]), fake(LARGE), undefined);
    expect(out).toEqual(LARGE);
  });

  for (const kind of ["bad-response", "server", "rate-limit"] as const) {
    test(`escalates a ${kind} error, dropping small's partial text`, async () => {
      const { out, lines } = await run(fake([{ type: "text", delta: "half" }], new BrainError(kind, "x")), fake(LARGE), TOOLS);
      expect(out).toEqual(LARGE);
      expect(lines[0]).toContain(kind);
    });
  }

  for (const kind of ["auth", "offline", "timeout", "no-key"] as const) {
    test(`rethrows a ${kind} error without asking large`, async () => {
      const large = fake(LARGE);
      const error = await run(fake([], new BrainError(kind, "x")), large, TOOLS).catch((e) => e);
      expect(error).toBeInstanceOf(BrainError);
      expect(error.kind).toBe(kind);
      expect(large.calls).toBe(0);
    });
  }

  test("rethrows a non-BrainError", async () => {
    const large = fake(LARGE);
    await expect(run(fake([], new Error("boom")), large, TOOLS)).rejects.toThrow("boom");
    expect(large.calls).toBe(0);
  });

  test("large's own error reaches the caller", async () => {
    const error = await run(fake([], new BrainError("server", "x")), fake([], new BrainError("rate-limit", "y")), TOOLS).catch((e) => e);
    expect(error.kind).toBe("rate-limit");
  });

  test("an abort during small yields nothing and never asks large", async () => {
    const ctrl = new AbortController();
    const large = fake(LARGE);
    const small = fake([{ type: "text", delta: "hi" }], new BrainError("server", "x"), () => ctrl.abort());
    const { out, lines } = await run(small, large, TOOLS, ctrl.signal);
    expect(out).toEqual([]);
    expect(lines).toEqual([]);
    expect(large.calls).toBe(0);
  });

  test("an abort after a clean small reply yields nothing", async () => {
    const ctrl = new AbortController();
    const { out } = await run(fake([{ type: "text", delta: "hi" }], undefined, () => ctrl.abort()), fake(LARGE), TOOLS, ctrl.signal);
    expect(out).toEqual([]);
  });
});
