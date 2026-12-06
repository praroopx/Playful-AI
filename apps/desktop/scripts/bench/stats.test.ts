import { describe, expect, test } from "bun:test";
import { type Report, compare, summarize } from "./stats";

const report = (metrics: Record<string, number>, cpu = "Apple M2"): Report => ({
  version: 1,
  createdAt: "2026-12-05T00:00:00.000Z",
  machine: { cpu, os: "macOS 27.3", arch: "arm64" },
  metrics: Object.fromEntries(Object.entries(metrics).map(([id, p50]) => [id, { label: id, unit: "ms", n: 10, first: p50, p50, p90: p50 }])),
  sizes: {},
});

describe("summarize", () => {
  test("the first sample is reported on its own as the cold start; p50 and p90 come from the rest", () => {
    const s = summarize("x", [500, 10, 12, 11, 13, 14, 10, 11, 12, 30, 11]);
    expect(s).toEqual({ label: "x", unit: "ms", n: 10, first: 500, p50: 11.5, p90: 14 });
  });
  test("a target is carried along when given", () => {
    expect(summarize("x", [1, 2, 3], 30).target).toBe(30);
  });
});

describe("compare", () => {
  test("slower than 1.2x the baseline AND more than 2 ms slower is a regression", () => {
    const result = compare(report({ a: 130, b: 1.5, c: 100 }), report({ a: 100, b: 1, c: 100 }));
    expect(result.regressions.map((r) => r.id)).toEqual(["a"]); // b is 50% slower but only 0.5 ms: noise
    expect(result.ok).toBe(false);
  });
  test("faster is never a regression, and a metric new since the baseline is just listed", () => {
    const result = compare(report({ a: 50, fresh: 9 }), report({ a: 100 }));
    expect(result).toMatchObject({ ok: true, regressions: [], added: ["fresh"], missing: [] });
  });
  test("a metric that disappeared is reported, so a benchmark cannot be dropped silently", () => {
    expect(compare(report({}), report({ a: 1 }))).toMatchObject({ ok: false, missing: ["a"] });
  });
  test("a baseline from another kind of machine is not compared", () => {
    expect(compare(report({ a: 999 }, "Apple M4"), report({ a: 1 }))).toMatchObject({ ok: true, machineMismatch: true, regressions: [] });
  });
});
